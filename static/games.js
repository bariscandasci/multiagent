(function () {
  // Klasik Okey: 2D DOM masa. Diğer oyunlar ince HUD + 3D (office.js).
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
    '    <label class="game-setup-bots"><input id="game-setup-fill-bots" type="checkbox" checked> Boş koltukları bot ile doldur</label>',
    '    <button id="game-setup-go" class="game-setup-go" type="button">Masayı kur</button>',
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
    '      <div id="okey-open-zone" class="okey-open-zone" title="Per açma alanı"><em>Açılış</em><strong id="okey-open-score">0 / 101</strong></div>',
    '      <button type="button" id="okey-finish-zone" class="okey-finish-zone" title="Bitirme">Bitir</button>',
    "    </div>",
    '    <div id="okey-opens" class="okey-opens" aria-label="Açılan perler"></div>',
    '    <div class="okey-self">',
    '      <div class="okey-self-meta"><span id="okey-turn-hint"></span><span id="okey-meld-meter" class="okey-meld-meter" hidden></span></div>',
    '      <div class="okey-rack-wrap">',
    '        <button type="button" id="okey-btn-series" class="okey-sort-btn" title="Seri Diz">',
    '          <span class="okey-sort-ico okey-sort-ico-series" aria-hidden="true"><i>1</i><i>2</i><i>3</i></span>',
    '          <em>SORT</em>',
    "        </button>",
    '        <div id="okey-rack" class="okey-rack" aria-label="Istaka"></div>',
    '        <button type="button" id="okey-btn-pairs" class="okey-sort-btn" title="Çift Diz">',
    '          <span class="okey-sort-ico okey-sort-ico-pairs" aria-hidden="true"><i>5</i><i>5</i><i>5</i></span>',
    '          <em>SORT</em>',
    "        </button>",
    "      </div>",
    '      <div class="okey-toolbar">',
    '        <button type="button" id="okey-btn-discard">Taş At</button>',
    '        <button type="button" id="okey-btn-open" hidden>El Aç</button>',
    '        <button type="button" id="okey-btn-bots" hidden>Bot Ekle</button>',
    '        <button type="button" id="okey-btn-indicator">Gösterge Göster</button>',
    '        <button type="button" id="okey-btn-finish">Bitir</button>',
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
    '    <button id="game-hud-auto" type="button">Perleri Diz</button>',
    '    <button id="game-hud-open" type="button">El Aç</button>',
    '    <button id="game-hud-finish" type="button">Bitir</button>',
    '    <button id="game-hud-roll" type="button">Zar At</button>',
    '    <button id="game-hud-leave" type="button">Masadan Kalk</button>',
    "  </div>",
    "</div>",
    '<div id="game-flash" class="game-flash" hidden></div>',
    '<div id="okey-drag-ghost" class="okey-drag-ghost hidden" hidden></div>',
  ].join("");
  const officeHost = document.getElementById("office-floor") || document.getElementById("view-office");
  (officeHost || document.body).appendChild(root);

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
  const hud = document.getElementById("game-hud");
  const hudTitle = document.getElementById("game-hud-title");
  const hudMeta = document.getElementById("game-hud-meta");
  const hudOkey = document.getElementById("game-hud-okey");
  const hudSeries = document.getElementById("game-hud-series");
  const hudPairs = document.getElementById("game-hud-pairs");
  const hudAuto = document.getElementById("game-hud-auto");
  const hudOpen = document.getElementById("game-hud-open");
  const hudFinish = document.getElementById("game-hud-finish");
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
  let setupKind = "okey";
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
    // HUD modu: ofis/masa görünür kalır; yalnızca alt ıstaka DOM'da
    document.body.classList.toggle("is-okey-board-open", Boolean(on));
    document.body.classList.toggle("is-okey-hud", Boolean(on));
    const root = document.getElementById("game-root");
    if (root) root.classList.toggle("is-okey-open", Boolean(on));
    if (okeyBoard) okeyBoard.classList.toggle("is-hud", Boolean(on));
    // Overlay leave butonu gizle — HUD toolbar'daki "Masadan Kalk" yeterli
    if (typeof window.bcdSetLeaveTableVisible === "function") {
      window.bcdSetLeaveTableVisible(false);
    }
  }

  const COLOR_CLASS = { K: "is-red", M: "is-blue", S: "is-black", L: "is-orange", J: "is-joker" };
  const COLOR_DOT = { K: "#dc2626", M: "#2563eb", S: "#1e293b", L: "#d97706", J: "#d97706" };

  const GAME_OPTS = [
    { id: "okey", label: "Okey", players: 4, icon: "🀄" },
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

  function paintSetup() {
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

  function openSetup(slotId, label) {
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

  function normalizeLocal(tile, okey) {
    const out = Object.assign({}, tile);
    if (out.joker) {
      out.c = okey.c;
      out.v = okey.v;
      out.wild = true;
      return out;
    }
    if (out.c === okey.c && out.v === okey.v) {
      out.wild = true;
      return out;
    }
    out.wild = false;
    return out;
  }

  function isLocalRun(group) {
    if (group.length < 3) return false;
    const colors = new Set(group.filter((t) => !t.wild).map((t) => t.c));
    if (colors.size > 1) return false;
    const wilds = group.filter((t) => t.wild);
    const fixed = group.filter((t) => !t.wild).map((t) => Number(t.v)).sort((a, b) => a - b);
    if (!fixed.length) return wilds.length >= 3;
    if (fixed.every((v) => v === 12 || v === 13 || v === 1) && fixed.includes(1) && fixed.includes(13)) {
      return group.length >= 3 && group.length <= 3 + wilds.length;
    }
    if (fixed[fixed.length - 1] - fixed[0] + 1 > group.length) return false;
    if (fixed.length !== new Set(fixed).size) return false;
    let gaps = 0;
    for (let i = 1; i < fixed.length; i += 1) gaps += fixed[i] - fixed[i - 1] - 1;
    return gaps <= wilds.length;
  }

  function isLocalSet(group) {
    if (group.length !== 3 && group.length !== 4) return false;
    const values = new Set(group.filter((t) => !t.wild).map((t) => Number(t.v)));
    if (values.size > 1) return false;
    const colors = group.filter((t) => !t.wild).map((t) => t.c);
    return colors.length === new Set(colors).size;
  }

  function isLocalMeld(group) {
    return isLocalSet(group) || isLocalRun(group);
  }

  function isLocalPair(group) {
    if (group.length !== 2) return false;
    const a = group[0];
    const b = group[1];
    if (a.wild || b.wild) return true;
    return a.c === b.c && Number(a.v) === Number(b.v);
  }

  function localMeldScore(group, okey) {
    if (isLocalSet(group)) {
      const face = Number((group.find((t) => !t.wild) || okey).v) || 0;
      let total = 0;
      group.forEach((t) => {
        if (t.wild && !t.joker && t.c === okey.c && Number(t.v) === Number(okey.v)) return;
        total += t.wild ? face : Number(t.v) || 0;
      });
      return total;
    }
    if (isLocalRun(group)) {
      const fixed = group.filter((t) => !t.wild).map((t) => Number(t.v)).sort((a, b) => a - b);
      const wildN = group.filter((t) => t.wild).length;
      let missing = [];
      if (fixed.length && fixed.every((v) => v === 12 || v === 13 || v === 1) && fixed.includes(1) && fixed.includes(13)) {
        missing = [12, 13, 1].filter((v) => !fixed.includes(v));
      } else if (fixed.length) {
        for (let i = 1; i < fixed.length; i += 1) {
          for (let v = fixed[i - 1] + 1; v < fixed[i]; v += 1) missing.push(v);
        }
        let extra = wildN - missing.length;
        let left = fixed[0] - 1;
        let right = fixed[fixed.length - 1] + 1;
        while (extra > 0) {
          if (left >= 1) { missing.unshift(left); left -= 1; extra -= 1; }
          else if (right <= 13) { missing.push(right); right += 1; extra -= 1; }
          else break;
        }
      }
      let wi = 0;
      let total = 0;
      group.forEach((t) => {
        if (t.wild && !t.joker && t.c === okey.c && Number(t.v) === Number(okey.v)) { wi += 1; return; }
        if (t.wild) { total += missing[wi] || Number(okey.v) || 0; wi += 1; }
        else total += Number(t.v) || 0;
      });
      return total;
    }
    return 0;
  }

  function scoreRackLocal(slots, okey) {
    const melds = [];
    let pairs = 0;
    for (let row = 0; row < 2; row += 1) {
      const start = row * RACK_COLS;
      let cur = [];
      let endSlot = start;
      for (let col = 0; col < RACK_COLS; col += 1) {
        const slot = start + col;
        const tile = slots[slot];
        if (tile) {
          cur.push(tile);
          endSlot = slot;
        } else if (cur.length) {
          const norm = cur.map((t) => normalizeLocal(t, okey));
          if (norm.length >= 3 && isLocalMeld(norm)) {
            melds.push({ score: localMeldScore(norm, okey), end_slot: endSlot, tiles: cur.slice() });
          } else if (isLocalPair(norm)) {
            pairs += 1;
          }
          cur = [];
        }
      }
      if (cur.length) {
        const norm = cur.map((t) => normalizeLocal(t, okey));
        if (norm.length >= 3 && isLocalMeld(norm)) {
          melds.push({ score: localMeldScore(norm, okey), end_slot: endSlot, tiles: cur.slice() });
        } else if (isLocalPair(norm)) {
          pairs += 1;
        }
      }
    }
    const score = melds.reduce((s, m) => s + m.score, 0);
    const ready = score >= 101 || pairs >= 5;
    return {
      score,
      pairs,
      ready,
      melds,
      goal: 101,
      mode: pairs >= 5 && score < 101 ? "pairs" : "points",
    };
  }

  function firstEmptySlot() {
    for (let i = 0; i < RACK_SIZE; i += 1) if (!rackSlots[i]) return i;
    return -1;
  }

  function isOkeyKind(state) {
    return state && (state.kind === "okey" || state.kind === "okey101");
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
    document.getElementById("okey-open-zone")?.classList.remove("is-drop-target");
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
    if (target === "open") document.getElementById("okey-open-zone")?.classList.add("is-drop-target");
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

  function paintMeldBadges(state) {
    const meter = document.getElementById("okey-meld-meter");
    const openScore = document.getElementById("okey-open-score");
    const btnOpen = document.getElementById("okey-btn-open");
    const hudOpen = document.getElementById("game-hud-open");
    if (!meter) return;
    if (state.kind !== "okey101") {
      meter.hidden = true;
      if (openScore) openScore.textContent = "0 / 101";
      if (btnOpen) btnOpen.disabled = true;
      return;
    }
    const okey = (state.public && state.public.okey) || activeOkey();
    // Canlı hesap: oyuncunun koyduğu slot düzeni (sunucu greedy'sini yok say)
    const preview = scoreRackLocal(rackSlots, okey);
    meter.hidden = false;
    meter.classList.toggle("is-ready", Boolean(preview.ready));
    let label;
    if (preview.mode === "pairs" || (preview.pairs >= 5 && preview.score < 101)) {
      label = preview.pairs + " / 5 Çift";
    } else {
      label = preview.score + " / " + (preview.goal || 101);
    }
    meter.textContent = label;
    if (openScore) openScore.textContent = label;
    const canOpen = Boolean(preview.ready) && !(state.secret_opened || (state.public && state.public.opens || []).some((r) => r.player === ((state.players || [])[state.you] || {}).id));
    const already = ((state.public && state.public.opens) || []).some((row) => {
      const me = (state.players || [])[state.you];
      return me && row.player === me.id;
    });
    if (btnOpen) {
      btnOpen.hidden = false;
      btnOpen.disabled = !preview.ready || already;
    }
    if (hudOpen) hudOpen.disabled = !preview.ready || already;
    // Yalnızca geçerli perlerin son yuvasına rozet
    (preview.melds || []).forEach((meld) => {
      const end = typeof meld.end_slot === "number" ? meld.end_slot : -1;
      const ids = new Set((meld.tiles || []).map((t) => t.id));
      rackSlots.forEach((tile, i) => {
        if (tile && ids.has(tile.id)) {
          const well = okeyRack.querySelector('.okey-well[data-slot="' + i + '"]');
          if (well) well.classList.add("is-meld");
        }
      });
      const well = end >= 0 ? okeyRack.querySelector('.okey-well[data-slot="' + end + '"]') : null;
      if (well && !well.querySelector(".okey-meld-badge")) {
        const badge = document.createElement("span");
        badge.className = "okey-meld-badge";
        badge.textContent = String(meld.score || 0);
        well.appendChild(badge);
      }
    });
  }

  function paintOpens(state) {
    const box = document.getElementById("okey-opens");
    if (!box) return;
    box.replaceChildren();
    const opens = (state.public && state.public.opens) || [];
    if (state.kind !== "okey101" || !opens.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    opens.forEach((row) => {
      (row.melds || []).forEach((meld, meldIndex) => {
        const card = document.createElement("div");
        card.className = "okey-open-meld";
        card.dataset.owner = row.player || "";
        card.dataset.meldIndex = String(meldIndex);
        const label = document.createElement("span");
        label.textContent = row.name || "Oyuncu";
        card.append(label);
        (meld || []).forEach((tile) => {
          const wrap = document.createElement("div");
          wrap.className = "okey-open-tile";
          wrap.innerHTML = tileHtml(tile);
          card.append(wrap);
        });
        box.append(card);
      });
    });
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
    // Ayrı tam ekran masa YOK — 3D masada otur, ıstaka alt HUD
    const slotKey = activeSlot || offered || "masa1";
    // Kamera/POV v21: her el başında bir kez oturt (yenileme için deal_seq)
    const deal = Number((state.public && state.public.deal_seq) || state.deal_seq || 0);
    const seatKey = slotKey + ":" + String(state.you != null ? state.you : 0) + ":d" + deal + ":v21";
    if (typeof window.bcdSitAtGameTable === "function" && seatedForTable !== seatKey) {
      window.bcdSitAtGameTable(slotKey, state.you != null ? state.you : 0);
      seatedForTable = seatKey;
    }
    if (typeof window.bcdLockTableControls === "function") window.bcdLockTableControls(true);

    syncRackFromHand(state, false);
    if (typeof window.bcdSyncGamePlay === "function") {
      const pub = state.public || {};
      const playSig = [
        state.turn, pub.turn_phase, pub.stock_left,
        (state.hand || []).map((t) => t.id).join(","),
        rackSlots.map((t) => (t && t.id) || "").join(","),
        JSON.stringify(pub.discards || {}),
        ((pub.opens || []).length),
      ].join("|");
      if (playSig !== lastPlaySyncSig) {
        lastPlaySyncSig = playSig;
        window.bcdSyncGamePlay(Object.assign({}, state, { rack: rackSlots.slice() }), slotKey);
      }
    }
    const ring = seatRing(state);
    const pub = state.public || {};
    const myTurn = state.turn === state.you;
    const canTakeLeft = myTurn && pub.turn_phase === "draw";
    const canDiscard = myTurn && pub.turn_phase === "discard";
    const is101 = state.kind === "okey101";

    paintSeatChip(okeyBoard.querySelector('[data-rel="top"]'), state, ring.top);
    paintSeatChip(okeyBoard.querySelector('[data-rel="left"]'), state, ring.left);
    paintSeatChip(okeyBoard.querySelector('[data-rel="right"]'), state, ring.right);
    paintSeatChip(okeyBoard.querySelector('[data-rel="you"]'), state, state.you);
    paintDiscardPile(okeyDiscNW, state, ring.top, {});
    paintDiscardPile(okeyDiscNE, state, ring.right, {});
    paintDiscardPile(okeyDiscSW, state, ring.left, { takeable: canTakeLeft });
    paintDiscardPile(okeyDiscSE, state, state.you, {});

    okeyStock.querySelector("strong").textContent = String(pub.stock_left || 0);
    okeyIndicator.innerHTML = pub.indicator ? tileHtml(pub.indicator) : "";
    const me = (state.players || [])[state.you];
    okeySelfName.textContent = me ? me.name : "Sen";
    if (okeySelfAvatar) okeySelfAvatar.textContent = me ? (me.name || "?").slice(0, 1).toUpperCase() : "S";
    okeySelfScore.textContent = me && state.scores ? (state.scores[me.id] + " puan") : "";
    updateTurnHint(state);
    okeyBoard.classList.toggle("is-my-turn", myTurn);
    okeyBoard.dataset.phase = pub.turn_phase || "";
    okeyBoard.querySelector(".okey-corner-sw").classList.toggle("is-hot", canTakeLeft);
    okeyBoard.querySelector(".okey-corner-se").classList.toggle("is-hot", canDiscard);
    okeyDiscSW.disabled = !canTakeLeft;
    okeyStock.classList.toggle("is-hot", myTurn && pub.turn_phase === "draw");
    okeyStock.disabled = !(myTurn && pub.turn_phase === "draw");

    const btnOpen = document.getElementById("okey-btn-open");
    const btnBots = document.getElementById("okey-btn-bots");
    const btnInd = document.getElementById("okey-btn-indicator");
    if (btnOpen) btnOpen.hidden = !is101;
    if (btnBots) {
      const empty = (state.players || []).filter((p) => !p).length;
      btnBots.hidden = empty === 0 || state.phase === "play";
    }
    if (btnInd) btnInd.hidden = is101;

    okeyRack.replaceChildren();
    for (let i = 0; i < RACK_SIZE; i += 1) {
      const well = document.createElement("div");
      well.className = "okey-well";
      well.dataset.slot = String(i);
      const tile = rackSlots[i];
      if (tile) {
        well.innerHTML = tileHtml(tile);
        const node = well.firstElementChild;
        if (node) {
          node.dataset.slot = String(i);
          node.draggable = false;
          if (selectedTileId && tile.id === selectedTileId) node.classList.add("is-selected");
          node.addEventListener("dragstart", (ev) => ev.preventDefault());
          node.addEventListener("pointerdown", onTilePointerDown);
          node.addEventListener("dblclick", (ev) => {
            ev.preventDefault();
            selectedTileId = tile.id;
            discardTile(tile.id);
          });
        }
      }
      okeyRack.append(well);
    }
    const btnDiscard = document.getElementById("okey-btn-discard");
    if (btnDiscard) {
      const canDiscardNow = myTurn && pub.turn_phase === "discard";
      btnDiscard.disabled = !canDiscardNow || !selectedTileId;
      btnDiscard.classList.toggle("is-hot", canDiscardNow);
    }
    paintMeldBadges(state);
    paintOpens(state);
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
    const openMeld = el.closest(".okey-open-meld");
    if (openMeld && openMeld.dataset.owner != null) {
      return {
        kind: "attach",
        player: openMeld.dataset.owner,
        index: Number(openMeld.dataset.meldIndex || 0),
      };
    }
    if (el.closest("#okey-open-zone") || el.closest("#okey-opens")) return "open";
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
    if (target && target.kind === "attach") {
      send({
        type: "game",
        action: "move",
        table_id: activeTable,
        step: "add_to_open",
        tile_id: tileId,
        meld: { player: target.player, index: target.index },
      });
      playTileClick();
      return;
    }
    if (target === "open") {
      const preview = scoreRackLocal(rackSlots, activeOkey());
      if (!preview.ready) {
        showFlash("En az 101 puan veya 5 çift gerekli.");
        if (paintPending) paintOkeyBoard();
        return;
      }
      send({ type: "game", action: "move", table_id: activeTable, step: "open" });
      playTileClick();
      if (paintPending) paintOkeyBoard();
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
    const next = placeGroupsOnRack(groups);
    animatingArrange = true;
    okeyRack.classList.add("is-arranging");
    // Önce mevcut taşlara kaydırma sınıfı
    okeyRack.querySelectorAll(".okey-tile").forEach((node) => node.classList.add("is-sliding"));
    setTimeout(() => {
      rackSlots = next;
      animatingArrange = false;
      okeyRack.classList.remove("is-arranging");
      paintOkeyBoard();
      persistRack();
      send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange", mode: mode === "pairs" ? "pairs" : "series" });
      playTileClick();
    }, 180);
  }

  function isWild(tile, okey) {
    return Boolean(tile.joker || (tile.c === okey.c && tile.v === okey.v));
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

  function paintHud() {
    const state = states[activeTable];
    if (!state) {
      showHud(false);
      okeyBoard.hidden = true;
      okeyBoard.classList.add("hidden");
      return;
    }
    if (isOkeyKind(state) && (state.phase === "play" || state.phase === "ended")) {
      if (state.phase === "ended") showFlash((state.log || []).slice(-1)[0] || "El bitti");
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
    hudAuto.hidden = state.kind !== "okey101";
    hudOpen.hidden = state.kind !== "okey101";
    hudFinish.hidden = state.kind !== "okey101";
    hudRoll.hidden = state.kind !== "tavla";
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
      if (!cur || cur.phase !== "play") return;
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

  function beginPlay(tableId) {
    activeTable = tableId;
    rackDealSeq = -1;
    rackSlots = Array(RACK_SIZE).fill(null);
    hideJoinBar();
    const secs = Number(window.__bcdGameTimer) || setupTimer || 30;
    send({ type: "game", action: "join", table_id: tableId, turn_seconds: secs });
    send({ type: "game", action: "state", table_id: tableId });
    armTimer();
  }

  function confirmSetup() {
    const opt = GAME_OPTS.find((item) => item.id === setupKind) || GAME_OPTS[0];
    const tableId = opt.id;
    activeTable = tableId;
    rackDealSeq = -1;
    hideJoinBar();
    closeSetup();
    window.__bcdGameTimer = setupTimer;
    if (typeof window.bcdSitAtGameTable === "function") {
      window.bcdSitAtGameTable(activeSlot || offered || "masa1", 0);
    }
    if (typeof window.bcdSetGameTableLabel === "function") {
      window.bcdSetGameTableLabel(activeSlot || offered || "masa1", (offeredLabel || "Masa") + " · " + opt.label);
    }
    beginPlay(tableId);
    if (setupFillBots.checked) {
      const need = Math.max(0, opt.players - 1);
      for (let i = 0; i < need; i += 1) send({ type: "game", action: "add_bot", table_id: tableId });
    }
    setTimeout(() => send({
      type: "game",
      action: "start",
      table_id: tableId,
      turn_seconds: setupTimer,
    }), 200);
  }

  function leavePlay() {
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

  joinOpen.addEventListener("click", () => { if (offered) openSetup(offered, offeredLabel); });
  document.getElementById("game-setup-close").addEventListener("click", closeSetup);
  setup.addEventListener("click", (event) => { if (event.target === setup) closeSetup(); });
  setupGo.addEventListener("click", confirmSetup);
  hudSeries.addEventListener("click", () => localArrange("series"));
  hudPairs.addEventListener("click", () => localArrange("pairs"));
  hudAuto.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange", mode: "series" }));
  hudOpen.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "open" }));
  hudFinish.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "finish" }));
  hudRoll.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "roll" }));
  document.getElementById("game-hud-leave").addEventListener("click", leavePlay);

  document.getElementById("okey-btn-series").addEventListener("click", () => localArrange("series"));
  document.getElementById("okey-btn-pairs").addEventListener("click", () => localArrange("pairs"));
  document.getElementById("okey-btn-discard")?.addEventListener("click", () => discardTile(selectedTileId));
  document.getElementById("okey-btn-finish").addEventListener("click", () => requestFinish());
  document.getElementById("okey-btn-leave").addEventListener("click", leavePlay);
  document.getElementById("okey-btn-open")?.addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "open" });
    playTileClick();
  });
  document.getElementById("okey-btn-bots")?.addEventListener("click", () => {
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
  document.getElementById("okey-open-zone")?.addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "open" });
  });

  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  window.bcdGameOffer = showJoin;
  window.bcdGameOpen = (tableId) => beginPlay(tableId);
  window.bcdOpenTableSetup = openSetup;
  window.bcdOnLeaveGameTable = () => {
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
  window.bcdOnGameEvent = (payload) => {
    if (!payload) return;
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
