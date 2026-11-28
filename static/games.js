(function () {
  // Masa kurulumu + ince HUD. Oynanış Three.js masasında (office.js).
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
      return;
    }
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
    if (state.kind === "okey" && pub.okey) {
      const ind = pub.indicator ? (pub.indicator.c + pub.indicator.v) : "—";
      hudOkey.textContent = "Gösterge " + ind + " · Okey " + pub.okey.c + pub.okey.v;
    } else if (pub.okey) {
      hudOkey.textContent = "Gösterge " + (pub.indicator ? (pub.indicator.c + pub.indicator.v) : "—")
        + " · Okey " + pub.okey.c + pub.okey.v
        + " · Deste " + (pub.stock_left || 0);
    } else if (state.kind === "tavla") {
      hudOkey.textContent = "Zar: " + ((pub.dice || []).join("-") || "—") + " · Kalan: " + ((pub.moves_left || []).join(",") || "—");
    } else if (state.kind === "pisti") {
      hudOkey.textContent = "Orta " + ((pub.floor || []).length) + " · Deste " + (pub.stock_left || 0);
    } else {
      hudOkey.textContent = "";
    }
    const classic = state.kind === "okey";
    const okeyish = classic || state.kind === "okey101";
    hudSeries.hidden = !classic;
    hudPairs.hidden = !classic;
    hudAuto.hidden = state.kind !== "okey101";
    hudOpen.hidden = state.kind !== "okey101";
    hudFinish.hidden = !okeyish;
    hudFinish.textContent = classic ? "Bitir" : "El Aç / Bitir";
    hudRoll.hidden = state.kind !== "tavla";
    if (typeof window.bcdSyncGamePlay === "function") {
      window.bcdSyncGamePlay(state, activeSlot || offered || "masa1");
    }
  }

  function armTimer() {
    clearInterval(timerTick);
    turnDeadline = Date.now() + (Number(window.__bcdGameTimer) || setupTimer || 30) * 1000;
    timerTick = setInterval(() => {
      if (!states[activeTable] || states[activeTable].phase !== "play") return;
      paintHud();
    }, 400);
  }

  function beginPlay(tableId) {
    activeTable = tableId;
    hideJoinBar();
    send({ type: "game", action: "join", table_id: tableId });
    send({ type: "game", action: "state", table_id: tableId });
    armTimer();
  }

  function confirmSetup() {
    const opt = GAME_OPTS.find((item) => item.id === setupKind) || GAME_OPTS[0];
    const tableId = opt.id;
    activeTable = tableId;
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
    setTimeout(() => send({ type: "game", action: "start", table_id: tableId }), 200);
  }

  function leavePlay() {
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    showHud(false);
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();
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
  hudSeries.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange", mode: "series" }));
  hudPairs.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange", mode: "pairs" }));
  hudAuto.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange", mode: "series" }));
  hudOpen.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "open" }));
  hudFinish.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "finish" }));
  hudRoll.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "roll" }));
  document.getElementById("game-hud-leave").addEventListener("click", leavePlay);

  window.bcdGameOffer = showJoin;
  window.bcdGameOpen = (tableId) => beginPlay(tableId);
  window.bcdOpenTableSetup = openSetup;
  window.bcdOnLeaveGameTable = () => {
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    showHud(false);
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();
    activeTable = "";
  };
  window.bcdOnGameEvent = (payload) => {
    if (!payload) return;
    if (payload.state && payload.table_id) {
      const prevTurn = states[payload.table_id] && states[payload.table_id].turn;
      states[payload.table_id] = payload.state;
      if (payload.table_id === activeTable) {
        if (prevTurn !== payload.state.turn) armTimer();
        paintHud();
        const joined = (payload.state.log || []).join(" ");
        if (payload.state.kind === "pisti" && /pişti|pisti|vale/i.test(joined) && joined !== lastPistiLog) {
          lastPistiLog = joined;
          const cap = (payload.state.public || {}).last_capture;
          showFlash(cap === "jack_pisti" || /vale/i.test(joined) ? "VALE PİŞTİ! +20" : "PİŞTİ! +10");
        }
      }
    }
    if (payload.games) {
      states = Object.assign(states, payload.games);
      if (activeTable && states[activeTable]) paintHud();
    }
    if (payload.error) showFlash(payload.error);
  };
})();
