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
    '    <div class="okey-seat okey-seat-top" data-rel="0">',
    '      <div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div>',
    '      <div class="okey-discard-slot"></div>',
    "    </div>",
    '    <div class="okey-seat okey-seat-left" data-rel="1">',
    '      <div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div>',
    '      <div class="okey-discard-slot okey-left-take" title="Yandan al"></div>',
    "    </div>",
    '    <div class="okey-seat okey-seat-right" data-rel="2">',
    '      <div class="okey-avatar"></div><div class="okey-seat-meta"><strong></strong><span></span></div>',
    '      <div class="okey-discard-slot"></div>',
    "    </div>",
    '    <div class="okey-center">',
    '      <button type="button" id="okey-stock" class="okey-stock" title="Ortadan çek"><em>Deste</em><strong>0</strong></button>',
    '      <div id="okey-indicator" class="okey-indicator" title="Gösterge"></div>',
    '      <div id="okey-finish-zone" class="okey-finish-zone" title="Bitirme alanı">Bitir</div>',
    "    </div>",
    '    <div class="okey-self">',
    '      <div class="okey-self-meta"><strong id="okey-self-name">Sen</strong><span id="okey-self-score"></span><span id="okey-turn-hint"></span></div>',
    '      <div id="okey-discard-zone" class="okey-discard-zone" title="Atış kutusu">At</div>',
    '      <div id="okey-rack" class="okey-rack" aria-label="Istaka"></div>',
    '      <div class="okey-toolbar">',
    '        <button type="button" id="okey-btn-series">Seri Diz</button>',
    '        <button type="button" id="okey-btn-pairs">Çift Diz</button>',
    '        <button type="button" id="okey-btn-indicator">Gösterge Göster</button>',
    '        <button type="button" id="okey-btn-finish">Bitir</button>',
    '        <button type="button" id="okey-btn-leave">Masadan Kalk</button>',
    "      </div>",
    "    </div>",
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
  const okeyDiscardZone = document.getElementById("okey-discard-zone");
  const okeyGhost = document.getElementById("okey-drag-ghost");
  const okeyTurnHint = document.getElementById("okey-turn-hint");
  const okeySelfName = document.getElementById("okey-self-name");
  const okeySelfScore = document.getElementById("okey-self-score");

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

  /** @type {(object|null)[]} istemci yuva hafızası — sunucu dizilimi bozmaz */
  let rackSlots = Array(28).fill(null);
  let rackDealKey = "";
  let drag = null;
  let indicatorShown = false;

  const COLOR_CLASS = { K: "is-red", M: "is-blue", S: "is-black", L: "is-orange", J: "is-joker" };
  const COLOR_MARK = { K: "●", M: "●", S: "●", L: "●", J: "✦" };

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

  function tileHtml(tile) {
    if (!tile) return "";
    const cls = COLOR_CLASS[tile.joker ? "J" : tile.c] || "is-black";
    const star = tile.is_okey || tile.joker ? '<i class="okey-star">★</i>' : "";
    const val = tile.joker ? "★" : String(tile.v);
    const mark = tile.joker ? "✦" : (COLOR_MARK[tile.c] || "●");
    return '<div class="okey-tile ' + cls + '" data-id="' + tile.id + '">'
      + star + '<b>' + val + "</b><em>" + mark + "</em></div>";
  }

  function firstEmptySlot() {
    for (let i = 0; i < 28; i += 1) if (!rackSlots[i]) return i;
    return -1;
  }

  function syncRackFromHand(state, forceDeal) {
    const hand = state.hand || [];
    const handIds = new Set(hand.map((t) => t.id));
    const dealKey = (state.updated_at || "") + ":" + hand.map((t) => t.id).sort().join(",") + ":" + (hand.length <= 15 ? "d" : "x");
    if (forceDeal || !rackDealKey || state.phase !== "play") {
      rackSlots = Array(28).fill(null);
      hand.forEach((tile, i) => { if (i < 28) rackSlots[i] = tile; });
      rackDealKey = dealKey;
      indicatorShown = false;
      return;
    }
    // Atılanları çıkar — yerleri koru
    for (let i = 0; i < 28; i += 1) {
      if (rackSlots[i] && !handIds.has(rackSlots[i].id)) rackSlots[i] = null;
    }
    const onRack = new Set(rackSlots.filter(Boolean).map((t) => t.id));
    // Yeni çekilenleri ilk boş yuvaya
    hand.forEach((tile) => {
      if (!onRack.has(tile.id)) {
        const idx = firstEmptySlot();
        if (idx >= 0) {
          rackSlots[idx] = tile;
          onRack.add(tile.id);
        }
      } else {
        // Güncel tile referansı (is_okey vs)
        for (let i = 0; i < 28; i += 1) {
          if (rackSlots[i] && rackSlots[i].id === tile.id) rackSlots[i] = tile;
        }
      }
    });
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

  function paintSeatEl(el, state, seatIndex) {
    if (!el) return;
    const player = seatIndex != null ? (state.players || [])[seatIndex] : null;
    const avatar = el.querySelector(".okey-avatar");
    const strong = el.querySelector(".okey-seat-meta strong");
    const span = el.querySelector(".okey-seat-meta span");
    const disc = el.querySelector(".okey-discard-slot");
    el.classList.toggle("is-turn", state.phase === "play" && state.turn === seatIndex);
    el.classList.toggle("is-empty", !player);
    if (!player) {
      if (avatar) avatar.textContent = "?";
      if (strong) strong.textContent = "Boş";
      if (span) span.textContent = "";
      if (disc) disc.innerHTML = "";
      return;
    }
    if (avatar) avatar.textContent = (player.name || "?").slice(0, 1).toUpperCase();
    if (strong) strong.textContent = player.name || "Oyuncu";
    const count = (state.public && state.public.hand_counts && state.public.hand_counts[player.id]) || 0;
    const score = (state.scores && state.scores[player.id]) != null ? state.scores[player.id] : "—";
    if (span) span.textContent = count + " taş · " + score + " puan";
    const pile = (state.public && state.public.discards && state.public.discards[String(seatIndex)]) || [];
    const top = pile[pile.length - 1];
    if (disc) disc.innerHTML = top ? tileHtml(top) : "";
  }

  function paintOkeyBoard() {
    const state = states[activeTable];
    if (!state || state.kind !== "okey" || state.phase !== "play") {
      okeyBoard.hidden = true;
      okeyBoard.classList.add("hidden");
      return;
    }
    okeyBoard.hidden = false;
    okeyBoard.classList.remove("hidden");
    showHud(false);
    hideJoinBar();
    if (typeof window.bcdSetLeaveTableVisible === "function") window.bcdSetLeaveTableVisible(true);
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();

    syncRackFromHand(state, false);
    const ring = seatRing(state);
    paintSeatEl(okeyBoard.querySelector(".okey-seat-top"), state, ring.top);
    paintSeatEl(okeyBoard.querySelector(".okey-seat-left"), state, ring.left);
    paintSeatEl(okeyBoard.querySelector(".okey-seat-right"), state, ring.right);

    const pub = state.public || {};
    const stockBtn = okeyStock;
    stockBtn.querySelector("strong").textContent = String(pub.stock_left || 0);
    okeyIndicator.innerHTML = pub.indicator ? tileHtml(pub.indicator) : "";
    const me = (state.players || [])[state.you];
    okeySelfName.textContent = me ? me.name : "Sen";
    okeySelfScore.textContent = me && state.scores ? (state.scores[me.id] + " puan") : "";
    const myTurn = state.turn === state.you;
    const phase = pub.turn_phase === "draw" ? "Taş çek" : (pub.turn_phase === "discard" ? "Taş at" : "");
    let timerText = "";
    if (turnDeadline) {
      const left = Math.max(0, Math.ceil((turnDeadline - Date.now()) / 1000));
      timerText = " · " + left + " sn";
    }
    okeyTurnHint.textContent = myTurn ? (phase + timerText) : ("Sıra: " + ((state.players || [])[state.turn] || {}).name + timerText);
    okeyBoard.classList.toggle("is-my-turn", myTurn);
    okeyBoard.dataset.phase = pub.turn_phase || "";

    okeyRack.replaceChildren();
    for (let i = 0; i < 28; i += 1) {
      const well = document.createElement("div");
      well.className = "okey-well";
      well.dataset.slot = String(i);
      const tile = rackSlots[i];
      if (tile) {
        well.innerHTML = tileHtml(tile);
        const node = well.firstElementChild;
        if (node) {
          node.dataset.slot = String(i);
          node.addEventListener("pointerdown", onTilePointerDown);
          node.addEventListener("dblclick", () => discardTile(tile.id));
        }
      }
      okeyRack.append(well);
    }
  }

  function onTilePointerDown(event) {
    if (event.button !== 0) return;
    const tileEl = event.currentTarget;
    const slot = Number(tileEl.dataset.slot);
    const tile = rackSlots[slot];
    if (!tile) return;
    event.preventDefault();
    tileEl.setPointerCapture(event.pointerId);
    drag = {
      tileId: tile.id,
      fromSlot: slot,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      tile: tile,
    };
    okeyGhost.hidden = false;
    okeyGhost.classList.remove("hidden");
    okeyGhost.innerHTML = tileHtml(tile);
    okeyGhost.style.left = event.clientX + "px";
    okeyGhost.style.top = event.clientY + "px";
    tileEl.classList.add("is-dragging");
  }

  function onPointerMove(event) {
    if (!drag) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    okeyGhost.style.left = event.clientX + "px";
    okeyGhost.style.top = event.clientY + "px";
  }

  function slotFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const well = el.closest(".okey-well");
    if (well && well.dataset.slot != null) return Number(well.dataset.slot);
    if (el.closest("#okey-discard-zone") || el.closest(".okey-discard-zone")) return "discard";
    if (el.closest("#okey-finish-zone")) return "finish";
    if (el.closest(".okey-left-take")) return "left";
    if (el.closest("#okey-stock")) return "stock";
    return null;
  }

  function onPointerUp(event) {
    if (!drag) return;
    const target = slotFromPoint(event.clientX, event.clientY);
    const from = drag.fromSlot;
    const tileId = drag.tileId;
    okeyGhost.hidden = true;
    okeyGhost.classList.add("hidden");
    document.querySelectorAll(".okey-tile.is-dragging").forEach((n) => n.classList.remove("is-dragging"));
    const wasDrag = drag.moved;
    drag = null;
    if (!wasDrag) return;
    if (target === "discard") {
      discardTile(tileId);
      return;
    }
    if (target === "finish") {
      send({ type: "game", action: "move", table_id: activeTable, step: "finish", tile_id: tileId });
      return;
    }
    if (typeof target === "number" && target !== from) {
      const a = rackSlots[from];
      const b = rackSlots[target];
      rackSlots[from] = b;
      rackSlots[target] = a;
      paintOkeyBoard();
    } else {
      paintOkeyBoard();
    }
  }

  function discardTile(tileId) {
    send({ type: "game", action: "move", table_id: activeTable, step: "discard", tile_id: tileId });
  }

  function localArrange(mode) {
    const tiles = rackSlots.filter(Boolean);
    const okey = (states[activeTable] && states[activeTable].public && states[activeTable].public.okey) || { c: "K", v: 1 };
    const groups = mode === "pairs" ? groupPairsLocal(tiles, okey) : groupSeriesLocal(tiles, okey);
    const next = Array(28).fill(null);
    let cursor = 0;
    groups.forEach((group) => {
      if (cursor > 0) cursor += 1;
      group.forEach((tile) => {
        if (cursor < 28) {
          next[cursor] = tile;
          cursor += 1;
        }
      });
    });
    rackSlots = next;
    paintOkeyBoard();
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
    const remaining = tiles.slice();
    const groups = [];
    const used = new Set();
    const byVal = {};
    remaining.forEach((t) => {
      if (isWild(t, okey)) return;
      (byVal[t.v] || (byVal[t.v] = [])).push(t);
    });
    Object.keys(byVal).forEach((v) => {
      const uniq = [];
      const seenC = new Set();
      byVal[v].forEach((t) => {
        if (!seenC.has(t.c) && !used.has(t.id)) {
          seenC.add(t.c);
          uniq.push(t);
        }
      });
      if (uniq.length >= 3) {
        const g = uniq.slice(0, 4);
        g.forEach((t) => used.add(t.id));
        groups.push(g);
      }
    });
    const byColor = {};
    remaining.forEach((t) => {
      if (used.has(t.id) || isWild(t, okey)) return;
      (byColor[t.c] || (byColor[t.c] = [])).push(t);
    });
    Object.keys(byColor).forEach((c) => {
      const sorted = byColor[c].slice().sort((a, b) => a.v - b.v);
      let run = [];
      sorted.forEach((t) => {
        if (!run.length || t.v === run[run.length - 1].v + 1) run.push(t);
        else if (t.v === run[run.length - 1].v) { /* skip dup */ }
        else {
          if (run.length >= 3) {
            run.forEach((x) => used.add(x.id));
            groups.push(run.slice());
          }
          run = [t];
        }
      });
      if (run.length >= 3) {
        run.forEach((x) => used.add(x.id));
        groups.push(run);
      }
    });
    remaining.filter((t) => !used.has(t.id)).sort((a, b) => String(a.c).localeCompare(b.c) || a.v - b.v)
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
    if (state.kind === "okey" && state.phase === "play") {
      paintOkeyBoard();
      return;
    }
    okeyBoard.hidden = true;
    okeyBoard.classList.add("hidden");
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
    rackDealKey = "";
    rackSlots = Array(28).fill(null);
    hideJoinBar();
    send({ type: "game", action: "join", table_id: tableId });
    send({ type: "game", action: "state", table_id: tableId });
    armTimer();
  }

  function confirmSetup() {
    const opt = GAME_OPTS.find((item) => item.id === setupKind) || GAME_OPTS[0];
    const tableId = opt.id;
    activeTable = tableId;
    rackDealKey = "";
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
    okeyBoard.hidden = true;
    okeyBoard.classList.add("hidden");
    rackDealKey = "";
    rackSlots = Array(28).fill(null);
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();
    if (typeof window.bcdLeaveGameTable === "function") window.bcdLeaveGameTable();
    if (activeSlot && typeof window.bcdSetGameTableLabel === "function") {
      window.bcdSetGameTableLabel(activeSlot, (offeredLabel || "Masa") + " (Boş)");
    }
    activeTable = "";
    clearInterval(timerTick);
  }

  function onOkeyStateReset(prev, next) {
    if (!prev || !next) return true;
    if (prev.phase !== "play" && next.phase === "play") return true;
    if (prev.phase === "ended" && next.phase === "play") return true;
    const a = (prev.hand || []).map((t) => t.id).sort().join("|");
    const b = (next.hand || []).map((t) => t.id).sort().join("|");
    // Tamamen yeni el (ortak id yok veya uzunluk sıçraması)
    const setA = new Set((prev.hand || []).map((t) => t.id));
    const overlap = (next.hand || []).filter((t) => setA.has(t.id)).length;
    if ((prev.hand || []).length && (next.hand || []).length && overlap === 0) return true;
    if (a !== b && Math.abs((prev.hand || []).length - (next.hand || []).length) > 2 && overlap < 3) return true;
    return false;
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
  document.getElementById("okey-btn-finish").addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "finish" });
  });
  document.getElementById("okey-btn-leave").addEventListener("click", leavePlay);
  document.getElementById("okey-btn-indicator").addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "show_indicator" });
  });
  okeyStock.addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "draw_stock" });
  });
  okeyBoard.querySelector(".okey-left-take").addEventListener("click", () => {
    send({ type: "game", action: "move", table_id: activeTable, step: "draw_discard" });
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
    rackDealKey = "";
    if (typeof window.bcdClearGamePlay === "function") window.bcdClearGamePlay();
    activeTable = "";
  };
  window.bcdOnGameEvent = (payload) => {
    if (!payload) return;
    if (payload.state && payload.table_id) {
      const prev = states[payload.table_id];
      const prevTurn = prev && prev.turn;
      if (payload.table_id === activeTable && payload.state.kind === "okey") {
        if (onOkeyStateReset(prev, payload.state)) {
          rackDealKey = "";
          syncRackFromHand(payload.state, true);
        }
      }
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
        if (payload.state.kind === "okey" && payload.state.phase === "ended") {
          showFlash((payload.state.log || []).slice(-1)[0] || "El bitti");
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
