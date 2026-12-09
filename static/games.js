(function () {
  // Okey 101: taşlar 3D ıstakada (office.js); DOM'da yalnız ince kontrol şeridi.
  const root = document.createElement("div");
  root.id = "game-root";
  root.innerHTML = [
    '<div id="game-join-bar" class="game-join-bar hidden" hidden>',
    '  <span id="game-join-label">Oyun masası</span>',
    '  <button id="game-join-open" type="button">Masa Kurulumu</button>',
    "</div>",
    '<div id="game-setup" class="game-setup hidden" hidden>',
    '  <div class="game-setup-card">',
    '    <button id="game-setup-close" class="game-setup-x" type="button" aria-label="Kapat">×</button>',
    '    <div class="game-setup-banner" id="game-setup-banner">',
    '      <div class="game-setup-icon" id="game-setup-icon" aria-hidden="true">🀄</div>',
    '      <div>',
    '        <p class="game-setup-slot" id="game-setup-slot">Masa 1</p>',
    '        <h2 id="game-setup-title">Okey</h2>',
    '        <p id="game-setup-players">4 oyuncu</p>',
    "      </div>",
    "    </div>",
    '    <p class="game-setup-label">Oyun seç</p>',
    '    <div class="game-setup-games" id="game-setup-games"></div>',
    '    <p class="game-setup-label">Hamle süresi</p>',
    '    <div class="game-setup-timers" id="game-setup-timers"></div>',
    '    <label class="game-setup-bots"><input id="game-setup-fill-bots" type="checkbox" checked> Boş koltukları bot ile doldur ve hemen başla</label>',
    '    <p class="game-setup-note" id="game-setup-note">İşaretli değilse masa açılır, arkadaşların oturup katılır; sonra Başlat\'a basarsın.</p>',
    '    <button id="game-setup-go" class="game-setup-go" type="button">Masayı kur</button>',
    "  </div>",
    "</div>",
    '<div id="game-lobby" class="game-lobby" hidden role="region" aria-label="Masa bekleme salonu">',
    '  <div class="game-lobby-head"><strong id="game-lobby-title">Masa</strong><span id="game-lobby-count"></span></div>',
    '  <div class="game-lobby-seats" id="game-lobby-seats"></div>',
    '  <p class="game-lobby-hint" id="game-lobby-hint"></p>',
    '  <div class="game-lobby-actions">',
    '    <button type="button" id="game-lobby-bot" class="is-ghost">Bot Ekle</button>',
    '    <button type="button" id="game-lobby-fill" class="is-ghost">Botla Doldur</button>',
    '    <button type="button" id="game-lobby-start" class="is-go">Başlat</button>',
    '    <button type="button" id="game-lobby-leave" class="is-danger">Kalk</button>',
    "  </div>",
    "</div>",
    '<div id="okey-board" class="okey-board hidden" hidden>',
    '  <div class="okey-felt">',
    '    <div class="okey-corner okey-corner-nw" data-corner="nw">',
    '      <div class="okey-discard-pile" id="okey-disc-nw" data-role="top"></div>',
    '      <div class="okey-seat okey-seat-chip" data-rel="top"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    "    </div>",
    '    <div class="okey-corner okey-corner-ne" data-corner="ne">',
    '      <div class="okey-discard-pile" id="okey-disc-ne" data-role="right"></div>',
    '      <div class="okey-seat okey-seat-chip" data-rel="right"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    "    </div>",
    '    <div class="okey-corner okey-corner-sw" data-corner="sw">',
    '      <button type="button" class="okey-discard-pile okey-left-take" id="okey-disc-sw" data-role="left" title="Yandan al"></button>',
    '      <div class="okey-seat okey-seat-chip" data-rel="left"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    "    </div>",
    '    <div class="okey-corner okey-corner-se" data-corner="se">',
    '      <div class="okey-discard-pile okey-my-discard" id="okey-disc-se" data-role="you" title="Taş Atma">',
    '        <span class="okey-disc-label">Taş Atma</span>',
    "      </div>",
    '      <div class="okey-seat okey-seat-chip is-you" data-rel="you"><div class="okey-avatar" id="okey-self-avatar"></div><div class="okey-seat-meta"><strong id="okey-self-name">Sen</strong><span id="okey-self-score"></span></div></div>',
    "    </div>",
    '    <div class="okey-center">',
    '      <button type="button" id="okey-stock" class="okey-stock" title="Ortadan çek"><span class="okey-stock-stack"></span><em>Deste</em><strong>0</strong></button>',
    '      <div id="okey-indicator" class="okey-indicator" title="Gösterge"></div>',
    '      <button type="button" id="okey-finish-zone" class="okey-finish-zone" title="Bitirme">Bitir</button>',
    "    </div>",
    '    <div class="okey-self">',
    '      <div class="okey-self-meta"><span id="okey-turn-hint"></span></div>',
    '      <div class="okey-rack-wrap" hidden aria-hidden="true">',
    '        <div id="okey-rack" class="okey-rack" aria-hidden="true"></div>',
    "      </div>",
    '      <div class="okey-toolbar">',
    '        <button type="button" id="okey-btn-series" title="Seri Diz">Seri Diz</button>',
    '        <button type="button" id="okey-btn-pairs" title="Çift Diz">Çift Diz</button>',
    '        <button type="button" id="okey-btn-discard">Taş At</button>',
    '        <button type="button" id="okey-btn-bots" hidden>Bot Ekle</button>',
    '        <button type="button" id="okey-btn-indicator">Gösterge Göster</button>',
    '        <button type="button" id="okey-btn-finish">Bitir</button>',
    '        <button type="button" id="okey-btn-view" hidden>Eski Istaka</button>',
    '        <button type="button" id="okey-btn-leave">Masadan Kalk</button>',
    "      </div>",
    "    </div>",
    "  </div>",
    "</div>",
    '<div id="okey-fly-layer" class="okey-fly-layer" aria-hidden="true"></div>',
    '<div id="game-hud" class="game-hud hidden" hidden>',
    '  <div class="game-hud-left">',
    '    <strong id="game-hud-title">Masa</strong>',
    '    <span id="game-hud-meta"></span>',
    '    <span id="game-hud-okey"></span>',
    "  </div>",
    '  <div class="game-hud-actions">',
    '    <button id="game-hud-series" type="button">Seri Diz</button>',
    '    <button id="game-hud-pairs" type="button">Çift Diz</button>',
    '    <button id="game-hud-roll" type="button">Zar At</button>',
    '    <button id="game-hud-view" type="button" hidden>Yeni Görünüm</button>',
    '    <button id="game-hud-leave" type="button">Masadan Kalk</button>',
    "  </div>",
    "</div>",
    '<div id="t3d" class="t3d hidden" hidden>',
    '  <div class="t3d-seat" data-rel="top"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    '  <div class="t3d-seat" data-rel="left"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    '  <div class="t3d-seat" data-rel="right"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    '  <div class="t3d-seat is-you" data-rel="you"><div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div></div>',
    '  <div class="t3d-info"><strong id="t3d-title"></strong><span id="t3d-meta"></span></div>',
    '  <div class="t3d-turn" id="t3d-turn"></div>',
    '  <div class="t3d-actions">',
    '    <button type="button" id="t3d-roll" hidden>Zar At</button>',
    '    <button type="button" id="t3d-view">Eski Görünüm</button>',
    '    <button type="button" id="t3d-leave">Masadan Kalk</button>',
    "  </div>",
    "</div>",
    '<div id="turn-glow" class="turn-glow" hidden aria-hidden="true"></div>',
    '<div id="turn-badge" class="turn-badge" hidden role="status" aria-live="polite"><strong>SIRA SENDE</strong><span id="turn-hint"></span><i class="turn-bar"><b id="turn-bar-fill"></b></i></div>',
    '<div id="okey-reveal" class="okey-reveal" hidden aria-live="polite"></div>',
    '<div id="game-flash" class="game-flash" hidden></div>',
    '<div id="okey-drag-ghost" class="okey-drag-ghost hidden" hidden></div>',
  ].join("");
  const officeHost = document.getElementById("office-floor") || document.getElementById("view-office");
  (officeHost || document.body).appendChild(root);

  // Sağ alt tek aksiyon alanı: "Masa kurulumu" kutusu ve oda sohbeti üst üste binmeden aynı sütunda.
  if (officeHost) {
    let actions = document.getElementById("office-actions");
    if (!actions) {
      actions = document.createElement("div");
      actions.id = "office-actions";
      actions.className = "office-actions";
      officeHost.appendChild(actions);
    }
    const bar = root.querySelector("#game-join-bar");
    const chat = document.getElementById("room-chat");
    if (bar) actions.appendChild(bar);
    if (chat) actions.appendChild(chat);
  }

  const joinBar = document.getElementById("game-join-bar");
  const joinLabel = document.getElementById("game-join-label");
  const joinOpen = document.getElementById("game-join-open");
  const setup = document.getElementById("game-setup");
  const setupBanner = document.getElementById("game-setup-banner");
  const setupIcon = document.getElementById("game-setup-icon");
  const setupSlot = document.getElementById("game-setup-slot");
  const setupTitle = document.getElementById("game-setup-title");
  const setupPlayers = document.getElementById("game-setup-players");
  const setupGames = document.getElementById("game-setup-games");
  const setupTimers = document.getElementById("game-setup-timers");
  const setupFillBots = document.getElementById("game-setup-fill-bots");
  const setupGo = document.getElementById("game-setup-go");
  const setupNote = document.getElementById("game-setup-note");
  const lobby = document.getElementById("game-lobby");
  const hud = document.getElementById("game-hud");
  const hudTitle = document.getElementById("game-hud-title");
  const hudMeta = document.getElementById("game-hud-meta");
  const hudOkey = document.getElementById("game-hud-okey");
  const hudSeries = document.getElementById("game-hud-series");
  const hudPairs = document.getElementById("game-hud-pairs");
  const hudRoll = document.getElementById("game-hud-roll");
  const flash = document.getElementById("game-flash");
  const okeyBoard = document.getElementById("okey-board");
  const okeyRack = document.getElementById("okey-rack");
  const okeyStock = document.getElementById("okey-stock");
  const okeyIndicator = document.getElementById("okey-indicator");
  const okeyFinishZone = document.getElementById("okey-finish-zone");
  const okeyDiscSE = document.getElementById("okey-disc-se");
  const okeyDiscSW = document.getElementById("okey-disc-sw");
  const okeyDiscNW = document.getElementById("okey-disc-nw");
  const okeyDiscNE = document.getElementById("okey-disc-ne");
  const okeyGhost = document.getElementById("okey-drag-ghost");
  const okeyTurnHint = document.getElementById("okey-turn-hint");
  const okeySelfName = document.getElementById("okey-self-name");
  const okeySelfScore = document.getElementById("okey-self-score");
  const okeySelfAvatar = document.getElementById("okey-self-avatar");

  let activeTable = "";
  let activeSlot = "";
  let states = {};
  let offered = "";
  let offeredLabel = "";
  let lastPistiLog = "";
  let setupKind = "duzokey";
  let setupTimer = 30;
  let turnDeadline = 0;
  let timerTick = null;
  let timeoutSent = false;

  const RACK_COLS = 15;
  const RACK_ROWS = 2;
  const RACK_SIZE = RACK_COLS * RACK_ROWS; // 30 slot — 2 katlı ıstaka

  /** @type {(object|null)[]} istemci yuva hafızası — sunucu dizilimi bozmaz */
  let rackSlots = Array(RACK_SIZE).fill(null);
  let rackDealSeq = -1;
  let drag = null;
  let paintPending = false;
  let indicatorShown = false;
  let lastHandSig = "";
  let animatingArrange = false;
  let selectedTileId = "";
  let seatedForTable = "";
  let lastPlaySyncSig = "";

  function setOkeyBoardOpen(on) {
    // 3D-only: taşlar masada; DOM'da yalnız ince kontrol çubuğu
    document.body.classList.toggle("is-okey-board-open", Boolean(on));
    document.body.classList.toggle("is-okey-hud", Boolean(on));
    document.body.classList.toggle("is-okey-3d", Boolean(on));
    const root = document.getElementById("game-root");
    if (root) root.classList.toggle("is-okey-open", Boolean(on));
    if (okeyBoard) {
      okeyBoard.classList.toggle("is-hud", Boolean(on));
      okeyBoard.classList.toggle("is-3d-only", Boolean(on));
    }
    if (typeof window.bcdSetLeaveTableVisible === "function") {
      window.bcdSetLeaveTableVisible(false);
    }
  }

  window.bcdApplyOkeyRackSlots = (ids) => {
    const state = states[activeTable];
    const byId = Object.create(null);
    (state && state.hand || []).forEach((t) => { byId[t.id] = t; });
    rackSlots.forEach((t) => { if (t) byId[t.id] = t; });
    const next = Array(RACK_SIZE).fill(null);
    (ids || []).slice(0, RACK_SIZE).forEach((id, i) => {
      if (id && byId[id]) next[i] = byId[id];
    });
    rackSlots = next;
    lastPlaySyncSig = "";
    if (state && typeof window.bcdSyncGamePlay === "function") {
      window.bcdSyncGamePlay(Object.assign({}, state, { rack: rackSlots.slice() }), activeSlot || offered || "masa1");
      lastPlaySyncSig = [
        state.turn, (state.public || {}).turn_phase, (state.public || {}).stock_left,
        (state.hand || []).map((t) => t.id).join(","),
        rackSlots.map((t) => (t && t.id) || "").join(","),
        JSON.stringify((state.public || {}).discards || {}),
        (((state.public || {}).opens || []).length),
      ].join("|");
    }
  };

  window.bcdSelectOkeyTile = (tileId) => {
    selectedTileId = tileId || "";
    const btnDiscard = document.getElementById("okey-btn-discard");
    const st = states[activeTable];
    const pub = (st && st.public) || {};
    if (btnDiscard) {
      const canDiscardNow = Boolean(st && st.turn === st.you && pub.turn_phase === "discard");
      btnDiscard.disabled = !canDiscardNow || !selectedTileId;
      btnDiscard.classList.toggle("is-hot", canDiscardNow);
    }
  };

  const COLOR_CLASS = { K: "is-red", M: "is-blue", S: "is-black", L: "is-orange", J: "is-joker" };
  const COLOR_DOT = { K: "#dc2626", M: "#2563eb", S: "#1e293b", L: "#d97706", J: "#d97706" };

  const GAME_OPTS = [
    { id: "duzokey", label: "Düz Okey", players: 4, icon: "🀄" },
    { id: "okey101", label: "101 Okey", players: 4, icon: "🔢" },
    { id: "pisti", label: "Pişti", players: 4, icon: "🃏" },
    { id: "tavla", label: "Tavla", players: 2, icon: "🎲" },
  ];
  const TIMER_OPTS = [
    { id: 15, label: "Hızlı", hint: "15 sn" },
    { id: 30, label: "Normal", hint: "30 sn" },
    { id: 60, label: "Yavaş", hint: "60 sn" },
  ];

  function send(payload) {
    if (typeof window.bcdSend === "function") window.bcdSend(payload);
    else if (window.bcdOfficeSocket && window.bcdOfficeSocket.readyState === 1) {
      window.bcdOfficeSocket.send(JSON.stringify(payload));
    }
  }

  function hideJoinBar() {
    joinBar.hidden = true;
    joinBar.classList.add("hidden");
  }

  function showJoin(tableId, label) {
    offered = tableId || "";
    offeredLabel = label || "";
    if (!offered || activeTable) {
      hideJoinBar();
      return;
    }
    joinLabel.textContent = (label || "Oyun") + " · kurulum";
    joinBar.hidden = false;
    joinBar.classList.remove("hidden");
  }

  function paintSetupGo() {
    const bots = Boolean(setupFillBots.checked);
    setupGo.textContent = bots ? "Botlarla başlat" : "Masayı aç · oyuncu bekle";
    if (setupNote) setupNote.hidden = bots;
  }

  function paintSetup() {
    paintSetupGo();
    const opt = GAME_OPTS.find((item) => item.id === setupKind) || GAME_OPTS[0];
    setupSlot.textContent = offeredLabel || activeSlot || "Masa";
    setupTitle.textContent = opt.label;
    setupPlayers.textContent = opt.players + " oyuncu";
    setupIcon.textContent = opt.icon;
    setupBanner.dataset.kind = opt.id;
    setupGames.replaceChildren();
    GAME_OPTS.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-setup-game" + (item.id === setupKind ? " is-on" : "");
      btn.innerHTML = "<span>" + item.icon + "</span><strong>" + item.label + "</strong>";
      btn.addEventListener("click", () => { setupKind = item.id; paintSetup(); });
      setupGames.append(btn);
    });
    setupTimers.replaceChildren();
    TIMER_OPTS.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-setup-timer" + (item.id === setupTimer ? " is-on" : "");
      btn.innerHTML = "<strong>" + item.label + "</strong><em>" + item.hint + "</em>";
      btn.addEventListener("click", () => { setupTimer = item.id; paintSetup(); });
      setupTimers.append(btn);
    });
  }

  let activeChair = 0;

  function openSetup(slotId, label, chair) {
    if (Number.isInteger(chair)) activeChair = chair;
    activeSlot = slotId || offered || "masa1";
    offered = activeSlot;
    offeredLabel = label || offeredLabel || activeSlot;
    paintSetup();
    setup.hidden = false;
    setup.classList.remove("hidden");
  }

  function closeSetup() {
    setup.hidden = true;
    setup.classList.add("hidden");
  }

  function showFlash(text) {
    flash.hidden = false;
    flash.textContent = text;
    flash.classList.remove("is-show");
    void flash.offsetWidth;
    flash.classList.add("is-show");
    clearTimeout(showFlash._t);
    showFlash._t = setTimeout(() => {
      flash.classList.remove("is-show");
      flash.hidden = true;
    }, 1600);
  }

  function activeOkey() {
    const st = states[activeTable];
    return (st && st.public && st.public.okey) || { c: "K", v: 1 };
  }

  function tileHtml(tile) {
    if (!tile) return "";
    const okey = activeOkey();
    const isFake = Boolean(tile.joker);
    const isReal = Boolean(tile.is_okey) && !isFake;
    // Sahte okey: gerçek okey'in sayı/rengi; gerçek okey: kendi yüzü + yıldız
    const faceC = isFake ? okey.c : tile.c;
    const faceV = isFake ? okey.v : tile.v;
    const cls = [
      "okey-tile",
      COLOR_CLASS[faceC] || "is-black",
      isReal ? "is-real-okey" : "",
      isFake ? "is-fake-okey" : "",
    ].filter(Boolean).join(" ");
    const star = isReal ? '<i class="okey-star" aria-hidden="true">★</i>' : "";
    const line = isReal ? '<i class="okey-okey-line" aria-hidden="true"></i>' : "";
    const label = isFake ? '<span class="okey-fake-tag">Okey</span>' : "";
    // Referans: sayı renkli, altında gri çukur (dimple)
    return '<div class="' + cls + '" data-id="' + tile.id + '">'
      + star + line
      + "<b>" + String(faceV) + "</b>"
      + '<span class="okey-dimple" aria-hidden="true"></span>'
      + label
      + "</div>";
  }

  // Düz Okey: el bitince kazananın perleri / çiftleri masa ortasında dizili açılır.
  function paintReveal(state) {
    const box = document.getElementById("okey-reveal");
    if (!box) return;
    const info = state && state.kind === "okey" && state.phase === "ended" && state.public ? state.public.revealed : null;
    if (!info || !Array.isArray(info.groups) || !info.groups.length) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    box.replaceChildren();
    const title = document.createElement("p");
    title.className = "okey-reveal-title";
    title.textContent = (info.name || "Oyuncu") + (info.pairs ? " çiftle bitirdi" : " eli bitirdi");
    const rows = document.createElement("div");
    rows.className = "okey-reveal-rows";
    info.groups.forEach((group) => {
      const row = document.createElement("div");
      row.className = "okey-reveal-group";
      row.innerHTML = group.map(tileHtml).join("");
      rows.appendChild(row);
    });
    const close = document.createElement("button");
    close.type = "button";
    close.className = "okey-reveal-close";
    close.setAttribute("aria-label", "Kapat");
    close.textContent = "×";
    close.addEventListener("click", () => { box.hidden = true; });
    box.append(close, title, rows);
    box.hidden = false;
  }

  // ---- "Sıra sende" göstergesi (Düz Okey, 101 Okey, Pişti, Tavla) ----
  let turnAudio = null;
  let wasMine = false;
  let turnTimer = 0;

  function playTurnChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!turnAudio) turnAudio = new Ctx();
      if (turnAudio.state === "suspended") turnAudio.resume().catch(() => {});
      const now = turnAudio.currentTime;
      [[660, 0], [880, 0.11]].forEach(([freq, delay]) => {
        const osc = turnAudio.createOscillator();
        const gain = turnAudio.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.05, now + delay + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.16);
        osc.connect(gain);
        gain.connect(turnAudio.destination);
        osc.start(now + delay);
        osc.stop(now + delay + 0.18);
      });
    } catch (error) {
      /* ses çalınamadı */
    }
  }

  function turnHintText(state) {
    const pub = state.public || {};
    if (state.kind === "pisti") return "Kart at";
    if (state.kind === "tavla") return pub.turn_phase === "roll" ? "Zar at" : "Pulunu sürükle";
    return pub.turn_phase === "discard" ? "Taş at" : "Taş çek";
  }

  function tickTurnBar(state) {
    clearInterval(turnTimer);
    const fill = document.getElementById("turn-bar-fill");
    const bar = fill && fill.parentElement;
    if (!fill) return;
    const pub = (state && state.public) || {};
    const deadline = Number(pub.turn_deadline || 0) * 1000;
    const total = Math.max(1, Number(pub.turn_seconds || 30)) * 1000;
    if (!deadline) { bar.hidden = true; return; }
    bar.hidden = false;
    const paint = () => {
      const left = Math.max(0, deadline - Date.now());
      fill.style.width = Math.min(100, (left / total) * 100) + "%";
      bar.classList.toggle("is-low", left < 6000);
    };
    paint();
    turnTimer = setInterval(paint, 250);
  }

  function updateTurnIndicator(state) {
    const badge = document.getElementById("turn-badge");
    const glow = document.getElementById("turn-glow");
    if (!badge || !glow) return;
    const live = Boolean(state && state.phase === "play" && ["okey", "okey101", "duzokey", "pisti", "tavla"].includes(state.kind));
    const mine = live && state.turn === state.you && state.you !== undefined && state.you !== null;
    document.body.classList.toggle("is-my-turn", mine);
    badge.hidden = !mine;
    glow.hidden = !mine;
    if (!mine) {
      clearInterval(turnTimer);
      wasMine = false;
      return;
    }
    document.getElementById("turn-hint").textContent = turnHintText(state);
    // Sıra kullanıcıya geçtiği an bir kez kısa bildirim sesi; aynı sıra içindeki çek -> at geçişinde tekrar çalmaz.
    if (!wasMine) playTurnChime();
    wasMine = true;
    tickTurnBar(state);
  }

  function firstEmptySlot() {
    for (let i = 0; i < RACK_SIZE; i += 1) if (!rackSlots[i]) return i;
    return -1;
  }

  // Okey 101 ve Düz Okey aynı masa arayüzünü (okey101.js) ve motoru (api/okey101.py) kullanır.
  function is101Kind(kind) {
    return kind === "okey101" || kind === "duzokey";
  }

  // Masa kimliği: "duzokey@masa2" = odadaki fiziksel masaya özel bağımsız oyun (eski "duzokey" tek masadır).
  const tableBase = (id) => String(id || "").split("@")[0];

  /** Bu fiziksel masada gerçek oyuncusu olan bir oyun varsa ona katılır; yoksa seçilen tür için masaya özel yeni kimlik. */
  function tableIdFor(slot, kind) {
    const live = Object.values(states).find((st) => st && st.slot === slot && String(st.id || "").includes("@")
      && (st.players || []).some((p) => p && !p.bot));
    if (live) return live.id;
    return kind + "@" + slot;
  }

  function isOkeyKind(state) {
    return state && state.kind === "okey"; // Okey 101 api/okey101.py + static/okey101.js
  }

  function playTileClick() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      playTileClick.ctx = playTileClick.ctx || new AC();
      const ctx = playTileClick.ctx;
      if (ctx.state === "suspended") ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      osc.type = "triangle";
      osc.frequency.value = 160 + Math.random() * 50;
      filter.type = "lowpass";
      filter.frequency.value = 900;
      gain.gain.value = 0.045;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
      osc.stop(ctx.currentTime + 0.1);
    } catch (_) { /* sessiz */ }
  }

  function flyTileTo(fromEl, toEl, tile, done) {
    const layer = document.getElementById("okey-fly-layer");
    if (!layer || !fromEl || !toEl) {
      if (done) done();
      return;
    }
    const a = fromEl.getBoundingClientRect();
    const b = toEl.getBoundingClientRect();
    const ghost = document.createElement("div");
    ghost.className = "okey-fly-tile";
    ghost.innerHTML = tileHtml(tile);
    ghost.style.left = a.left + "px";
    ghost.style.top = a.top + "px";
    ghost.style.width = a.width + "px";
    ghost.style.height = a.height + "px";
    layer.appendChild(ghost);
    requestAnimationFrame(() => {
      ghost.style.transform = "translate(" + (b.left - a.left) + "px," + (b.top - a.top) + "px) scale(0.95)";
      ghost.style.opacity = "0.15";
    });
    setTimeout(() => {
      ghost.remove();
      playTileClick();
      if (done) done();
    }, 320);
  }

  function syncRackFromHand(state, forceDeal) {
    const hand = state.hand || [];
    const handIds = new Set(hand.map((t) => t.id));
    const dealSeq = Number((state.public && state.public.deal_seq) || state.deal_seq || 0);
    const serverRack = Array.isArray(state.rack) ? state.rack : null;
    // Yalnızca yeni el (deal) sunucu dizilimini uygular — ara güncellemelerde oyuncu slotları korunur
    const newHand = state.phase === "play" && (forceDeal || rackDealSeq !== dealSeq || rackDealSeq < 0);
    if (newHand) {
      rackSlots = Array(RACK_SIZE).fill(null);
      if (serverRack && serverRack.length === RACK_SIZE) {
        serverRack.forEach((tile, i) => { rackSlots[i] = tile || null; });
      } else {
        hand.forEach((tile, i) => { if (i < RACK_SIZE) rackSlots[i] = tile; });
      }
      rackDealSeq = dealSeq;
      indicatorShown = false;
      return;
    }
    if (state.phase !== "play") return;
    // Atılan / açılan taş: kendi slotundan çıkar (diğer slotlar yerinde)
    for (let i = 0; i < RACK_SIZE; i += 1) {
      if (rackSlots[i] && !handIds.has(rackSlots[i].id)) rackSlots[i] = null;
    }
    const onRack = new Set(rackSlots.filter(Boolean).map((t) => t.id));
    // Yeni çekilen taş: ilk boş yuva (sunucu rack sırasını dayatma)
    hand.forEach((tile) => {
      if (!onRack.has(tile.id)) {
        const idx = firstEmptySlot();
        if (idx >= 0) {
          rackSlots[idx] = tile;
          onRack.add(tile.id);
        }
      } else {
        for (let i = 0; i < RACK_SIZE; i += 1) {
          if (rackSlots[i] && rackSlots[i].id === tile.id) rackSlots[i] = tile;
        }
      }
    });
  }

  function insertTileAt(from, to) {
    if (from === to || from < 0 || to < 0 || to >= RACK_SIZE) return;
    const tile = rackSlots[from];
    if (!tile) return;
    rackSlots[from] = null;
    if (!rackSlots[to]) {
      rackSlots[to] = tile;
      return;
    }
    // Dolu yuva: önce sağa kaydır, sağ doluysa sola
    let empty = -1;
    for (let i = to + 1; i < RACK_SIZE; i += 1) {
      if (!rackSlots[i]) { empty = i; break; }
    }
    if (empty >= 0) {
      for (let i = empty; i > to; i -= 1) rackSlots[i] = rackSlots[i - 1];
      rackSlots[to] = tile;
      return;
    }
    for (let i = to - 1; i >= 0; i -= 1) {
      if (!rackSlots[i]) { empty = i; break; }
    }
    if (empty >= 0) {
      for (let i = empty; i < to; i += 1) rackSlots[i] = rackSlots[i + 1];
      rackSlots[to] = tile;
      return;
    }
    // Hiç boş yoksa yer değiştir
    const other = rackSlots[to];
    rackSlots[to] = tile;
    rackSlots[from] = other;
  }

  function clearDropHighlight() {
    okeyRack.querySelectorAll(".okey-well.is-drop-target, .okey-well.is-drop-shift").forEach((n) => {
      n.classList.remove("is-drop-target", "is-drop-shift");
    });
    okeyDiscSE?.classList.remove("is-drop-target");
  }

  function highlightDropTarget(clientX, clientY) {
    clearDropHighlight();
    const target = slotFromPoint(clientX, clientY);
    if (typeof target === "number") {
      const well = okeyRack.querySelector('.okey-well[data-slot="' + target + '"]');
      if (!well) return;
      const occupied = Boolean(rackSlots[target]) && (!drag || target !== drag.fromSlot);
      well.classList.add(occupied ? "is-drop-shift" : "is-drop-target");
      return;
    }
    if (target === "discard") okeyDiscSE?.classList.add("is-drop-target");
  }

  function persistRack() {
    if (!activeTable) return;
    const slots = rackSlots.map((t) => (t && t.id) || null);
    send({ type: "game", action: "move", table_id: activeTable, step: "arrange", slots });
  }

  function seatRing(state) {
    const you = state.you;
    const players = state.players || [];
    const n = players.length;
    const filled = [];
    for (let i = 0; i < n; i += 1) if (players[i]) filled.push(i);
    if (you == null || you < 0) return { top: null, left: null, right: null };
    const pos = filled.indexOf(you);
    const left = filled[(pos + 1) % filled.length];
    const top = filled[(pos + 2) % filled.length];
    const right = filled[(pos + 3) % filled.length];
    return { top, left, right, you };
  }

  function paintDiscardPile(el, state, seatIndex, opts) {
    if (!el) return;
    const pile = seatIndex != null
      ? ((state.public && state.public.discards && state.public.discards[String(seatIndex)]) || [])
      : [];
    const top = pile[pile.length - 1];
    const label = el.classList.contains("okey-my-discard")
      ? '<span class="okey-disc-label">Taş Atma</span>'
      : "";
    el.innerHTML = (top ? tileHtml(top) : '<span class="okey-discard-empty">·</span>') + label;
    el.classList.toggle("is-takeable", Boolean(opts && opts.takeable));
    el.classList.toggle("has-tile", Boolean(top));
  }

  function paintSeatChip(el, state, seatIndex) {
    if (!el) return;
    const player = seatIndex != null ? (state.players || [])[seatIndex] : null;
    const avatar = el.querySelector(".okey-avatar");
    const strong = el.querySelector(".okey-seat-meta strong");
    const span = el.querySelector(".okey-seat-meta span");
    el.classList.toggle("is-turn", state.phase === "play" && state.turn === seatIndex);
    el.classList.toggle("is-empty", !player);
    if (!player) {
      if (avatar) avatar.textContent = "?";
      if (strong) strong.textContent = "Boş";
      if (span) span.textContent = "";
      return;
    }
    if (avatar) avatar.textContent = (player.name || "?").slice(0, 1).toUpperCase();
    if (strong) strong.textContent = player.name || "Oyuncu";
    const count = (state.public && state.public.hand_counts && state.public.hand_counts[player.id]) || 0;
    const score = (state.scores && state.scores[player.id]) != null ? state.scores[player.id] : "—";
    if (span) span.textContent = count + " taş · " + score + "p";
  }

  function updateTurnHint(state) {
    if (!state || !okeyTurnHint) return;
    const pub = state.public || {};
    const myTurn = state.turn === state.you;
    const phase = pub.turn_phase === "draw" ? "Taş çek" : (pub.turn_phase === "discard" ? "Taş at" : "");
    let timerText = "";
    if (turnDeadline) {
      const left = Math.max(0, Math.ceil((turnDeadline - Date.now()) / 1000));
      timerText = " · " + left + " sn";
    }
    okeyTurnHint.textContent = myTurn
      ? (phase + timerText)
      : ("Sıra: " + (((state.players || [])[state.turn] || {}).name || "—") + timerText);
  }

  // ---- Ortak 3D ıstaka (static/okey101_3d.js): kamera oturma açısında, taşlar 3D; kenarlar ince 2D katman ----
  let rackMode = false;
  let preferLegacy = false;
  let lastDragAt = 0;
  let lastDrop = null;
  const rack3d = () => window.bcdOkey101Rack || null;

  function rackCanDiscard() {
    const st = states[activeTable];
    return Boolean(st && st.phase === "play" && st.turn === st.you && (st.public || {}).turn_phase === "discard");
  }

  function clearRackMarks() {
    document.querySelectorAll("#okey-board .is-drop-target").forEach((n) => n.classList.remove("is-drop-target"));
  }

  const rackCallbacks = {
    canStart: () => Boolean(states[activeTable]) && states[activeTable].phase === "play",
    onBegin: (id) => {
      lastDragAt = Date.now();
      selectedTileId = id;
    },
    onHover: (target) => {
      clearRackMarks();
      if (target && target.kind === "discard") okeyDiscSE.classList.add("is-drop-target");
      else if (target && target.kind === "finish") okeyFinishZone.classList.add("is-drop-target");
    },
    onDrop: (id, target) => {
      lastDragAt = Date.now();
      lastDrop = { id, target };
      clearRackMarks();
      if (target && target.kind === "discard") {
        discardTile(id);
      } else if (target && target.kind === "finish") {
        requestFinish(id);
      } else if (target && target.kind === "slot") {
        const from = rackSlots.findIndex((t) => t && t.id === id);
        if (from >= 0 && from !== target.index) {
          insertTileAt(from, target.index);
          persistRack();
          playTileClick();
        }
      }
      paintOkeyBoard();
    },
    onCancel: () => { clearRackMarks(); paintOkeyBoard(); },
    resolveDom: (el) => {
      if (el.closest("#okey-disc-se")) return { kind: "discard" };
      if (el.closest("#okey-finish-zone")) return { kind: "finish" };
      return el.closest(".okey-corner, .okey-center, .okey-toolbar, .okey-self-meta") ? false : null;
    },
    onDouble: (id) => {
      if (Date.now() - lastDragAt > 700) discardTile(id);
    },
  };

  function enableRackMode() {
    if (rackMode) return true;
    const r = rack3d();
    if (preferLegacy || !r || !r.available() || !r.mount()) return false;
    r.setCallbacks(rackCallbacks);
    rackMode = true;
    okeyBoard.classList.add("is-rack3d");
    document.body.classList.add("is-okey-rack3d");
    lastPlaySyncSig = "";
    return true;
  }

  function disableRackMode() {
    if (!rackMode) return;
    rackMode = false;
    const r = rack3d();
    if (r) {
      r.cancelDrag();
      r.unmount();
    }
    okeyBoard.classList.remove("is-rack3d");
    document.body.classList.remove("is-okey-rack3d");
    clearRackMarks();
    lastPlaySyncSig = "";
  }

  function paintRackOverlay(state) {
    const ring = seatRing(state);
    const pub = state.public || {};
    const myTurn = state.turn === state.you;
    const phase = pub.turn_phase || "";
    const canDraw = myTurn && phase === "draw";
    const chips = { top: ring.top, right: ring.right, left: ring.left, you: ring.you };
    Object.keys(chips).forEach((rel) => {
      paintSeatChip(okeyBoard.querySelector('.okey-seat-chip[data-rel="' + rel + '"]'), state, chips[rel]);
    });
    paintDiscardPile(okeyDiscNW, state, ring.top, null);
    paintDiscardPile(okeyDiscNE, state, ring.right, null);
    const leftPile = ((pub.discards || {})[String(ring.left)] || []);
    paintDiscardPile(okeyDiscSW, state, ring.left, { takeable: canDraw && leftPile.length > 0 });
    paintDiscardPile(okeyDiscSE, state, ring.you, null);
    okeyDiscSW.disabled = !(canDraw && leftPile.length > 0);
    okeyBoard.querySelector(".okey-corner-sw").classList.toggle("is-hot", canDraw && leftPile.length > 0);
    okeyBoard.querySelector(".okey-corner-se").classList.toggle("is-hot", rackCanDiscard());
    okeyStock.classList.toggle("is-hot", canDraw);
    okeyStock.disabled = !canDraw;
    const left = okeyStock.querySelector("strong");
    if (left) left.textContent = String(pub.stock_left != null ? pub.stock_left : "");
    okeyIndicator.innerHTML = pub.indicator ? tileHtml(pub.indicator) : "";
    okeyFinishZone.disabled = !rackCanDiscard();
    const viewBtn = document.getElementById("okey-btn-view");
    if (viewBtn) {
      const can = Boolean(rack3d() && rack3d().available());
      viewBtn.hidden = !can && !preferLegacy;
      viewBtn.textContent = preferLegacy ? "Yeni Istaka" : "Eski Istaka";
    }
  }

  function paintOkeyBoard() {
    const state = states[activeTable];
    if (!state || !isOkeyKind(state) || state.phase !== "play") {
      okeyBoard.hidden = true;
      okeyBoard.classList.add("hidden");
      setOkeyBoardOpen(false);
      return;
    }
    if (drag || animatingArrange) {
      paintPending = true;
      updateTurnHint(state);
      return;
    }
    paintPending = false;
    okeyBoard.hidden = false;
    okeyBoard.classList.remove("hidden");
    okeyBoard.dataset.kind = state.kind;
    setOkeyBoardOpen(true);
    showHud(false);
    hideJoinBar();
    // Taşlar yalnız 3D ıstakada — DOM rack çizilmez
    const slotKey = activeSlot || offered || "masa1";
    const deal = Number((state.public && state.public.deal_seq) || state.deal_seq || 0);
    const seatKey = slotKey + ":" + String(state.you != null ? state.you : 0) + ":d" + deal + ":v25";
    if (typeof window.bcdSitAtGameTable === "function" && seatedForTable !== seatKey) {
      disableRackMode();
      window.bcdSitAtGameTable(slotKey, typeof window.bcdChairFor === "function" ? window.bcdChairFor(state.kind, state.you != null ? state.you : 0) : (state.you != null ? state.you : 0));
      seatedForTable = seatKey;
    }
    if (!rackMode) enableRackMode();
    if (typeof window.bcdLockTableControls === "function") window.bcdLockTableControls(true);

    syncRackFromHand(state, false);
    if (rackMode) {
      paintRackOverlay(state);
      rack3d().setRack(rackSlots, (state.public || {}).okey || null, null);
    } else {
      const viewBtn = document.getElementById("okey-btn-view");
      if (viewBtn) viewBtn.hidden = !(rack3d() && rack3d().available()) && !preferLegacy;
    }
    if (typeof window.bcdSyncGamePlay === "function") {
      const pubSync = state.public || {};
      const playSig = [
        state.turn, pubSync.turn_phase, pubSync.stock_left,
        (state.hand || []).map((t) => t.id).join(","),
        rackSlots.map((t) => (t && t.id) || "").join(","),
        JSON.stringify(pubSync.discards || {}),
        ((pubSync.opens || []).length),
        rackMode ? "r" : "l",
      ].join("|");
      if (playSig !== lastPlaySyncSig) {
        lastPlaySyncSig = playSig;
        window.bcdSyncGamePlay(Object.assign({}, state, { rack: rackSlots.slice(), rack3d: rackMode }), slotKey);
      }
    }
    const pub = state.public || {};
    const myTurn = state.turn === state.you;
    const canDiscard = myTurn && pub.turn_phase === "discard";
    updateTurnHint(state);
    okeyBoard.classList.toggle("is-my-turn", myTurn);
    okeyBoard.dataset.phase = pub.turn_phase || "";

    const btnBots = document.getElementById("okey-btn-bots");
    const btnInd = document.getElementById("okey-btn-indicator");
    if (btnBots) {
      const empty = (state.players || []).filter((p) => !p).length;
      btnBots.hidden = empty === 0 || state.phase === "play";
    }
    if (btnInd) btnInd.hidden = false;

    okeyRack.replaceChildren();
    const btnDiscard = document.getElementById("okey-btn-discard");
    if (btnDiscard) {
      btnDiscard.disabled = !canDiscard || !selectedTileId;
      btnDiscard.classList.toggle("is-hot", canDiscard);
    }
  }

  function positionGhost(clientX, clientY) {
    const z = uiZoom();
    okeyGhost.style.left = clientX / z + "px";
    okeyGhost.style.top = clientY / z + "px";
  }

  function showGhost(tile) {
    okeyGhost.hidden = false;
    okeyGhost.classList.remove("hidden");
    okeyGhost.innerHTML = tileHtml(tile);
    okeyGhost.setAttribute("aria-hidden", "true");
  }

  function hideGhost() {
    okeyGhost.hidden = true;
    okeyGhost.classList.add("hidden");
    okeyGhost.innerHTML = "";
  }

  function onTilePointerDown(event) {
    if (event.button !== 0) return;
    const tileEl = event.currentTarget;
    const slot = Number(tileEl.dataset.slot);
    const tile = rackSlots[slot];
    if (!tile) return;
    event.preventDefault();
    event.stopPropagation();
    // Native HTML5 drag'i tamamen kapat
    tileEl.draggable = false;
    try { tileEl.setPointerCapture(event.pointerId); } catch (_) { /* */ }
    drag = {
      tileId: tile.id,
      fromSlot: slot,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      active: false,
      tile: tile,
      tileEl: tileEl,
    };
    hideGhost();
    clearDropHighlight();
  }

  function uiZoom() {
    return window.bcdUiZoom ? window.bcdUiZoom() : 1; // CSS zoom yedeği: görüntü px -> CSS px
  }

  function onPointerMove(event) {
    if (!drag) return;
    if (drag.pointerId != null && event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    const dist = Math.hypot(dx, dy);
    if (!drag.active && dist > 4) {
      drag.active = true;
      drag.moved = true;
      showGhost(drag.tile);
      if (drag.tileEl) drag.tileEl.classList.add("is-dragging");
      document.body.classList.add("is-okey-dragging");
    }
    if (!drag.active) return;
    drag.moved = true;
    positionGhost(event.clientX, event.clientY);
    highlightDropTarget(event.clientX, event.clientY);
  }

  function slotFromPoint(x, y) {
    // Hayalet pointer-events:none — altındaki yuvayı oku
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const well = el.closest(".okey-well");
    if (well && okeyRack.contains(well) && well.dataset.slot != null) return Number(well.dataset.slot);
    if (el.closest("#okey-disc-se") || el.closest(".okey-my-discard")) return "discard";
    if (el.closest("#okey-finish-zone")) return "finish";
    if (el.closest(".okey-left-take") || el.closest("#okey-disc-sw")) return "left";
    if (el.closest("#okey-stock")) return "stock";
    return null;
  }

  function endPointerDrag(event) {
    if (!drag) return;
    if (event && drag.pointerId != null && event.pointerId !== drag.pointerId) return;
    const from = drag.fromSlot;
    const tileId = drag.tileId;
    const tileEl = drag.tileEl;
    const snap = drag.tile;
    const wasDrag = drag.moved && drag.active;
    const clientX = event ? event.clientX : drag.startX;
    const clientY = event ? event.clientY : drag.startY;
    try {
      if (tileEl && drag.pointerId != null) tileEl.releasePointerCapture(drag.pointerId);
    } catch (_) { /* */ }
    hideGhost();
    clearDropHighlight();
    document.body.classList.remove("is-okey-dragging");
    document.querySelectorAll(".okey-tile.is-dragging").forEach((n) => n.classList.remove("is-dragging"));
    drag = null;
    if (!wasDrag) {
      selectedTileId = tileId;
      document.querySelectorAll(".okey-tile.is-selected").forEach((n) => n.classList.remove("is-selected"));
      if (tileEl) tileEl.classList.add("is-selected");
      const btnDiscard = document.getElementById("okey-btn-discard");
      const st = states[activeTable];
      const pub = (st && st.public) || {};
      if (btnDiscard) {
        btnDiscard.disabled = !(st && st.turn === st.you && pub.turn_phase === "discard" && selectedTileId);
      }
      if (paintPending) paintOkeyBoard();
      return;
    }
    const target = slotFromPoint(clientX, clientY);
    if (target === "discard") {
      selectedTileId = tileId;
      flyTileTo(tileEl, okeyDiscSE, snap || { id: tileId, c: "S", v: 1 }, () => discardTile(tileId));
      return;
    }
    if (target === "finish") {
      send({ type: "game", action: "move", table_id: activeTable, step: "finish", tile_id: tileId });
      return;
    }
    if (typeof target === "number" && target !== from) {
      insertTileAt(from, target);
      persistRack();
      playTileClick();
    }
    paintOkeyBoard();
  }

  function onPointerUp(event) {
    endPointerDrag(event);
  }

  function discardTile(tileId) {
    const state = states[activeTable];
    if (!state || state.turn !== state.you || (state.public || {}).turn_phase !== "discard") {
      showFlash("Önce taş çekin, sonra atın.");
      return;
    }
    const id = tileId || selectedTileId;
    if (!id) {
      showFlash("Atmak için bir taş seçin veya sürükleyin.");
      return;
    }
    selectedTileId = "";
    send({ type: "game", action: "move", table_id: activeTable, step: "discard", tile_id: id });
  }

  function autoDiscardLocal() {
    const state = states[activeTable];
    if (!state || !isOkeyKind(state) || state.phase !== "play") return;
    if (state.turn !== state.you) return;
    const pub = state.public || {};
    if (pub.turn_phase === "draw") {
      send({ type: "game", action: "timeout", table_id: activeTable });
      return;
    }
    if (pub.turn_phase === "discard") {
      const pick = selectedTileId
        || (rackSlots.find((t) => t) && rackSlots.find((t) => t).id)
        || ((state.hand || [])[0] && state.hand[0].id);
      if (pick) {
        send({ type: "game", action: "move", table_id: activeTable, step: "discard", tile_id: pick });
      } else {
        send({ type: "game", action: "timeout", table_id: activeTable });
      }
    }
  }

  function requestFinish(tileId) {
    const payload = { type: "game", action: "move", table_id: activeTable, step: "finish" };
    if (tileId) payload.tile_id = tileId;
    send(payload);
  }

  function placeGroupsOnRack(groups) {
    const next = Array(RACK_SIZE).fill(null);
    let cursor = 0;
    groups.forEach((group, gi) => {
      if (!group.length) return;
      if (gi > 0) cursor += 1; // perler arası 1 boş yuva
      if (cursor < RACK_COLS && cursor + group.length > RACK_COLS) cursor = RACK_COLS;
      group.forEach((tile) => {
        if (cursor < RACK_SIZE) {
          next[cursor] = tile;
          cursor += 1;
        }
      });
    });
    return next;
  }

  function localArrange(mode) {
    const tiles = rackSlots.filter(Boolean);
    const okey = (states[activeTable] && states[activeTable].public && states[activeTable].public.okey) || { c: "K", v: 1 };
    const groups = mode === "pairs" ? groupPairsLocal(tiles, okey) : groupSeriesLocal(tiles, okey);
    rackSlots = placeGroupsOnRack(groups);
    lastPlaySyncSig = "";
    paintOkeyBoard();
    persistRack();
    send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange", mode: mode === "pairs" ? "pairs" : "series" });
    playTileClick();
  }

  // Yalnız gerçek okey joker gibi davranır (elde en fazla 2 tane; her biri bağımsız). Sahte okey (joker:true)
  // okeyin yüzünü taşıyan sıradan taştır; jokerin yerine geçmez.
  function isWild(tile, okey) {
    return Boolean(!tile.joker && tile.c === okey.c && tile.v === okey.v);
  }

  function groupPairsLocal(tiles, okey) {
    const remaining = tiles.slice();
    const groups = [];
    const used = new Set();
    remaining.forEach((a, i) => {
      if (used.has(a.id) || isWild(a, okey)) return;
      for (let j = i + 1; j < remaining.length; j += 1) {
        const b = remaining[j];
        if (used.has(b.id) || isWild(b, okey)) continue;
        if (a.c === b.c && a.v === b.v) {
          groups.push([a, b]);
          used.add(a.id);
          used.add(b.id);
          break;
        }
      }
    });
    const wilds = remaining.filter((t) => !used.has(t.id) && isWild(t, okey));
    const singles = remaining.filter((t) => !used.has(t.id) && !isWild(t, okey));
    while (singles.length && wilds.length) groups.push([singles.shift(), wilds.shift()]);
    while (wilds.length >= 2) groups.push([wilds.shift(), wilds.shift()]);
    singles.concat(wilds).forEach((t) => groups.push([t]));
    return groups;
  }

  function groupSeriesLocal(tiles, okey) {
    const pool = tiles.slice();
    const groups = [];
    const used = new Set();
    const take = (arr) => arr.forEach((t) => used.add(t.id));
    const free = () => pool.filter((t) => !used.has(t.id));

    // 1) Aynı sayılı gruplar (farklı renk, 3-4)
    const byVal = {};
    free().forEach((t) => {
      if (isWild(t, okey)) return;
      (byVal[t.v] || (byVal[t.v] = [])).push(t);
    });
    Object.keys(byVal).map(Number).sort((a, b) => a - b).forEach((v) => {
      const uniq = [];
      const seenC = new Set();
      byVal[v].forEach((t) => {
        if (!seenC.has(t.c) && !used.has(t.id)) { seenC.add(t.c); uniq.push(t); }
      });
      while (true) {
        const wilds = free().filter((t) => isWild(t, okey));
        if (uniq.length + wilds.length < 3 || uniq.length < 2) break;
        const takeN = Math.min(4, uniq.length);
        const need = Math.max(0, 3 - takeN);
        if (need > wilds.length) break;
        const pick = uniq.splice(0, takeN);
        const w = wilds.slice(0, need);
        const g = pick.concat(w);
        groups.push(g);
        take(g);
      }
    });

    // 2) Renk serileri (ardışık ≥3; 12-13-1)
    ["K", "M", "S", "L"].forEach((c) => {
      let again = true;
      while (again) {
        again = false;
        const sorted = free().filter((t) => !isWild(t, okey) && t.c === c).sort((a, b) => a.v - b.v);
        // En uzun ardışık zincir
        let best = [];
        let run = [];
        sorted.forEach((t) => {
          if (!run.length || t.v === run[run.length - 1].v + 1) run.push(t);
          else if (t.v === run[run.length - 1].v) { /* dup */ }
          else {
            if (run.length > best.length) best = run.slice();
            run = [t];
          }
        });
        if (run.length > best.length) best = run;
        // 12-13-1 özel
        const has = (v) => sorted.find((t) => t.v === v && !best.includes(t));
        if (sorted.some((t) => t.v === 12) && sorted.some((t) => t.v === 13) && sorted.some((t) => t.v === 1)) {
          const wrap = [sorted.find((t) => t.v === 12), sorted.find((t) => t.v === 13), sorted.find((t) => t.v === 1)].filter(Boolean);
          if (wrap.length === 3 && wrap.every((t) => !used.has(t.id)) && best.length < 3) best = wrap;
        }
        if (best.length >= 3) {
          groups.push(best);
          take(best);
          again = true;
        }
      }
    });

    // 3) Kalanlar: jokerleri tek bırak, diğerleri değer/renk sırası
    free()
      .sort((a, b) => (isWild(a, okey) ? 0 : 1) - (isWild(b, okey) ? 0 : 1) || String(a.c).localeCompare(b.c) || a.v - b.v)
      .forEach((t) => groups.push([t]));
    return groups;
  }

  function showHud(on) {
    hud.hidden = !on;
    hud.classList.toggle("hidden", !on);
    if (on) {
      hideJoinBar();
      if (typeof window.bcdSetLeaveTableVisible === "function") window.bcdSetLeaveTableVisible(true);
    }
  }

  // ---- Pişti / Tavla: ortak 3D masa (static/table3d_games.js); kenarlar ince 2D katman ----
  let t3dMode = false;
  let t3dKind = "";
  let preferLegacyTable = false;
  const t3dEl = document.getElementById("t3d");
  const t3dApi = () => window.bcdTable3D || null;
  const isT3dKind = (state) => Boolean(state && (state.kind === "pisti" || state.kind === "tavla"));

  function myIdOf(state) {
    const me = (state.players || [])[state.you];
    return me ? me.id : "";
  }

  function tavlaTargets(state, from) {
    const pub = state.public || {};
    const youId = myIdOf(state);
    const white = youId === pub.white;
    const board = pub.board || [];
    const moves = pub.moves_left || [];
    const bar = (pub.bar || {})[youId] || 0;
    if (!moves.length) return [];
    const mineOn = (stack) => (white ? stack < 0 : stack > 0);
    const homeOf = white ? [0, 1, 2, 3, 4, 5] : [18, 19, 20, 21, 22, 23];
    const open = (target) => (white ? target <= 1 : target >= -1);
    if (bar > 0) {
      if (from !== -1) return [];
      return [...new Set(moves.map((d) => (white ? 24 - d : d - 1)).filter((e) => open(board[e])))];
    }
    if (from < 0 || from > 23 || !mineOn(board[from])) return [];
    const canOff = board.every((n, i) => !mineOn(n) || homeOf.includes(i));
    const occupied = homeOf.filter((i) => mineOn(board[i]));
    const farthest = occupied.length ? (white ? Math.max(...occupied) : Math.min(...occupied)) : -1;
    const out = new Set();
    moves.forEach((d) => {
      const to = white ? from - d : from + d;
      if (to >= 0 && to <= 23) {
        if (open(board[to])) out.add(to);
      } else if (canOff) {
        const distance = white ? from + 1 : 24 - from;
        if (d === distance || (d > distance && from === farthest)) out.add(100);
      }
    });
    return [...out];
  }

  function t3dCanPlay() {
    const st = states[activeTable];
    if (!st || st.phase !== "play" || st.turn !== st.you) return false;
    const pub = st.public || {};
    return st.kind === "pisti" ? true : (pub.turn_phase === "play" && (pub.moves_left || []).length > 0);
  }

  function playPistiCard(id) {
    const st = states[activeTable];
    if (!st || st.turn !== st.you) { showFlash("Sıra sizde değil."); return; }
    send({ type: "game", action: "move", table_id: activeTable, card_id: String(id).replace(/^c:/, "") });
  }

  function playTavla(from, to) {
    send({ type: "game", action: "move", table_id: activeTable, step: "play", from, to });
  }

  const t3dCallbacks = {
    canStart: () => t3dCanPlay(),
    onBegin: (id) => {
      const st = states[activeTable];
      if (st && st.kind === "tavla" && t3dApi()) t3dApi().setHighlights(tavlaTargets(st, id === "bar" ? -1 : Number(String(id).slice(1))));
      if (st && st.kind === "pisti") t3dEl.classList.add("is-dragging");
    },
    onHover: () => {},
    onDrop: (id, target) => {
      const st = states[activeTable];
      if (t3dApi()) t3dApi().setHighlights([]);
      t3dEl.classList.remove("is-dragging");
      if (!st || !target) return;
      if (st.kind === "pisti") {
        if (target.kind === "floor") playPistiCard(id);
        return;
      }
      const from = id === "bar" ? -1 : Number(String(id).slice(1));
      const legal = tavlaTargets(st, from);
      if (target.kind === "point" && legal.includes(target.index)) playTavla(from, target.index);
      else if (target.kind === "off" && legal.includes(100)) playTavla(from, 100);
    },
    onCancel: () => {
      if (t3dApi()) t3dApi().setHighlights([]);
      t3dEl.classList.remove("is-dragging");
    },
    onDouble: (id) => {
      const st = states[activeTable];
      if (!st) return;
      if (st.kind === "pisti") { playPistiCard(id); return; }
      const from = id === "bar" ? -1 : Number(String(id).slice(1));
      const legal = tavlaTargets(st, from);
      if (legal.length) playTavla(from, legal[0]);
    },
  };

  function enableT3d(kind) {
    const api = t3dApi();
    if (t3dMode || preferLegacyTable || !api || !api.available() || !api.mount(kind)) return false;
    api.setCallbacks(t3dCallbacks);
    t3dMode = true;
    t3dKind = kind;
    t3dEl.hidden = false;
    t3dEl.classList.remove("hidden");
    t3dEl.dataset.kind = kind;
    document.body.classList.add("is-t3d-open");
    showHud(false);
    hideJoinBar();
    if (typeof window.bcdLockTableControls === "function") window.bcdLockTableControls(true);
    return true;
  }

  function disableT3d() {
    if (!t3dMode) return;
    t3dMode = false;
    t3dKind = "";
    const api = t3dApi();
    if (api) {
      api.cancelDrag();
      api.unmount();
    }
    t3dEl.hidden = true;
    t3dEl.classList.add("hidden");
    document.body.classList.remove("is-t3d-open");
  }

  function paintT3dSeat(el, state, seat) {
    if (!el) return;
    const player = seat != null ? (state.players || [])[seat] : null;
    el.hidden = !player;
    if (!player) return;
    const pub = state.public || {};
    const strong = el.querySelector("strong");
    const span = el.querySelector("span");
    el.querySelector(".okey-avatar").textContent = (player.name || "?").slice(0, 1).toUpperCase();
    strong.textContent = player.name || "Oyuncu";
    el.classList.toggle("is-turn", state.turn === seat);
    const score = (state.scores && state.scores[player.id]) != null ? state.scores[player.id] : 0;
    if (state.kind === "pisti") {
      const taken = ((pub.taken_counts || {})[player.id]);
      span.textContent = ((pub.hand_counts || {})[player.id] || 0) + " kart · " + score + "p" + (taken != null ? "" : "");
    } else {
      span.textContent = "Toplanan " + (((pub.off || {})[player.id]) || 0) + " · Bar " + (((pub.bar || {})[player.id]) || 0);
    }
  }

  function paintT3d(state) {
    const pub = state.public || {};
    const rel = (seat) => (((seat - (state.you || 0)) % 4) + 4) % 4;
    const slots = { top: null, left: null, right: null, you: state.you };
    (state.players || []).forEach((player, seat) => {
      if (!player || seat === state.you) return;
      if (state.kind === "tavla") slots.top = seat;
      else slots[{ 1: "right", 2: "top", 3: "left" }[rel(seat)]] = seat;
    });
    Object.keys(slots).forEach((key) => paintT3dSeat(t3dEl.querySelector('.t3d-seat[data-rel="' + key + '"]'), state, slots[key]));
    const myTurn = state.turn === state.you;
    const turnSeat = (state.players || [])[state.turn];
    document.getElementById("t3d-title").textContent = state.kind === "pisti" ? "Pişti" : "Tavla";
    const roll = document.getElementById("t3d-roll");
    if (state.kind === "pisti") {
      document.getElementById("t3d-meta").textContent = "Deste " + (pub.stock_left || 0) + " · Orta " + ((pub.floor || []).length);
      document.getElementById("t3d-turn").textContent = myTurn ? "Sıra sende — kartı ortaya sürükle" : "Sıra: " + (turnSeat ? turnSeat.name : "—");
      roll.hidden = true;
    } else {
      const left = (pub.moves_left || []).join(" · ");
      document.getElementById("t3d-meta").textContent = pub.dice && pub.dice.length ? "Zar " + pub.dice.join(" - ") + (left ? " · kalan " + left : "") : "";
      const phase = pub.turn_phase === "roll" ? "Zar at" : "Pulunu sürükle";
      document.getElementById("t3d-turn").textContent = myTurn ? "Sıra sende — " + phase : "Sıra: " + (turnSeat ? turnSeat.name : "—");
      roll.hidden = false;
      roll.disabled = !(myTurn && pub.turn_phase === "roll");
      roll.classList.toggle("is-hot", myTurn && pub.turn_phase === "roll");
    }
    const view = document.getElementById("t3d-view");
    view.textContent = preferLegacyTable ? "Yeni Görünüm" : "Eski Görünüm";
    if (t3dApi()) {
      t3dApi().setState(state);
      if (state.kind === "tavla" && !(t3dApi().isDragging())) t3dApi().setHighlights([]);
    }
  }

  function paintHud() {
    const state = states[activeTable];
    paintLobby(state);
    if (state && is101Kind(state.kind)) return; // tam ekran masa (okey101.js) kendi arayüzünü çizer
    if (!state || state.phase !== "play") disableRackMode();
    if (!state || state.phase !== "play" || !isT3dKind(state)) disableT3d();
    if (isT3dKind(state) && state.phase === "play") {
      if (!t3dMode || t3dKind !== state.kind) { disableT3d(); enableT3d(state.kind); }
      if (t3dMode) {
        paintT3d(state);
        return;
      }
    }
    if (!state) {
      showHud(false);
      okeyBoard.hidden = true;
      okeyBoard.classList.add("hidden");
      return;
    }
    if (isOkeyKind(state) && (state.phase === "play" || state.phase === "ended")) {
      if (state.phase === "ended") showFlash((state.log || []).slice(-1)[0] || "El bitti");
      paintReveal(state);
      if (state.phase === "play") {
        paintOkeyBoard();
        return;
      }
    }
    okeyBoard.hidden = true;
    okeyBoard.classList.add("hidden");
    setOkeyBoardOpen(false);
    if (typeof window.bcdLockTableControls === "function") window.bcdLockTableControls(false);
    if (state.phase === "play") hideJoinBar();
    showHud(true);
    const turnSeat = (state.players || [])[state.turn];
    const phase = state.phase === "play"
      ? ((state.public || {}).turn_phase === "draw" ? "Çek" : ((state.public || {}).turn_phase === "discard" ? "At" : "Oyna"))
      : state.phase;
    hudTitle.textContent = (state.label || activeTable) + (activeSlot ? " · " + activeSlot : "");
    let timerText = "";
    if (state.phase === "play" && turnDeadline) {
      const left = Math.max(0, Math.ceil((turnDeadline - Date.now()) / 1000));
      timerText = " · " + left + " sn";
    }
    hudMeta.textContent = phase + " · Sıra: " + (turnSeat ? turnSeat.name : "—") + timerText;
    const pub = state.public || {};
    if (pub.okey) {
      hudOkey.textContent = "Gösterge " + (pub.indicator ? (pub.indicator.c + pub.indicator.v) : "—")
        + " · Okey " + pub.okey.c + pub.okey.v;
    } else if (state.kind === "tavla") {
      hudOkey.textContent = "Zar: " + ((pub.dice || []).join("-") || "—");
    } else if (state.kind === "pisti") {
      hudOkey.textContent = "Orta " + ((pub.floor || []).length);
    } else hudOkey.textContent = "";
    hudSeries.hidden = true;
    hudPairs.hidden = true;
    hudRoll.hidden = state.kind !== "tavla";
    const hudView = document.getElementById("game-hud-view");
    if (hudView) hudView.hidden = !(isT3dKind(state) && preferLegacyTable && t3dApi() && t3dApi().available());
    if (typeof window.bcdSyncGamePlay === "function") {
      window.bcdSyncGamePlay(state, activeSlot || offered || "masa1");
    }
  }

  function syncDeadlineFromState(state) {
    const serverDl = state && state.public && Number(state.public.turn_deadline);
    if (serverDl > 0) {
      turnDeadline = serverDl * 1000;
      if (state.public.turn_seconds) window.__bcdGameTimer = Number(state.public.turn_seconds);
    } else if (!turnDeadline) {
      turnDeadline = Date.now() + (Number(window.__bcdGameTimer) || setupTimer || 30) * 1000;
    }
  }

  function armTimer() {
    clearInterval(timerTick);
    timeoutSent = false;
    const state = states[activeTable];
    syncDeadlineFromState(state);
    if (!turnDeadline) {
      turnDeadline = Date.now() + (Number(window.__bcdGameTimer) || setupTimer || 30) * 1000;
    }
    timerTick = setInterval(() => {
      const cur = states[activeTable];
      if (!cur || cur.phase !== "play" || is101Kind(cur.kind)) return; // 101 / Düz Okey süresini sunucu yönetir
      // Tam tahta boyama yapma — sadece süre metni (istaka sıfırlanmasın)
      if (isOkeyKind(cur)) updateTurnHint(cur);
      else paintHud();
      if (!isOkeyKind(cur)) return;
      if (!(turnDeadline && Date.now() >= turnDeadline)) return;
      const myTurn = cur.turn === cur.you;
      if (!myTurn) {
        // Bot/rakip süresi dolduysa sunucuyu dürt (donmasın)
        if (!timeoutSent) {
          timeoutSent = true;
          send({ type: "game", action: "timeout", table_id: activeTable });
        } else {
          send({ type: "game", action: "state", table_id: activeTable });
        }
        return;
      }
      if (!timeoutSent) {
        timeoutSent = true;
        send({ type: "game", action: "timeout", table_id: activeTable });
        // Yedek: 700ms sonra hâlâ aynı deadline ise yerel otomatik at
        setTimeout(() => {
          const again = states[activeTable];
          if (!again || again.phase !== "play" || again.turn !== again.you) return;
          const dl = Number((again.public || {}).turn_deadline || 0) * 1000;
          if (dl && Date.now() < dl) return;
          autoDiscardLocal();
        }, 700);
      } else {
        send({ type: "game", action: "state", table_id: activeTable });
      }
    }, 400);
  }

  function beginPlay(tableId, seat) {
    activeTable = tableId;
    rackDealSeq = -1;
    rackSlots = Array(RACK_SIZE).fill(null);
    hideJoinBar();
    const secs = Number(window.__bcdGameTimer) || setupTimer || 30;
    lastJoinAt = Date.now();
    send({ type: "game", action: "join", table_id: tableId, turn_seconds: secs, slot: activeSlot || offered || "", seat: Number.isInteger(seat) ? seat : -1 });
    send({ type: "game", action: "state", table_id: tableId });
    armTimer();
  }

  let setupBusy = false;
  function confirmSetup() {
    // Çift tıklama / çift tetik aynı masayı iki kez kurmasın.
    if (setupBusy) return;
    setupBusy = true;
    setTimeout(() => { setupBusy = false; }, 1500);
    const opt = GAME_OPTS.find((item) => item.id === setupKind) || GAME_OPTS[0];
    const slot = activeSlot || offered || "masa1";
    const tableId = tableIdFor(slot, opt.id);
    // Oturulan sandalye = sunucudaki koltuk: tavla gibi 2 kişilik masada ilk iki koltuk kullanılır.
    let seat = seatFor(opt.id, activeChair);
    if (seat >= opt.players) seat = 0;
    const chair = chairOf(opt.id, seat);
    activeTable = tableId;
    rackDealSeq = -1;
    hideJoinBar();
    closeSetup();
    window.__bcdGameTimer = setupTimer;
    if (typeof window.bcdSitAtGameTable === "function") window.bcdSitAtGameTable(slot, chair);
    if (typeof window.bcdSetGameTableLabel === "function") {
      window.bcdSetGameTableLabel(slot, (offeredLabel || "Masa") + " · " + opt.label);
    }
    beginPlay(tableId, seat);
    if (setupFillBots.checked) {
      // Botlar ve el başlangıcı tek istekle: sunucu koltukları el 'play' olmadan ÖNCE doldurur, sonra dağıtır.
      send({ type: "game", action: "start", table_id: tableId, turn_seconds: setupTimer, fill_bots: true, slot });
    } else {
      showFlash("Masa açıldı — arkadaşlarının oturmasını bekle, hazır olunca Başlat.");
    }
  }

  // ---- Çok oyunculu masa: koltuk ↔ sandalye eşlemesi, mevcut masaya katılma, bot yerine geçme ----
  const seatCount = (kind) => (GAME_OPTS.find((item) => item.id === kind) || { players: 4 }).players;
  // Okey masalarında koltuk 4-sandalye (ters yön); diğerlerinde aynı. (office.js bcdChairFor ile aynı kural)
  const chairOf = (kind, seat) => (is101Kind(kind) ? (4 - seat) % 4 : seat);
  const seatFor = (kind, chair) => chairOf(kind, Number.isInteger(chair) ? chair : 0);

  function tableState(slot) {
    return Object.values(states).find((st) => st && st.slot === slot && String(st.id || "").includes("@")
      && (st.players || []).some(Boolean)) || null;
  }

  function sitAndEnter(st, slot, label, seat, action) {
    activeTable = st.id;
    activeSlot = slot;
    offered = slot;
    offeredLabel = label || offeredLabel;
    rackDealSeq = -1;
    hideJoinBar();
    closeSetup();
    if (typeof window.bcdSitAtGameTable === "function") window.bcdSitAtGameTable(slot, chairOf(st.kind, seat));
    if (typeof window.bcdSetGameTableLabel === "function") window.bcdSetGameTableLabel(slot, (label || "Masa") + " · " + (st.label || ""));
    if (action === "take_seat") {
      send({ type: "game", action: "take_seat", table_id: st.id, seat });
      send({ type: "game", action: "state", table_id: st.id });
      armTimer();
    } else {
      beginPlay(st.id, seat);
    }
  }

  /** Masaya/sandalyeye tıklama: boş masa → kurulum; bekleyen masa → katıl; süren el → bot yerine geç. */
  async function onTableClick(slotId, label, chair) {
    const slot = slotId || "masa1";
    const st = tableState(slot);
    if (!st) { openSetup(slot, label, chair); return; }
    if (st.id === activeTable) return;
    let seat = seatFor(st.kind, chair);
    const players = st.players || [];
    if (seat >= players.length) seat = 0;
    const row = players[seat];
    if (st.phase === "lobby" || st.phase === "ended") {
      // Bekleme salonu: boş ya da bot koltuğuna otur. İnsan oturuyorsa ilk boş koltuk.
      if (row && !row.bot) {
        const free = players.findIndex((p) => !p || p.bot);
        if (free < 0) { showFlash("Masa dolu."); return; }
        seat = free;
      }
      sitAndEnter(st, slot, label, seat, "join");
      return;
    }
    // Süren el: yalnız bot koltuğu devralınır.
    const botSeat = row && row.bot ? seat : players.findIndex((p) => p && p.bot);
    if (botSeat < 0) { showFlash("Bu masada el sürüyor ve boş koltuk yok. El bitince katılabilirsin."); return; }
    const botName = (players[botSeat] || {}).name || "bot";
    const ok = window.bcdConfirm
      ? await window.bcdConfirm({ title: "Oyuna Katıl", message: botName + " yerine oyuna girmek ister misin? Elini ve puanını devralırsın.", confirmText: "Katıl", cancelText: "Vazgeç" })
      : window.confirm(botName + " yerine oyuna katılmak ister misin?");
    if (!ok) return;
    sitAndEnter(st, slot, label, botSeat, "take_seat");
  }

  // ---- Bekleme salonu paneli: koltuklar, bot ekle / botla doldur / başlat ----
  function paintLobby(state) {
    if (!lobby) return;
    const show = Boolean(state && state.id === activeTable && state.phase === "lobby" && state.you != null);
    lobby.hidden = !show;
    if (!show) return;
    const players = state.players || [];
    document.getElementById("game-lobby-title").textContent = (state.label || "Masa") + (activeSlot ? " · " + activeSlot : "");
    const filled = players.filter(Boolean).length;
    document.getElementById("game-lobby-count").textContent = filled + "/" + players.length;
    const box = document.getElementById("game-lobby-seats");
    box.replaceChildren(...players.map((player, index) => {
      const chip = document.createElement("div");
      chip.className = "game-lobby-seat" + (player ? (player.bot ? " is-bot" : " is-human") : " is-empty") + (index === state.you ? " is-you" : "");
      const name = document.createElement("strong");
      name.textContent = player ? (index === state.you ? "Sen" : player.name || "Oyuncu") : "Boş";
      const meta = document.createElement("span");
      meta.textContent = player ? (player.bot ? "bot" : "oyuncu") : "oturabilir";
      chip.append(name, meta);
      return chip;
    }));
    const hint = document.getElementById("game-lobby-hint");
    hint.textContent = filled < 2 ? "Başlamak için en az 2 oyuncu gerekir: arkadaşlarını bekle ya da bot ekle." : "Hazırsan Başlat'a bas; boş koltuklar için Botla Doldur'u kullan.";
    document.getElementById("game-lobby-start").disabled = filled < 2;
    document.getElementById("game-lobby-bot").disabled = filled >= players.length;
    document.getElementById("game-lobby-fill").disabled = filled >= players.length;
  }

  document.getElementById("game-lobby-bot").addEventListener("click", () => send({ type: "game", action: "add_bot", table_id: activeTable }));
  document.getElementById("game-lobby-fill").addEventListener("click", () => send({ type: "game", action: "start", table_id: activeTable, turn_seconds: setupTimer, fill_bots: true, slot: activeSlot }));
  document.getElementById("game-lobby-start").addEventListener("click", () => send({ type: "game", action: "start", table_id: activeTable, turn_seconds: setupTimer, slot: activeSlot }));
  document.getElementById("game-lobby-leave").addEventListener("click", () => leavePlay());
  setupFillBots.addEventListener("change", paintSetupGo);

  function leavePlay() {
    pistiReplay = null;
    lastPistiSeq = null;
    updateTurnIndicator(null);
    paintReveal(null);
    disableRackMode();
    disableT3d();
    if (window.bcdOkey101) window.bcdOkey101.close();
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    showHud(false);
    okeyBoard.hidden = true;
    okeyBoard.classList.add("hidden");
    setOkeyBoardOpen(false);
    selectedTileId = "";
    seatedForTable = "";
    lastPlaySyncSig = "";
    rackDealSeq = -1;
    rackSlots = Array(RACK_SIZE).fill(null);
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();
    if (typeof window.bcdLockTableControls === "function") window.bcdLockTableControls(false);
    if (typeof window.bcdLeaveGameTable === "function") window.bcdLeaveGameTable();
    if (activeSlot && typeof window.bcdSetGameTableLabel === "function") {
      window.bcdSetGameTableLabel(activeSlot, (offeredLabel || "Masa") + " (Boş)");
    }
    activeTable = "";
    clearInterval(timerTick);
  }

  joinOpen.addEventListener("click", () => { if (offered) onTableClick(offered, offeredLabel, activeChair); });
  document.getElementById("game-setup-close").addEventListener("click", closeSetup);
  setup.addEventListener("click", (event) => { if (event.target === setup) closeSetup(); });
  setupGo.addEventListener("click", confirmSetup);
  hudSeries.addEventListener("click", () => localArrange("series"));
  hudPairs.addEventListener("click", () => localArrange("pairs"));
  hudRoll.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "roll" }));
  document.getElementById("game-hud-leave").addEventListener("click", leavePlay);

  document.getElementById("okey-btn-series").addEventListener("click", () => localArrange("series"));
  document.getElementById("okey-btn-pairs").addEventListener("click", () => localArrange("pairs"));
  document.getElementById("okey-btn-discard")?.addEventListener("click", () => discardTile(selectedTileId));
  document.getElementById("okey-btn-finish").addEventListener("click", () => requestFinish());
  document.getElementById("okey-btn-leave").addEventListener("click", leavePlay);
  document.getElementById("t3d-roll").addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "roll" }));
  document.getElementById("t3d-leave").addEventListener("click", leavePlay);
  document.getElementById("game-hud-view").addEventListener("click", () => { preferLegacyTable = false; paintHud(); });
  document.getElementById("t3d-view").addEventListener("click", () => {
    preferLegacyTable = !preferLegacyTable;
    if (preferLegacyTable) disableT3d();
    paintHud();
  });
  window.addEventListener("resize", () => {
    if (t3dMode && t3dApi()) t3dApi().refit();
    if (rackMode && rack3d()) rack3d().refit();
  });
  window.bcdTable3DState = { mode: () => (t3dMode ? "t3d:" + t3dKind : "legacy"), targets: (from) => { const st = states[activeTable]; return st ? tavlaTargets(st, from) : []; } };
  document.getElementById("okey-btn-view")?.addEventListener("click", () => {
    preferLegacy = !preferLegacy;
    if (preferLegacy) disableRackMode();
    lastPlaySyncSig = "";
    paintOkeyBoard();
  });
  window.bcdOkeyRack = { mode: () => (rackMode ? "rack3d" : "legacy"), debug: () => ({ lastDrop, st: (states[activeTable] ? { turn: states[activeTable].turn, you: states[activeTable].you, ph: (states[activeTable].public || {}).turn_phase, hand: (states[activeTable].hand || []).length, disc: (states[activeTable].public || {}).discards } : null), rackSlots: rackSlots.map((t) => (t && t.id) || null), selectedTileId }) };
  document.getElementById("okey-btn-bots")?.addEventListener("click", () => {
    // Bot yalnız el başlamadan önce eklenir.
    const st = states[activeTable];
    if (st && st.phase === "play") return;
    send({ type: "game", action: "add_bot", table_id: activeTable });
  });
  document.getElementById("okey-btn-indicator").addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "show_indicator" });
  });
  okeyStock.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const empty = firstEmptySlot();
    const well = empty >= 0 ? okeyRack.querySelector('.okey-well[data-slot="' + empty + '"]') : null;
    flyTileTo(okeyStock, well || okeyRack, { id: "tmp", c: "S", v: 1 }, () => {
      send({ type: "game", action: "move", table_id: activeTable, step: "draw_stock" });
    });
  });
  okeyDiscSW.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const empty = firstEmptySlot();
    const well = empty >= 0 ? okeyRack.querySelector('.okey-well[data-slot="' + empty + '"]') : null;
    flyTileTo(okeyDiscSW, well || okeyRack, { id: "tmp", c: "K", v: 1 }, () => {
      send({ type: "game", action: "move", table_id: activeTable, step: "draw_discard" });
    });
  });
  okeyFinishZone.addEventListener("click", (ev) => {
    ev.preventDefault();
    requestFinish();
  });

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  window.bcdGameLeave = leavePlay;
  window.bcdGameOffer = showJoin;
  window.bcdGameOpen = (tableId) => beginPlay(tableId);
  window.bcdOpenTableSetup = onTableClick;
  window.bcdOnLeaveGameTable = () => {
    disableRackMode();
    disableT3d();
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    showHud(false);
    okeyBoard.hidden = true;
    okeyBoard.classList.add("hidden");
    setOkeyBoardOpen(false);
    selectedTileId = "";
    rackDealSeq = -1;
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();
    activeTable = "";
  };
  // ---- Pişti: oynanan kartlar sırayla, yığının üstünde görünür (bot hamleleri arasında bekleme) ----
  let lastPistiSeq = null;
  let lastPistiTable = "";
  let pistiReplay = null;
  const PISTI_SHOW_MS = 800;      // atılan kart yığında görünür (bot hamleleri arası)
  const PISTI_CAPTURE_MS = 1000;  // yer alınırken son kart yığının üstünde açık kalır
  const PISTI_GAP_MS = 700;       // toplama sonrası bir sonraki hamleye kadar

  function runPistiReplay(final, plays) {
    const tid = final.table_id;
    pistiReplay = { latest: final };
    let i = 0;
    const show = (floor, turn) => {
      if (pistiReplay === null || activeTable !== tid) return;
      const base = final.state;
      const preview = Object.assign({}, base, { turn, public: Object.assign({}, base.public, { floor }) });
      states[tid] = preview;
      paintHud();
      updateTurnIndicator(preview);
    };
    const finish = () => {
      const last = pistiReplay && pistiReplay.latest;
      pistiReplay = null;
      if (last && activeTable === tid) {
        lastPistiLog = ((last.state && last.state.log) || []).join(" ");
        window.bcdOnGameEvent(last);
      }
    };
    const next = () => {
      if (!pistiReplay || activeTable !== tid) { pistiReplay = null; return; }
      if (i >= plays.length) { finish(); return; }
      const play = plays[i++];
      show(play.floor, play.seat);
      playTileClick();
      if (play.captured) {
        setTimeout(() => {
          show([], play.next);
          if (play.pisti) showFlash(play.jack ? "VALE PİŞTİ! +20" : "PİŞTİ! +10");
          setTimeout(next, PISTI_GAP_MS);
        }, PISTI_CAPTURE_MS);
      } else {
        setTimeout(next, PISTI_SHOW_MS);
      }
    };
    next();
  }

  function maybeReplayPisti(payload) {
    const st = payload.state;
    if (!st || st.kind !== "pisti" || payload.table_id !== activeTable) return false;
    if (pistiReplay) { pistiReplay.latest = payload; return true; }
    const plays = (st.public && st.public.plays) || [];
    const maxSeq = plays.length ? plays[plays.length - 1].seq : 0;
    if (lastPistiSeq === null || lastPistiTable !== activeTable) {
      lastPistiSeq = maxSeq;
      lastPistiTable = activeTable;
      return false; // ilk görüş: geçmiş hamleler tekrar oynatılmaz
    }
    if (maxSeq < lastPistiSeq) { lastPistiSeq = maxSeq; return false; } // yeni el
    const fresh = plays.filter((play) => play.seq > lastPistiSeq);
    lastPistiSeq = maxSeq;
    if (!fresh.length || !plays.length) return false;
    runPistiReplay(payload, fresh);
    return true;
  }

  // Katılma reddedilirse (masa dolu, el sürüyor...) sandalyede boşuna oturmayalım: koltuğu olmayan istemci kalkar.
  let seatCheckTimer = 0;
  function scheduleSeatCheck() {
    clearTimeout(seatCheckTimer);
    seatCheckTimer = setTimeout(() => {
      const st = activeTable && states[activeTable];
      if (activeTable && (!st || st.you == null) && !joinInFlight()) leavePlay();
    }, 900);
  }
  const joinInFlight = () => Date.now() - lastJoinAt < 700;
  let lastJoinAt = 0;

  window.bcdOnGameEvent = (payload) => {
    if (!payload) return;
    if (payload.error && activeTable) scheduleSeatCheck();
    if (maybeReplayPisti(payload)) return;
    // Başka masaların durumu (state izolasyonu): yalnız oturulan masa göstergeyi günceller.
    if (payload.state && payload.state.kind && payload.table_id === activeTable) updateTurnIndicator(payload.state);
    // Okey 101: kişiye özel durum static/okey101.js tam ekran masasına gider; eski 3D/HUD yolu işlemez.
    if (payload.state && is101Kind(payload.state.kind)) {
      states[payload.table_id] = payload.state;
      if (typeof window.bcdOkeyPublicSync === "function") window.bcdOkeyPublicSync(payload.state);
      if (window.bcdOkey101) window.bcdOkey101.onState(payload.state);
      if (payload.table_id === activeTable) paintLobby(payload.state);
      return;
    }
    if (is101Kind(tableBase(payload.table_id)) && window.bcdOkey101) {
      // Başka masadan gelen hata / ıstaka olayı oturulan masayı etkilemez.
      if (payload.table_id && activeTable && payload.table_id !== activeTable) return;
      if (payload.action === "rack") window.bcdOkey101.onRack(payload.slots);
      else if (payload.error) window.bcdOkey101.onError(payload.error);
      return;
    }
    if (payload.state && payload.table_id) {
      const prev = states[payload.table_id];
      const prevTurn = prev && prev.turn;
      const prevDeadline = prev && prev.public && prev.public.turn_deadline;
      states[payload.table_id] = payload.state;
      if (payload.table_id === activeTable) {
        // deal_seq değiştiyse syncRackFromHand el başı doldurur; aksi halde yerler korunur
        syncDeadlineFromState(payload.state);
        const dl = payload.state.public && payload.state.public.turn_deadline;
        if (prevTurn !== payload.state.turn || prevDeadline !== dl) {
          timeoutSent = false;
          armTimer();
        }
        paintHud();
        const joined = (payload.state.log || []).join(" ");
        if (payload.state.kind === "pisti" && /pişti|pisti|vale/i.test(joined) && joined !== lastPistiLog) {
          lastPistiLog = joined;
          const cap = (payload.state.public || {}).last_capture;
          showFlash(cap === "jack_pisti" || /vale/i.test(joined) ? "VALE PİŞTİ! +20" : "PİŞTİ! +10");
        }
        if (isOkeyKind(payload.state) && payload.state.phase === "ended") {
          showFlash((payload.state.log || []).slice(-1)[0] || "El bitti");
        }
        if (payload.state) paintReveal(payload.state);
        // Yeni çekilen taş için ses
        if (isOkeyKind(payload.state) && payload.state.phase === "play") {
          const sig = (payload.state.hand || []).map((t) => t.id).join(",");
          if (lastHandSig && sig.length > lastHandSig.length) playTileClick();
          lastHandSig = sig;
        }
      }
    }
    if (payload.games) {
      states = Object.assign(states, payload.games);
      if (activeTable && states[activeTable]) {
        syncDeadlineFromState(states[activeTable]);
        paintHud();
      }
    }
    if (payload.error) showFlash(payload.error);
  };
})();
