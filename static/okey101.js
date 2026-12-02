/* Okey 101 tam ekran masası.
 * Katmanlar: okey101_rules.js (kural/puan), okey101_drag.js (Pointer Events sürükle-bırak), bu dosya (durum + arayüz).
 * Sunucu (api/okey101.py) tek doğruluk kaynağıdır; her oyuncu yalnız kendi eliyle gelen durumu alır.
 * Istaka dizilimi istemcidedir (30 yuvalı `rack`): sunucudan yeni durum gelince yalnız çekilen taş ilk boş
 * yuvaya konur, atılan/açılan taş çıkarılır; kullanıcının dizdiği yerler bozulmaz. */
(function () {
  "use strict";
  const Rules = window.Okey101Rules;
  const Drag = window.Okey101Drag;
  if (!Rules || !Drag) return;
  const { RACK_COLS, RACK_SIZE } = Rules;

  const S = {
    state: null,
    tableId: "okey101",
    open: false,
    rack: Array(RACK_SIZE).fill(null),
    deal: -1,
    evaluation: Rules.evaluateRack(Array(RACK_SIZE).fill(null), { c: "K", v: 1 }),
    skew: 0,
    lastDragAt: 0, // sürükleme sonrası tarayıcının ürettiği sahte çift tık atmaya dönüşmesin
    selectedId: "",
    lastPenaltyAt: 0,
    opensFocus: false,
    opensHudCollapsed: true,
    mode: "2d", // "3d": ıstaka 3D masada (okey101_3d.js), bu dosya yalnız ince bindirmeyi çizer; "2d": tam ekran yedek masa
    prefer2d: false,
    arrangeTimer: 0,
    flashTimer: 0,
  };

  // ------------------------------------------------------------------ yardımcılar

  function h(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function send(payload) {
    if (typeof window.bcdSend === "function") window.bcdSend(payload);
    else if (window.bcdOfficeSocket && window.bcdOfficeSocket.readyState === 1) window.bcdOfficeSocket.send(JSON.stringify(payload));
  }

  const $ = (id) => document.getElementById(id);
  const rack3d = () => window.bcdOkey101Rack || null;
  const okey = () => (S.state && S.state.public && S.state.public.okey) || { c: "K", v: 1 };
  const pub = () => (S.state && S.state.public) || {};
  const slotIds = () => S.rack.map((tile) => (tile ? tile.id : null));
  const myId = () => {
    const seat = S.state && (S.state.players || [])[S.state.you];
    return seat ? seat.id : "";
  };
  const myTurn = () => Boolean(S.state && S.state.phase === "play" && S.state.turn === S.state.you);
  const canDraw = () => myTurn() && pub().turn_phase === "draw";
  const canDiscard = () => myTurn() && pub().turn_phase === "discard";
  const openedMode = () => (pub().opened || {})[myId()] || "";

  function flash(text) {
    const box = $("o101-flash");
    if (!box) return;
    box.textContent = text;
    box.hidden = false;
    box.classList.remove("is-show");
    void box.offsetWidth;
    box.classList.add("is-show");
    clearTimeout(S.flashTimer);
    S.flashTimer = setTimeout(() => { box.hidden = true; }, 2200);
  }

  // ------------------------------------------------------------------ taş çizimi

  const COLOR_CLASS = { K: "c-red", M: "c-blue", S: "c-black", L: "c-orange" };
  const COLOR_NAME = { K: "Kırmızı", M: "Mavi", S: "Siyah", L: "Sarı" };

  function okeyLabel(ok) {
    if (!ok) return "";
    return (COLOR_NAME[ok.c] || ok.c) + " " + ok.v + " ★";
  }

  function tileNode(tile, opts) {
    const o = Object.assign({ rack: false, mini: false, fc: null, fv: null }, opts || {});
    const ok = okey();
    const wild = Rules.isWild(tile, ok);
    const fake = Boolean(tile.joker);
    const color = o.fc || (fake ? ok.c : tile.c);
    const value = o.fv != null ? o.fv : (fake ? ok.v : tile.v);
    const node = h("div", "o101-tile " + (COLOR_CLASS[color] || "c-black") + (wild ? " is-okey" : "") + (fake ? " is-fake" : "") + (o.mini ? " is-mini" : ""));
    node.dataset.id = tile.id;
    if (o.rack) node.dataset.rack = "1";
    node.append(h("b", "", String(value)), h("i", "o101-dimple"));
    if (wild) {
      node.append(h("span", "o101-star", "★"), h("span", "o101-okey-line"));
      node.title = "Okey (joker) — her taşın yerine geçer";
    } else if (fake) {
      node.append(h("span", "o101-fake-mark", "sahte"));
      node.title = "Sahte okey — yalnız " + okeyLabel(ok) + " yüzü (joker değil)";
    }
    return node;
  }

  // ------------------------------------------------------------------ ıstaka modeli

  function reconcile(state) {
    const hand = state.hand || [];
    const byId = new Map(hand.map((tile) => [tile.id, tile]));
    const fresh = (state.public || {}).deal_seq;
    if (fresh !== S.deal || !S.rack.some(Boolean)) {
      S.deal = fresh;
      S.rack = Array.from({ length: RACK_SIZE }, (_, i) => (state.rack && state.rack[i]) || null);
      return;
    }
    S.rack = S.rack.map((tile) => (tile && byId.has(tile.id) ? byId.get(tile.id) : null));
    const present = new Set(S.rack.filter(Boolean).map((tile) => tile.id));
    hand.forEach((tile) => {
      if (present.has(tile.id)) return;
      const slot = S.rack.indexOf(null);
      if (slot >= 0) S.rack[slot] = tile;
      present.add(tile.id);
    });
  }

  function scheduleArrange() {
    clearTimeout(S.arrangeTimer);
    S.arrangeTimer = setTimeout(() => {
      if (S.state && S.state.you != null) send({ type: "game", action: "move", table_id: S.tableId, step: "arrange", slots: slotIds() });
    }, 150);
  }

  function evaluate() {
    S.evaluation = Rules.evaluateRack(S.rack, okey());
    return S.evaluation;
  }

  // ------------------------------------------------------------------ eylemler

  function action(step, extra) {
    clearTimeout(S.arrangeTimer);
    send(Object.assign({ type: "game", action: "move", table_id: S.tableId, step, slots: slotIds() }, extra || {}));
  }

  function drawStock() {
    if (!myTurn()) return flash("Sıra sende değil.");
    if (!canDraw()) return flash("Zaten taş çektin; şimdi bir taşı sağa at.");
    action("draw_stock");
  }

  function drawLeft() {
    if (!myTurn()) return flash("Sıra sende değil.");
    if (!canDraw()) return flash("Zaten taş çektin; şimdi bir taşı sağa at.");
    action("draw_discard");
  }

  function discardRisk(id) {
    const tile = S.rack.find((t) => t && t.id === id);
    if (!tile) return null;
    if (Rules.isWild(tile, okey())) return "okey";
    const opens = pub().opens || [];
    for (let e = 0; e < opens.length; e += 1) {
      const entry = opens[e];
      for (let i = 0; i < (entry.melds || []).length; i += 1) {
        if (fitsMeld(tile, entry.player, i)) return "islek";
      }
    }
    return null;
  }

  function discardTile(id) {
    if (!myTurn()) return flash("Sıra sende değil.");
    if (!canDiscard()) return flash("Önce desteden ya da soldan taş çek.");
    const slot = S.rack.findIndex((tile) => tile && tile.id === id);
    if (slot < 0) return;
    const risk = discardRisk(id);
    // Eli bitirme (tek taş + açılmış) cezası yok; aksi halde işlek/okey onayı.
    const finishing = openedMode() && (S.state.hand || []).length === 1;
    if (risk && !finishing) {
      const msg = risk === "okey"
        ? "Bu taş OKEY (joker)! Yine de atarsan +101 ceza yersin. Atmak istiyor musun?"
        : "Bu taş masadaki açılan pere işlek! Yine de atarsan +101 ceza yersin. Atmak istiyor musun?";
      if (!window.confirm(msg)) return;
    }
    S.selectedId = "";
    S.rack[slot] = null; // iyimser: sunucu durumu gelince kesinleşir
    renderRack();
    action("discard", { tile_id: id });
  }

  function selectTile(id) {
    if (!id || !S.rack.some((t) => t && t.id === id)) return;
    S.selectedId = S.selectedId === id ? "" : id;
    renderToolbar();
    highlightSelection();
    syncPublic3d();
    if (S.selectedId && canDiscard()) {
      const targets = attachTargetsFor(S.selectedId);
      if (openedMode() === "points" && targets.length) {
        flash("İşlek — yeşil perlere tıkla veya «Taş At»");
      } else {
        flash("Seçildi — «Taş At» veya kutuya sürükle / çift tıkla");
      }
    }
  }

  function fitsMeld(tile, owner, index) {
    const entry = (pub().opens || []).find((o) => o.player === owner);
    const meld = entry && entry.melds[index];
    if (!tile || !meld || meld.kind === "pair") return false;
    const info = Rules.classify(meld.tiles.concat([tile]), okey());
    return Boolean(info && info.kind !== "pair");
  }

  // Çift perine işleme: yalnız elini seri/grupla açmış oyuncu, aynı yüzlü taş (ya da okey) ekler (en fazla 4 taş).
  function fitsPairMeld(tile, owner, index) {
    const entry = (pub().opens || []).find((o) => o.player === owner);
    const meld = entry && entry.melds[index];
    if (!tile || !meld || meld.kind !== "pair" || meld.tiles.length >= 4 || openedMode() !== "points") return false;
    const faces = new Set();
    meld.tiles.concat([tile]).forEach((t) => {
      const f = Rules.face(t, okey());
      if (f) faces.add(f.c + f.v);
    });
    return faces.size <= 1;
  }

  const pairsOnTable = () => (pub().opens || []).some((e) => e.mode === "pairs" || (e.melds || []).some((m) => m.kind === "pair"));

  function layPairs() {
    if (!canDiscard()) return flash(myTurn() ? "Önce taş çek." : "Sıra sende değil.");
    if (openedMode() !== "points") return flash("Çift indirmek için önce seri/grupla (101) el aç.");
    if (!pairsOnTable()) return flash("Masada henüz çift açan yok.");
    action("lay_pairs");
  }

  function attachTargetsFor(id) {
    const tile = S.rack.find((t) => t && t.id === id);
    if (!tile) return [];
    const out = [];
    (pub().opens || []).forEach((entry) => {
      (entry.melds || []).forEach((meld, index) => {
        if (fitsMeld(tile, entry.player, index) || fitsPairMeld(tile, entry.player, index)) out.push({ owner: entry.player, index });
      });
    });
    return out;
  }

  function highlightSelection() {
    document.querySelectorAll("#o101 .o101-meld.is-target, #o101 .o101-meld.can-attach").forEach((n) => {
      n.classList.remove("is-target", "can-attach");
    });
    if (!S.selectedId || !(canDiscard() && openedMode() === "points")) return;
    attachTargetsFor(S.selectedId).forEach((t) => {
      document.querySelectorAll(
        '#o101 .o101-meld[data-owner="' + t.owner + '"][data-index="' + t.index + '"]',
      ).forEach((node) => node.classList.add("is-target", "can-attach"));
    });
  }

  function discardSelected() {
    if (!canDiscard()) return flash(myTurn() ? "Önce taş çek." : "Sıra sende değil.");
    if (!S.selectedId) return flash("Önce ıstakadan bir taş seç (tıkla).");
    discardTile(S.selectedId);
  }

  function attachTile(id, owner, index) {
    if (!canDiscard()) return flash(myTurn() ? "Önce taş çek, sonra işle." : "Sıra sende değil.");
    if (openedMode() !== "points") {
      return flash(openedMode() === "pairs"
        ? "Çiftle açtın — bu elde işleyemezsin."
        : "İşlemek için önce 101 puanla el aç (El Aç).");
    }
    if (!attachable(id, owner, index)) return flash("Bu taş bu pere işlemez.");
    S.selectedId = "";
    action("attach", { tile_id: id, target: { player: owner, index } });
  }

  function attachable(id, owner, index) {
    const tile = S.rack.find((t) => t && t.id === id);
    return fitsMeld(tile, owner, index) || fitsPairMeld(tile, owner, index);
  }

  function toggleOpensFocus() {
    if (isClassic()) return;
    S.opensFocus = !S.opensFocus;
    if (S.opensFocus) S.opensHudCollapsed = false;
    // Kamera yumuşakça masa ortasındaki açılan perlerin üstüne kuşbakışı geçer; tekrar basınca ıstaka arkasına döner.
    if (window.bcdOkey101Rack && window.bcdOkey101Rack.focusOpens) window.bcdOkey101Rack.focusOpens(S.opensFocus);
    renderToolbar();
    renderOpens();
    syncPublic3d();
  }

  function syncPublic3d() {
    if (S.mode !== "3d" || !rack3d() || !rack3d().setPublic || !S.state) return;
    const targets = (S.selectedId && canDiscard() && openedMode() === "points")
      ? attachTargetsFor(S.selectedId)
      : [];
    rack3d().setPublic(S.state, {
      canDraw: canDraw(),
      canDiscard: canDiscard(),
      attachTargets: targets,
      opensFocus: S.opensFocus,
    });
  }

  // Düz Okey ipucu: dizilimde 14+ taş geçerli perlerdeyse Bitir parlar (kesin karar sunucudadır).
  function classicLooksFinished() {
    const ev = S.evaluation;
    const covered = ev.melds.reduce((sum, m) => sum + m.ids.length, 0);
    return covered >= 14 || ev.pairs.length >= 7;
  }

  function finishHand() {
    if (!canDiscard()) return flash(myTurn() ? "Önce taş çek." : "Sıra sende değil.");
    action("finish");
  }

  function openHand() {
    if (!canDiscard()) return flash(myTurn() ? "Önce taş çek." : "Sıra sende değil.");
    const ev = evaluate();
    if (!ev.canOpen && !openedMode()) return flash("Açmak için en az 101 puanlık per ya da 5 çift gerekli.");
    action("open");
  }

  function autoArrange(mode) {
    if (!S.state || S.state.phase !== "play") return;
    send({ type: "game", action: "move", table_id: S.tableId, step: "auto", mode });
  }

  function applySlots(ids) {
    const byId = new Map((S.state.hand || []).map((tile) => [tile.id, tile]));
    S.rack = Array.from({ length: RACK_SIZE }, (_, i) => (ids[i] && byId.get(ids[i])) || null);
    renderRack();
    renderToolbar();
  }

  // ------------------------------------------------------------------ yapı (DOM)

  const root = h("div", "o101");
  root.id = "o101";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-label", "Okey 101");
  root.innerHTML = [
    '<div class="o101-shell">',
    '  <header class="o101-bar">',
    '    <div class="o101-title"><strong id="o101-name">Okey 101</strong><span id="o101-round"></span></div>',
    '    <div id="o101-status" class="o101-status" role="status" aria-live="polite"></div>',
    '    <button id="o101-view" class="o101-btn is-ghost" type="button" title="Istaka görünümü">2D Masa</button>',
    '    <button id="o101-leave" class="o101-btn is-ghost" type="button">Masadan Kalk (ESC)</button>',
    "  </header>",
    '  <main class="o101-felt" id="o101-felt">',
    '    <section class="o101-corner nw" id="o101-nw" aria-label="Üst sol oyuncu"></section>',
    '    <section class="o101-center" aria-label="Masa ortası">',
    '      <button id="o101-stock" class="o101-stock" type="button" title="Desteden çek"><span class="o101-stock-stack"></span><b id="o101-stock-count">0</b><em>Deste</em></button>',
    '      <div class="o101-indicator" id="o101-indicator" title="Gösterge"></div>',
    '      <div class="o101-counter" id="o101-counter" aria-live="polite"><em id="o101-counter-label">Açılış Puanı</em><strong id="o101-counter-value">0 / 101</strong></div>',
    "    </section>",
    '    <section class="o101-corner ne" id="o101-ne" aria-label="Üst sağ oyuncu"></section>',
    '    <section class="o101-opens" id="o101-opens" aria-label="Açılan perler"></section>',
    '    <section class="o101-corner sw" id="o101-sw" aria-label="Alt sol oyuncu"></section>',
    '    <section class="o101-hint" id="o101-hint"></section>',
    '    <section class="o101-corner se" id="o101-se" aria-label="Sen"></section>',
    "  </main>",
    '  <footer class="o101-rackzone">',
    '    <div class="o101-toolbar" role="toolbar" aria-label="Istaka araçları">',
    '      <button id="o101-series" class="o101-btn" type="button">Seri Diz</button>',
    '      <button id="o101-pairs" class="o101-btn" type="button">Çift Diz</button>',
    '      <button id="o101-open" class="o101-btn is-primary" type="button" disabled>El Aç</button>',
    '      <button id="o101-lay-pairs" class="o101-btn" type="button" hidden disabled title="Elini seri/grupla açtıysan ve masada çift açılmışsa çiftlerini indir">Çift İndir</button>',
    '      <button id="o101-discard-btn" class="o101-btn is-discard" type="button" disabled>Taş At</button>',
    '      <button id="o101-focus-opens" class="o101-btn is-ghost" type="button">Açılan Taşlara Yaklaş</button>',
    '      <button id="o101-finish" class="o101-btn is-primary" type="button" hidden>Bitir</button>',
    "    </div>",
    '    <div class="o101-okey-chip" id="o101-okey-chip" hidden aria-label="Bu elin joker okeyi"></div>',
    '    <aside class="o101-side-hud" id="o101-side-hud" aria-label="Atış ve alma">',
    '      <div class="o101-take-hud" id="o101-take-hud" hidden aria-label="Soldan atılan taş"></div>',
    '      <div class="o101-discard-hud" id="o101-discard-hud" hidden aria-label="Taş atma yuvası" data-drop="discard"></div>',
    "    </aside>",
    '    <aside class="o101-opens-hud" id="o101-opens-hud" hidden aria-label="Açılan perler"></aside>',
    '    <div class="o101-rack" id="o101-rack" aria-label="Istaka"></div>',
    "  </footer>",
    '  <div id="o101-result" class="o101-result" hidden></div>',
    '  <div id="o101-flash" class="o101-flash" hidden></div>',
    "</div>",
  ].join("");
  // Katman yalnız 3D sahne kapsayıcısının içinde yaşar (absolute inset-0): başka bir kanala / sunucuya / DM'ye
  // geçilince #view-office ile birlikte gizlenir, odaya dönünce oyun kaldığı yerden görünür.
  (document.getElementById("office-floor") || document.body).appendChild(root);

  // ------------------------------------------------------------------ çizim: köşeler, orta, açılan perler

  function relativeSeats(state) {
    const order = (state.public && state.public.order) || [];
    const n = order.length;
    const pos = order.indexOf(state.you);
    const at = (k) => (pos < 0 || !n ? null : order[(((pos + k) % n) + n) % n]);
    return {
      me: state.you,
      right: n > 1 ? at(-1) : null,
      across: n > 3 ? at(-2) : null,
      left: n > 1 ? at(1) : null,
      count: n,
    };
  }

  function avatarNode(player) {
    const node = h("span", "o101-avatar");
    if (player && /^\/api\/attachments\//.test(player.avatar || "")) {
      const img = h("img");
      img.src = player.avatar;
      img.alt = "";
      node.append(img);
    } else {
      node.textContent = String((player && player.name) || "?").trim().charAt(0).toLocaleUpperCase("tr") || "?";
    }
    return node;
  }

  function seatCard(seat, you) {
    const state = S.state;
    const player = (state.players || [])[seat];
    const card = h("div", "o101-seat" + (you ? " is-you" : "") + (state.turn === seat && state.phase === "play" ? " is-turn" : ""));
    if (!player) {
      card.classList.add("is-empty");
      const empty = h("div", "o101-seat-meta");
      empty.append(h("strong", "", "Boş koltuk"));
      card.append(h("span", "o101-avatar", "–"), empty);
      return card;
    }
    const meta = h("div", "o101-seat-meta");
    meta.append(h("strong", "", you ? "Sen" : player.name));
    const counts = (pub().hand_counts || {})[player.id];
    const score = (state.scores || {})[player.id] || 0;
    meta.append(h("span", "", (counts != null ? counts + " taş · " : "") + score + " puan"));
    const mode = (pub().opened || {})[player.id];
    if (mode) meta.append(h("em", "o101-opened", mode === "pairs" ? "Çift açtı" : "El açtı"));
    card.append(avatarNode(player), meta);
    if (state.turn === seat && state.phase === "play") card.append(h("span", "o101-timer", ""));
    return card;
  }

  function pileNode(seat, label, role) {
    const state = S.state;
    const pile = h("div", "o101-pile" + (role === "take" ? " is-take" : ""));
    pile.dataset.seat = String(seat);
    const list = (pub().discards || {})[String(seat)] || [];
    pile.append(h("span", "o101-pile-label", label));
    if (list.length) {
      const top = list[list.length - 1];
      pile.append(tileNode(top));
      if (list.length > 1) pile.append(h("small", "o101-pile-count", "×" + list.length));
    } else {
      pile.append(h("span", "o101-pile-empty"));
    }
    if (role === "take") {
      pile.tabIndex = 0;
      pile.setAttribute("role", "button");
      pile.title = "Soldan taş al";
      pile.addEventListener("click", drawLeft);
      pile.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); drawLeft(); } });
      pile.classList.toggle("is-ready", canDraw() && list.length > 0 && state.turn === state.you);
    }
    return pile;
  }

  function renderTakeHud() {
    // 3D'de yandan alma ıstakanın solundaki yığında; ekstra HUD kutusu yok.
    const hud = $("o101-take-hud");
    if (!hud) return;
    hud.hidden = true;
    hud.replaceChildren();
  }

  // 3D: atma yuvası solda (yandan almanın altında) — kaçırılmayacak kadar net.
  function renderDiscardHud() {
    // 3D'de atış yığını masada ıstakanın sağında; ekstra HUD kutusu yok (okey.gg).
    const hud = $("o101-discard-hud");
    if (!hud) return;
    hud.hidden = true;
    hud.replaceChildren();
  }

  function renderCorners() {
    const state = S.state;
    const rel = relativeSeats(state);
    const mount = (id, children) => $(id).replaceChildren(...children.filter(Boolean));
    mount("o101-nw", rel.across != null ? [seatCard(rel.across, false), pileNode(rel.across, "Atılan", "view")] : [seatCard(-1, false)]);
    mount("o101-ne", rel.right != null ? [pileNode(rel.right, "Atılan", "view"), seatCard(rel.right, false)] : [seatCard(-1, false)]);
    if (rel.left != null && rel.left !== rel.right) mount("o101-sw", [seatCard(rel.left, false), pileNode(rel.left, "Yandan Al", "take")]);
    else mount("o101-sw", rel.left != null ? [pileNode(rel.left, "Yandan Al", "take")] : [seatCard(-1, false)]);
    const slot = h("div", "o101-discard-slot");
    slot.dataset.drop = "discard";
    slot.setAttribute("aria-label", "Taş atma yuvası");
    slot.append(h("span", "o101-discard-label", "Taş At"));
    const mine = ((pub().discards || {})[String(rel.me)] || []);
    if (mine.length) slot.append(tileNode(mine[mine.length - 1]));
    slot.classList.toggle("is-ready", canDiscard());
    mount("o101-se", [slot, seatCard(rel.me, true)]);
    renderTakeHud();
    renderDiscardHud();
  }

  function renderCenter() {
    const p = pub();
    $("o101-stock-count").textContent = String(p.stock_left != null ? p.stock_left : 0);
    const stock = $("o101-stock");
    stock.classList.toggle("is-ready", canDraw());
    const ind = $("o101-indicator");
    ind.replaceChildren(h("span", "o101-cap", "Gösterge"));
    if (p.indicator) ind.append(tileNode(p.indicator));
    if (p.okey) ind.append(h("span", "o101-okey-hint", "Joker: " + okeyLabel(p.okey)));
    renderOkeyChip();
  }

  // 3D'de keçe gizli olduğu için joker okey her zaman durum çubuğunda / çipte görünür.
  function renderOkeyChip() {
    const chip = $("o101-okey-chip");
    if (!chip) return;
    const ok = pub().okey;
    if (!ok || !S.state || S.state.phase === "ended") {
      chip.hidden = true;
      chip.replaceChildren();
      return;
    }
    chip.hidden = false;
    chip.replaceChildren();
    chip.append(h("span", "o101-okey-chip-label", "Joker okey"));
    const face = h("span", "o101-okey-chip-face " + (COLOR_CLASS[ok.c] || "c-black"));
    face.append(h("b", "", String(ok.v)), h("span", "", "★"));
    chip.append(face);
    chip.title = "Göstergenin bir üstü. ★ işaretli taş jokerdir; «sahte» yazılı taş yalnız bu yüzdür.";
  }

  function fillOpensInto(box, opens, large) {
    box.replaceChildren();
    if (!opens.length) {
      box.append(h("p", "o101-opens-empty", "Açılan perler burada görünür"));
      return;
    }
    opens.forEach((entry) => {
      const row = h("div", "o101-open-row");
      const total = entry.melds.reduce((sum, m) => sum + (m.score || 0), 0);
      row.append(h("span", "o101-open-owner", entry.name + (entry.mode === "points" ? " · " + total : " · çift")));
      const wrap = h("div", "o101-open-melds");
      entry.melds.forEach((meld, index) => {
        const group = h("div", "o101-meld" + (meld.kind === "pair" ? " is-pair" : "") + (large ? " is-large" : ""));
        group.dataset.owner = entry.player;
        group.dataset.index = String(index);
        meld.tiles.forEach((tile) => group.append(tileNode(tile, { mini: true, fc: tile.fc, fv: tile.fv })));
        wrap.append(group);
      });
      row.append(wrap);
      box.append(row);
    });
  }

  function renderOpens() {
    const opens = pub().opens || [];
    fillOpensInto($("o101-opens"), opens, false);
    const hud = $("o101-opens-hud");
    $("o101-opens").hidden = isClassic(); // Düz Okey'de el açılmaz: açılan perler paneli yalnız 101'de
    if (!hud) return;
    if (isClassic() || S.mode !== "3d" || !S.state || S.state.phase !== "play") {
      hud.hidden = true;
      hud.replaceChildren();
      return;
    }
    hud.hidden = false;
    hud.classList.toggle("is-collapsed", S.opensHudCollapsed);
    hud.classList.toggle("is-focus", S.opensFocus);
    hud.replaceChildren();
    const title = h("div", "o101-opens-hud-title");
    const head = h("button", "o101-opens-hud-toggle", S.opensHudCollapsed ? "Açılan Perler ▸" : "Açılan Perler ▾");
    head.type = "button";
    head.addEventListener("click", () => {
      S.opensHudCollapsed = !S.opensHudCollapsed;
      renderOpens();
    });
    title.append(head);
    if (!S.opensHudCollapsed) {
      if (openedMode() === "points") title.append(h("small", "", "seçili taşı yeşil pere tıkla"));
      else if (!openedMode()) title.append(h("small", "", "işlemek için önce 101 ile el aç"));
      else title.append(h("small", "", "çift açanlar işleyemez"));
    }
    hud.append(title);
    if (!S.opensHudCollapsed) {
      const body = h("div", "o101-opens-hud-body");
      fillOpensInto(body, opens, true);
      hud.append(body);
    }
    highlightSelection();
  }

  function renderBar() {
    const p = pub();
    $("o101-round").textContent = p.round ? "El " + p.round : "";
    updateStatus();
  }

  function updateStatus() {
    const state = S.state;
    const status = $("o101-status");
    const hint = $("o101-hint");
    if (!state) return;
    let text = "";
    if (state.phase === "ended") text = "El bitti";
    else if (myTurn()) {
      const left = remaining();
      text = "SIRA SENDE — " + (canDraw() ? "desteden ya da sol kutudan taş çek" : "taş seç → sağdaki atma kutusuna at / Taş At / çift tıkla") + (left != null ? "  ·  " + left + " sn" : "");
    } else {
      const who = (state.players || [])[state.turn];
      text = "Sıra: " + (who ? who.name : "—");
    }
    const ok = pub().okey;
    if (ok && state.phase === "play") text += "  ·  Joker: " + okeyLabel(ok);
    if (state.kind === "okey101" && state.phase === "play") text += "  ·  Açılış Puanı: " + (S.evaluation ? S.evaluation.score : 0) + " / 101";
    status.textContent = text;
    hint.textContent = state.phase === "play" ? "Elinde " + (state.hand || []).length + " taş" : "";
    renderOkeyChip();
    const left = remaining();
    document.querySelectorAll("#o101 .o101-timer").forEach((node) => { node.textContent = left != null ? String(left) : ""; node.classList.toggle("is-low", left != null && left <= 5); });
  }

  function remaining() {
    const dl = Number(pub().turn_deadline || 0) * 1000;
    if (!dl || !S.state || S.state.phase !== "play") return null;
    return Math.max(0, Math.ceil((dl - (Date.now() + S.skew)) / 1000));
  }

  // ------------------------------------------------------------------ çizim: ıstaka ve araç çubuğu

  function renderRack() {
    const rack = $("o101-rack");
    const ev = evaluate();
    if (S.mode === "3d") {
      rack.replaceChildren();
      if (rack3d()) rack3d().setRack(S.rack, okey(), ev);
      renderCounter(ev);
      renderToolbar();
      return;
    }
    rack.replaceChildren();
    for (let row = 0; row < Rules.RACK_ROWS; row += 1) {
      const shelf = h("div", "o101-shelf");
      const cells = h("div", "o101-row");
      for (let col = 0; col < RACK_COLS; col += 1) {
        const index = row * RACK_COLS + col;
        const cell = h("div", "o101-slot");
        cell.dataset.slot = String(index);
        const tile = S.rack[index];
        if (tile) cell.append(tileNode(tile, { rack: true }));
        cells.append(cell);
      }
      const lip = h("div", "o101-lip");
      ev.melds.filter((m) => Math.floor(m.start / RACK_COLS) === row).forEach((m) => {
        const badge = h("span", "o101-badge", String(m.score));
        badge.style.left = ((m.start % RACK_COLS) / RACK_COLS) * 100 + "%";
        badge.style.width = ((m.end - m.start + 1) / RACK_COLS) * 100 + "%";
        badge.title = (m.kind === "run" ? "Seri" : "Grup") + " · " + m.score + " puan";
        lip.append(badge);
      });
      shelf.append(cells, lip);
      rack.append(shelf);
    }
    renderCounter(ev);
    renderToolbar();
  }

  function renderCounter(ev) {
    const label = $("o101-counter-label");
    const value = $("o101-counter-value");
    const box = $("o101-counter");
    const opened = openedMode();
    if (opened) {
      label.textContent = opened === "pairs" ? "Çift açtın" : "El açtın";
      value.textContent = opened === "pairs" ? "✓" : "✓ " + ((pub().opens || []).find((o) => o.player === myId())?.melds || []).reduce((s, m) => s + (m.score || 0), 0);
      box.classList.add("is-open");
      box.classList.remove("is-ready");
      return;
    }
    const pairProgress = ev.pairCount / Rules.PAIR_GOAL;
    const pointProgress = ev.score / Rules.OPEN_GOAL;
    const showPairs = ev.pairCount > 0 && pairProgress > pointProgress;
    label.textContent = showPairs ? "Çift Sayacı" : "Açılış Puanı";
    value.textContent = showPairs ? ev.pairCount + " / " + Rules.PAIR_GOAL + " Çift" : ev.score + " / " + Rules.OPEN_GOAL;
    box.classList.remove("is-open");
    box.classList.toggle("is-ready", ev.canOpen);
  }

  const isClassic = () => Boolean(S.state && S.state.kind === "duzokey");

  function renderToolbar() {
    const classic = isClassic();
    root.classList.toggle("is-classic", classic);
    $("o101-name").textContent = classic ? "Düz Okey" : "Okey 101";
    const finishBtn = $("o101-finish");
    finishBtn.hidden = !classic;
    finishBtn.disabled = !(classic && canDiscard());
    finishBtn.classList.toggle("is-hot", classic && canDiscard() && classicLooksFinished());
    const btn = $("o101-open");
    const ev = S.evaluation;
    const opened = openedMode();
    const ready = canDiscard() && (opened ? (opened === "pairs" ? ev.pairs.length > 0 : ev.melds.length > 0) : ev.canOpen);
    btn.disabled = !ready;
    btn.textContent = opened ? "Per Aç" : "El Aç";
    btn.classList.toggle("is-hot", ready);
    const layBtn = $("o101-lay-pairs");
    if (layBtn) {
      const ready = !classic && canDiscard() && openedMode() === "points" && pairsOnTable();
      layBtn.hidden = classic || openedMode() !== "points";
      layBtn.disabled = !ready;
      layBtn.classList.toggle("is-hot", ready);
    }
    const discardBtn = $("o101-discard-btn");
    if (discardBtn) {
      const can = canDiscard();
      discardBtn.disabled = !can;
      discardBtn.hidden = classic;
      discardBtn.classList.toggle("is-hot", can);
      discardBtn.textContent = S.selectedId && can ? "Seçileni At" : "Taş At";
      discardBtn.title = can
        ? (S.selectedId ? "Seçili taşı at (işlek/okey +101 olabilir)" : "Taş seç, sonra bas — veya çift tıkla")
        : "Önce taş çek";
    }
    const focusBtn = $("o101-focus-opens");
    if (focusBtn) {
      const playing = Boolean(S.state && S.state.phase === "play");
      focusBtn.hidden = classic || S.mode !== "3d";
      focusBtn.disabled = !playing;
      focusBtn.textContent = S.opensFocus ? "Masaya Dön" : "Açılan Taşlara Yaklaş";
      focusBtn.classList.toggle("is-hot", S.opensFocus);
    }
    const playing = Boolean(S.state && S.state.phase === "play");
    $("o101-series").disabled = !playing;
    $("o101-pairs").disabled = !playing;
    highlightSelection();
  }

  function renderResult() {
    const box = $("o101-result");
    const state = S.state;
    const result = state && state.phase === "ended" ? pub().result : null;
    if (!result) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    const card = h("div", "o101-result-card");
    const winner = result.rows.find((r) => r.winner);
    card.append(h("h2", "", result.draw ? "Deste bitti — el berabere" : (winner ? winner.name + " eli bitirdi" : "El bitti")));
    const classic = (result.mode === "classic") || (S.state && S.state.kind === "duzokey");
    if (!classic && result.special) {
      card.append(h("p", "o101-result-note", "Özel bitiş (çift ya da okey atarak): −202"));
    } else if (classic && !result.draw) {
      const pen = Number(result.penalty) || (result.special ? 4 : 2);
      card.append(h("p", "o101-result-note", "Rakiplerden " + pen + " puan düşüldü (20 puan sistemi" + (result.special ? ", özel bitiş" : "") + ")"));
    }
    const table = h("table", "o101-result-table");
    const head = h("tr");
    ["Oyuncu", "Durum", "Bu el", "Toplam"].forEach((label) => head.append(h("th", "", label)));
    table.append(head);
    result.rows.forEach((row) => {
      const tr = h("tr", row.winner ? "is-winner" : "");
      tr.append(h("td", "", row.id === myId() ? row.name + " (sen)" : row.name), h("td", "", row.note));
      const delta = h("td", "o101-delta " + (row.delta < 0 ? "is-good" : (row.delta > 0 ? "is-bad" : "")), (row.delta > 0 ? "+" : "") + row.delta);
      tr.append(delta, h("td", "", String(row.total)));
      table.append(tr);
    });
    card.append(table);
    const actions = h("div", "o101-result-actions");
    const next = h("button", "o101-btn is-primary", "Yeni El");
    next.type = "button";
    next.addEventListener("click", () => send({ type: "game", action: "next_hand", table_id: S.tableId }));
    const leave = h("button", "o101-btn is-ghost", "Masadan Kalk");
    leave.type = "button";
    leave.addEventListener("click", leaveTable);
    actions.append(next, leave);
    card.append(actions);
    box.replaceChildren(card);
    box.hidden = false;
  }

  function renderAll() {
    if (!S.state) return;
    renderBar();
    renderCorners();
    renderCenter();
    renderOpens();
    renderResult();
    if (!isDragging()) renderRack();
    else renderToolbar();
    // 3D masa: deste, gösterge, atış yığınları, rakip ıstakaları ve açılan perler gerçek nesneler olarak güncellenir
    syncPublic3d();
  }

  // ------------------------------------------------------------------ açma / kapama

  function show() {
    if (S.open) return;
    S.open = true;
    root.hidden = false;
    root.classList.remove("hidden");
    document.body.classList.add("is-okey101-open");
    if (typeof window.bcdSetLeaveTableVisible === "function") window.bcdSetLeaveTableVisible(false);
    // Masaya oturmuş ve 3D oda açıksa ıstaka 3D'de; aksi halde (ya da kullanıcı isterse) tam ekran 2D masa.
    setMode(!S.prefer2d && rack3d() && rack3d().available() ? "3d" : "2d");
  }

  // ------------------------------------------------------------------ görünüm kipi (3D masa / 2D yedek)

  const callbacks3d = {
    canStart: () => Boolean(S.state),
    onBegin: (id) => { S.selectedId = id; dragBegin(id); syncPublic3d(); },
    onHover: (target) => dragHover(target),
    onDrop: (id, target) => handleDrop(id, target),
    onCancel: () => dragCancel(),
    onSelect: (id) => selectTile(id),
    onMeldClick: (owner, index) => {
      if (!S.selectedId) return flash("Önce ıstakadan bir taş seç.");
      attachTile(S.selectedId, owner, index);
    },
    resolveDom: (el) => {
      if (el.closest("[data-drop='discard']") || el.closest("#o101-discard-btn")) return { kind: "discard" };
      const meld = el.closest(".o101-meld");
      if (meld) return { kind: "meld", owner: meld.dataset.owner, index: Number(meld.dataset.index) };
      return el.closest(".o101-seat, .o101-toolbar, .o101-bar") ? false : null;
    },
    onDouble: (id) => {
      if (Date.now() - S.lastDragAt > 700) discardTile(id);
    },
    onPick: (kind) => {
      if (kind === "stock") drawStock();
      else if (kind === "take") drawLeft();
      else if (kind === "discard") {
        if (!S.selectedId) return flash("Önce bir taş seç, sonra atma kutusuna tıkla.");
        discardTile(S.selectedId);
      }
    },
  };

  function isDragging() {
    return manager.dragging || Boolean(S.mode === "3d" && rack3d() && rack3d().isDragging());
  }

  // 3D kipte bindirme, 3D tuvalin üzerine oturur; tuvalin dışı (kenar çubukları) açık kalır.
  function syncRect() {
    // Katman 3D sahne kapsayıcısının (#office-floor) içinde: CSS (absolute inset-0) zaten tuvalle örtüşür.
    // Ekran koordinatı yazmak katmanı iki kez kaydırır.
    if (root.parentElement && root.parentElement.id === "office-floor") {
      root.style.left = root.style.top = root.style.width = root.style.height = "";
      return;
    }
    if (S.mode !== "3d") {
      root.style.left = root.style.top = root.style.width = root.style.height = "";
      return;
    }
    const rect = rack3d() && rack3d().canvasRect();
    if (!rect || !rect.width) return;
    root.style.left = rect.left + "px";
    root.style.top = rect.top + "px";
    root.style.width = rect.width + "px";
    root.style.height = rect.height + "px";
  }

  function updateToggle() {
    const button = $("o101-view");
    if (!button) return;
    const can3d = Boolean(rack3d() && rack3d().available());
    button.textContent = S.mode === "3d" ? "2D Masa" : "3D Masa";
    button.disabled = S.mode !== "3d" && !can3d;
    button.title = S.mode === "3d" ? "Tam ekran 2D masaya geç" : (can3d ? "Istakayı 3D masada oyna" : "3D masa için masaya oturmuş ve 3D odada olmalısın");
  }

  function setMode(next) {
    let mode = next;
    if (mode === "3d") {
      const r = rack3d();
      if (!r || !r.available() || !r.mount()) mode = "2d";
      else r.setCallbacks(callbacks3d);
    }
    if (S.mode === "3d" && mode !== "3d" && rack3d()) rack3d().unmount();
    S.mode = mode;
    root.classList.toggle("is-3d", mode === "3d");
    document.body.classList.toggle("is-okey101-3d", mode === "3d");
    syncRect();
    updateToggle();
    if (S.state) {
      renderRack();
      renderAll();
    }
  }

  function hide() {
    if (!S.open) return;
    S.open = false;
    root.hidden = true;
    manager.cancel();
    if (S.mode === "3d" && rack3d()) rack3d().unmount();
    S.mode = "2d";
    root.classList.remove("is-3d");
    syncRect();
    document.body.classList.remove("is-okey101-open", "is-okey101-3d");
    S.state = null;
    S.rack = Array(RACK_SIZE).fill(null);
    S.deal = -1;
    S.selectedId = "";
    S.opensFocus = false;
    clearTimeout(S.arrangeTimer);
  }

  function leaveTable() {
    if (typeof window.bcdGameLeave === "function") window.bcdGameLeave();
    else send({ type: "game", action: "leave", table_id: S.tableId });
    hide();
  }

  // ------------------------------------------------------------------ sürükle-bırak

  // Sürükleme olayları iki kipte de aynıdır: DOM taşları (2D) ve 3D taşlar aynı işleyicilere gelir.
  function dragBegin(id) {
    S.lastDragAt = Date.now();
    const canLay = canDiscard() && openedMode() === "points";
    document.querySelectorAll("#o101 .o101-meld").forEach((node) => {
      node.classList.toggle("can-attach", canLay && attachable(id, node.dataset.owner, Number(node.dataset.index)));
    });
    const ready = canDiscard();
    document.querySelectorAll("#o101 [data-drop='discard']").forEach((node) => node.classList.toggle("is-hot", ready));
    const disc = $("o101-discard-hud");
    if (disc) disc.classList.toggle("is-hot", ready);
  }

  function dragHover(target) {
    document.querySelectorAll("#o101 .is-over").forEach((node) => node.classList.remove("is-over"));
    if (!target) return;
    let node = null;
    if (target.kind === "slot") node = document.querySelector('#o101 .o101-slot[data-slot="' + target.index + '"]');
    else if (target.kind === "discard") {
      const hud = $("o101-discard-hud");
      node = (hud && !hud.hidden) ? hud : document.querySelector("#o101 [data-drop='discard']");
    } else node = document.querySelector('#o101 .o101-meld[data-owner="' + target.owner + '"][data-index="' + target.index + '"]');
    if (node) node.classList.add("is-over");
  }

  function clearDragMarks() {
    document.querySelectorAll("#o101 .can-attach, #o101 .is-hot").forEach((node) => node.classList.remove("can-attach", "is-hot"));
  }

  function handleDrop(id, target) {
    S.lastDragAt = Date.now();
    clearDragMarks();
    const from = S.rack.findIndex((tile) => tile && tile.id === id);
    if (from < 0) { renderRack(); return; }
    if (target && target.kind === "slot") {
      S.rack = Rules.moveTile(S.rack, from, target.index);
      renderRack();
      scheduleArrange();
    } else if (target && target.kind === "discard") {
      discardTile(id);
    } else if (target && target.kind === "meld") {
      attachTile(id, target.owner, target.index);
      renderRack();
    } else {
      renderRack();
    }
  }

  function dragCancel() {
    clearDragMarks();
    renderRack();
  }

  const manager = Drag.create({
    tileSelector: ".o101-tile[data-rack='1']",
    canStart: (el) => S.mode === "2d" && Boolean(S.state) && Boolean(el.closest("#o101-rack")),
    onBegin: (el) => dragBegin(el.dataset.id),
    resolveTarget: (x, y) => {
      const node = document.elementFromPoint(x, y);
      if (!node) return null;
      const slot = node.closest(".o101-slot");
      if (slot) return { kind: "slot", index: Number(slot.dataset.slot) };
      if (node.closest("[data-drop='discard']")) return { kind: "discard" };
      const meld = node.closest(".o101-meld");
      if (meld) return { kind: "meld", owner: meld.dataset.owner, index: Number(meld.dataset.index) };
      return null;
    },
    onHover: dragHover,
    onDrop: (el, target) => handleDrop(el.dataset.id, target),
    onCancel: dragCancel,
  });

  root.addEventListener("dblclick", (event) => {
    const el = event.target.closest ? event.target.closest(".o101-tile[data-rack='1']") : null;
    if (!el) return;
    event.preventDefault();
    if (Date.now() - S.lastDragAt > 700) discardTile(el.dataset.id);
  });

  // ------------------------------------------------------------------ olaylar

  $("o101-stock").addEventListener("click", drawStock);
  $("o101-leave").addEventListener("click", leaveTable);
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !S.open || S.mode !== "3d" || isDragging() || event.defaultPrevented) return;
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    leaveTable();
  });
  $("o101-view").addEventListener("click", () => {
    S.prefer2d = S.mode === "3d";
    setMode(S.mode === "3d" ? "2d" : "3d");
  });
  window.addEventListener("resize", () => {
    if (!S.open || S.mode !== "3d") return;
    syncRect();
    if (rack3d()) rack3d().refit();
  });
  $("o101-series").addEventListener("click", () => autoArrange("series"));
  $("o101-finish").addEventListener("click", finishHand);
  $("o101-pairs").addEventListener("click", () => autoArrange("pairs"));
  $("o101-open").addEventListener("click", openHand);
  $("o101-lay-pairs").addEventListener("click", layPairs);
  $("o101-discard-btn").addEventListener("click", discardSelected);
  $("o101-focus-opens").addEventListener("click", () => {
    toggleOpensFocus();
  });
  // Tab: 101 Okey'de açılan perlere kuşbakışı yaklaş / ıstakaya dön
  window.addEventListener("keydown", (event) => {
    if (!S.open || S.mode !== "3d" || event.key !== "Tab" || isClassic() || event.ctrlKey || event.altKey || event.metaKey) return;
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    event.preventDefault();
    toggleOpensFocus();
  }, true);
  // Açılan per paneline tıkla → seçili taşı işle
  root.addEventListener("click", (event) => {
    const meld = event.target.closest && event.target.closest("#o101-opens-hud .o101-meld, #o101-opens .o101-meld");
    if (!meld || !S.selectedId) return;
    event.preventDefault();
    attachTile(S.selectedId, meld.dataset.owner, Number(meld.dataset.index));
  });
  // 2D: kısa tıkla seç
  root.addEventListener("click", (event) => {
    if (S.mode !== "2d") return;
    const tile = event.target.closest && event.target.closest(".o101-tile[data-rack='1']");
    if (!tile || Date.now() - S.lastDragAt < 400) return;
    selectTile(tile.dataset.id);
  });
  // 3D sahnenin ESC ile masadan kalkma kısayolu modal açıkken devre dışıdır; çıkış için "Masadan Kalk".
  window.addEventListener("keydown", (event) => {
    if (S.open && event.key === "Escape") event.stopPropagation();
  }, true);
  setInterval(() => { if (S.open) updateStatus(); }, 250);

  // ------------------------------------------------------------------ sunucu durumu

  function onState(state) {
    if (!state || (state.kind !== "okey101" && state.kind !== "duzokey")) return false;
    if (state.you == null || (state.phase !== "play" && state.phase !== "ended")) {
      // Başka bir masanın (ya da izleyici) durumu açık masayı kapatmaz / kimliğini değiştirmez.
      if (S.open && state.you == null && state.id === S.tableId) hide();
      return true;
    }
    if (S.open && S.tableId && state.id && state.id !== S.tableId) return true; // başka masa: yok say
    S.tableId = state.id || (state.kind === "duzokey" ? "duzokey" : "okey101");
    S.state = state;
    if (state.server_now) S.skew = state.server_now * 1000 - Date.now();
    reconcile(state);
    if (S.selectedId && !(state.hand || []).some((t) => t.id === S.selectedId)) S.selectedId = "";
    show();
    renderAll();
    const pen = (state.public || {}).last_penalty;
    if (pen && pen.at && pen.at !== S.lastPenaltyAt) {
      S.lastPenaltyAt = pen.at;
      const mine = pen.player === myId();
      const why = pen.reason === "okey" ? "Okey attın" : "İşlek taş attın";
      flash((mine ? why : "Ceza") + " +" + (pen.amount || 101));
    }
    return true;
  }

  // Sunucu kural hatası: uyarı gösterilir, iyimser değişiklikler sunucu durumuyla düzeltilir.
  function onError(message) {
    flash(message || "Hamle yapılamadı.");
    send({ type: "game", action: "state", table_id: S.tableId });
  }

  function onRack(ids) {
    if (S.state && Array.isArray(ids)) applySlots(ids);
  }

  window.bcdOkey101 = {
    onState,
    onError,
    onRack,
    isOpen: () => S.open,
    close: hide,
    mode: () => S.mode,
    // Test ve hata ayıklama için salt okunur görünüm.
    debug: () => ({ rack: slotIds(), evaluation: S.evaluation, state: S.state }),
    ruleSet: Rules,
  };
})();
