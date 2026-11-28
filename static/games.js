(function () {
  // 3D Oyun Odası: gerçekçi Okey / 101 / Pişti / Tavla arayüzü (WS formatı aynı).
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
    '<div id="game-modal" class="game-modal hidden" hidden>',
    '  <div class="game-shell">',
    '    <header class="game-head">',
    '      <strong id="game-title">Masa</strong>',
    '      <div class="game-head-actions">',
    '        <button id="game-add-bot" type="button">Bot Ekle</button>',
    '        <button id="game-start" type="button">Başlat</button>',
    '        <button id="game-leave" type="button">Ayrıl</button>',
    '        <button id="game-close" type="button" aria-label="Kapat">×</button>',
    "      </div>",
    "    </header>",
    '    <p id="game-meta" class="game-meta"></p>',
    '    <div id="game-board" class="game-board"></div>',
    '    <p id="game-log" class="game-log"></p>',
    "  </div>",
    "</div>",
    '<div id="game-flash" class="game-flash" hidden></div>',
  ].join("");
  document.body.appendChild(root);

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
  const modal = document.getElementById("game-modal");
  const board = document.getElementById("game-board");
  const title = document.getElementById("game-title");
  const meta = document.getElementById("game-meta");
  const log = document.getElementById("game-log");
  const flash = document.getElementById("game-flash");
  let activeTable = "";
  let activeSlot = "";
  let states = {};
  let offered = "";
  let offeredLabel = "";
  let lastPistiLog = "";
  let tavlaFrom = null;
  let setupKind = "okey";
  let setupTimer = 30;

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

  const SUIT = { S: "♠", H: "♥", D: "♦", C: "♣" };
  const SUIT_CLASS = { S: "spade", H: "heart", D: "diamond", C: "club" };
  const RANK = { 1: "A", 11: "J", 12: "Q", 13: "K" };
  const COLOR_DOT = { K: "●", M: "●", S: "●", L: "●", J: "★" };
  const DIE_FACE = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

  function send(payload) {
    if (typeof window.bcdSend === "function") window.bcdSend(payload);
    else if (window.bcdOfficeSocket && window.bcdOfficeSocket.readyState === 1) {
      window.bcdOfficeSocket.send(JSON.stringify(payload));
    }
  }

  function showJoin(tableId, label) {
    offered = tableId || "";
    offeredLabel = label || "";
    if (!offered) {
      joinBar.hidden = true;
      joinBar.classList.add("hidden");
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
      btn.addEventListener("click", () => {
        setupKind = item.id;
        paintSetup();
      });
      setupGames.append(btn);
    });
    setupTimers.replaceChildren();
    TIMER_OPTS.forEach((item) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-setup-timer" + (item.id === setupTimer ? " is-on" : "");
      btn.innerHTML = "<strong>" + item.label + "</strong><em>" + item.hint + "</em>";
      btn.addEventListener("click", () => {
        setupTimer = item.id;
        paintSetup();
      });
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

  function openModal(tableId) {
    activeTable = tableId;
    tavlaFrom = null;
    modal.hidden = false;
    modal.classList.remove("hidden");
    send({ type: "game", action: "join", table_id: tableId });
    send({ type: "game", action: "state", table_id: tableId });
  }

  function closeModal() {
    modal.hidden = true;
    modal.classList.add("hidden");
  }

  async function confirmSetup() {
    const opt = GAME_OPTS.find((item) => item.id === setupKind) || GAME_OPTS[0];
    const tableId = opt.id;
    activeTable = tableId;
    closeSetup();
    if (typeof window.bcdSitAtGameTable === "function") {
      window.bcdSitAtGameTable(activeSlot || offered || "masa1", 0);
    }
    if (typeof window.bcdSetGameTableLabel === "function") {
      window.bcdSetGameTableLabel(activeSlot || offered || "masa1", (offeredLabel || "Masa") + " · " + opt.label);
    }
    window.__bcdGameTimer = setupTimer;
    openModal(tableId);
    if (setupFillBots.checked) {
      const need = Math.max(0, opt.players - 1);
      for (let i = 0; i < need; i += 1) {
        send({ type: "game", action: "add_bot", table_id: tableId });
      }
    }
    setTimeout(() => send({ type: "game", action: "start", table_id: tableId }), 180);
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

  function playerName(seat, you) {
    if (!seat) return "Boş";
    if (you !== undefined && seat === states[activeTable]?.players?.[you]) return "Sen";
    return (seat.name || "Oyuncu") + (seat.bot ? " · bot" : "");
  }

  function initial(seat) {
    const name = (seat && seat.name) || "?";
    return name.trim().charAt(0).toUpperCase() || "?";
  }

  function phaseLabel(phase) {
    if (phase === "lobby") return "Bekleme";
    if (phase === "play") return "Oynanıyor";
    if (phase === "ended") return "Bitti";
    return phase || "—";
  }

  function paint() {
    const state = states[activeTable];
    if (!state || !board) return;
    title.textContent = state.label || activeTable;
    const names = (state.players || []).map((seat, index) => {
      if (!seat) return "—";
      return (index === state.you ? "Sen" : seat.name) + (seat.bot ? " (bot)" : "");
    });
    const turnSeat = (state.players || [])[state.turn];
    meta.textContent = phaseLabel(state.phase) + " · Sıra: " + (turnSeat ? turnSeat.name : "—") + " · " + names.join(" · ");
    log.textContent = (state.log || []).join(" · ");
    board.replaceChildren();
    board.className = "game-board kind-" + (state.kind || "lobby");
    if (state.phase === "lobby" || state.phase === "ended") {
      paintLobby(state);
      return;
    }
    if (state.kind === "okey" || state.kind === "okey101") paintOkey(state);
    else if (state.kind === "pisti") paintPisti(state);
    else paintTavla(state);
    const joined = (state.log || []).join(" ");
    if (state.kind === "pisti" && /pişti|pisti|vale/i.test(joined) && joined !== lastPistiLog) {
      lastPistiLog = joined;
      const cap = (state.public || {}).last_capture;
      if (cap === "jack_pisti" || /vale/i.test(joined)) showFlash("VALE PİŞTİ! +20");
      else showFlash("PİŞTİ! +10");
    }
  }

  function leftSeatIndex(state) {
    const seats = [];
    (state.players || []).forEach((seat, index) => { if (seat) seats.push(index); });
    if (!seats.length) return 0;
    const cur = seats.indexOf(state.turn);
    const pos = cur >= 0 ? cur : 0;
    return seats[(pos + 1) % seats.length];
  }

  function paintLobby(state) {
    const wrap = document.createElement("div");
    wrap.className = "game-lobby";
    const seats = document.createElement("div");
    seats.className = "game-lobby-seats";
    (state.players || []).forEach((seat, index) => {
      const card = document.createElement("div");
      card.className = "game-lobby-seat" + (seat ? " is-filled" : "");
      card.innerHTML = seat
        ? '<span class="game-avatar">' + initial(seat) + "</span><strong>" + playerName(seat, state.you) + "</strong><em>Koltuk " + (index + 1) + "</em>"
        : "<strong>Boş koltuk</strong><em>#" + (index + 1) + "</em>";
      seats.append(card);
    });
    const hint = document.createElement("p");
    hint.className = "game-hint";
    hint.textContent = state.phase === "ended"
      ? "El bitti. Yeni el için bot ekleyip Başlat’a basın."
      : "Oyuncular oturunca Başlat’a basın. Eksik koltuklara Bot Ekle ile doldurun.";
    wrap.append(seats, hint);
    board.append(wrap);
  }

  function tileEl(tile, opts) {
    opts = opts || {};
    const node = document.createElement(opts.button ? "button" : "div");
    if (opts.button) node.type = "button";
    node.className = "okey-tile" + (tile && (tile.is_okey || tile.joker) ? " is-okey" : "") + (opts.faceDown ? " is-back" : "") + (opts.small ? " is-small" : "");
    if (opts.faceDown || !tile) {
      node.innerHTML = '<span class="okey-tile-back"></span>';
      return node;
    }
    const color = tile.joker ? "J" : (tile.c || "");
    node.dataset.color = color;
    if (opts.draggable) {
      node.draggable = true;
      node.dataset.tileId = tile.id;
    }
    const value = tile.joker ? "★" : String(tile.v || "");
    node.innerHTML = [
      '<span class="okey-tile-val">' + value + "</span>",
      '<span class="okey-tile-mark">' + (COLOR_DOT[color] || "●") + "</span>",
      tile.is_okey || tile.joker ? '<span class="okey-tile-star" aria-hidden="true">✦</span>' : "",
    ].join("");
    return node;
  }

  function seatRing(state) {
    const players = state.players || [];
    const you = typeof state.you === "number" ? state.you : 0;
    const order = [];
    for (let i = 0; i < players.length; i += 1) order.push((you + i) % players.length);
    // slots: 0=you(bottom), 1=right, 2=top, 3=left for 4 seats; for 2: bottom/top
    const map = players.length === 2
      ? { 0: "south", 1: "north" }
      : { 0: "south", 1: "east", 2: "north", 3: "west" };
    return order.map((seatIndex, rel) => ({
      seatIndex,
      seat: players[seatIndex],
      slot: map[rel] || "south",
      isYou: seatIndex === you,
    }));
  }

  function paintOkey(state) {
    const pub = state.public || {};
    const discards = pub.discards || {};
    const leftIdx = leftSeatIndex(state);
    const leftPile = discards[String(leftIdx)] || [];
    const leftTop = leftPile[leftPile.length - 1];
    const turnPhase = pub.turn_phase || "draw";
    const myTurn = state.turn === state.you;
    const table = document.createElement("div");
    table.className = "okey-table";
    const ring = seatRing(state);

    ring.forEach((info) => {
      if (info.isYou) return;
      const slot = document.createElement("div");
      slot.className = "okey-seat okey-seat-" + info.slot + (state.turn === info.seatIndex ? " is-turn" : "");
      const counts = (pub.hand_counts || {})[info.seat && info.seat.id] || 0;
      slot.innerHTML = [
        '<div class="okey-seat-head">',
        '  <span class="game-avatar">' + initial(info.seat) + "</span>",
        "  <div><strong>" + (info.seat ? info.seat.name : "Boş") + "</strong>",
        "  <em>" + counts + " taş</em></div>",
        "</div>",
        '<div class="okey-closed-rack"></div>',
      ].join("");
      const rack = slot.querySelector(".okey-closed-rack");
      for (let i = 0; i < Math.min(counts, 14); i += 1) rack.append(tileEl(null, { faceDown: true, small: true }));
      table.append(slot);
      const pile = discards[String(info.seatIndex)] || [];
      const corner = document.createElement("div");
      corner.className = "okey-discard-slot okey-discard-" + info.slot;
      if (pile.length) corner.append(tileEl(pile[pile.length - 1], { small: true }));
      else corner.innerHTML = '<span class="okey-discard-empty">Atış</span>';
      table.append(corner);
    });

    const center = document.createElement("div");
    center.className = "okey-center";
    const stock = document.createElement("button");
    stock.type = "button";
    stock.className = "okey-stock";
    stock.disabled = !(myTurn && turnPhase === "draw");
    stock.innerHTML = '<span class="okey-stock-stack"></span><strong>' + (pub.stock_left || 0) + "</strong><em>Ortadan Çek</em>";
    stock.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "draw_stock" }));
    const indicator = document.createElement("div");
    indicator.className = "okey-indicator";
    indicator.innerHTML = "<em>Gösterge</em>";
    if (pub.indicator) indicator.append(tileEl(pub.indicator));
    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.className = "okey-discard-pile";
    discardBtn.disabled = !(myTurn && turnPhase === "draw" && leftTop);
    discardBtn.innerHTML = "<em>Soldan Al</em>";
    if (leftTop) discardBtn.append(tileEl(leftTop));
    else discardBtn.innerHTML += '<span class="okey-discard-empty">Boş</span>';
    discardBtn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "draw_discard" }));
    center.append(stock, indicator, discardBtn);
    table.append(center);

    const actions = document.createElement("div");
    actions.className = "okey-actions";
    const autoBtn = document.createElement("button");
    autoBtn.type = "button";
    autoBtn.textContent = "Perleri Otomatik Diz";
    autoBtn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "auto_arrange" }));
    actions.append(autoBtn);
    if (state.kind === "okey101") {
      const openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.textContent = "El Aç (101+)";
      openBtn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "open" }));
      actions.append(openBtn);
    }
    const finishBtn = document.createElement("button");
    finishBtn.type = "button";
    finishBtn.className = "okey-finish";
    finishBtn.textContent = "El Aç / Bitir";
    finishBtn.addEventListener("click", () => {
      const selected = board.querySelector(".okey-tile.is-selected");
      const payload = { type: "game", action: "move", table_id: activeTable, step: "finish" };
      if (selected && selected.dataset.tileId) payload.tile_id = selected.dataset.tileId;
      send(payload);
    });
    actions.append(finishBtn);
    const phaseTag = document.createElement("span");
    phaseTag.className = "okey-phase-tag";
    phaseTag.textContent = myTurn ? (turnPhase === "draw" ? "Sıra sizde: taş çekin" : "Sıra sizde: taş atın") : "Rakip oynuyor";
    actions.append(phaseTag);
    table.append(actions);

    const youInfo = ring.find((item) => item.isYou);
    const youZone = document.createElement("div");
    youZone.className = "okey-you" + (myTurn ? " is-turn" : "");
    const youHead = document.createElement("div");
    youHead.className = "okey-you-head";
    youHead.innerHTML = '<span class="game-avatar">' + initial(youInfo && youInfo.seat) + "</span><strong>Sen</strong><em>Istaka · " + (state.hand || []).length + " taş</em>";
    const discardDrop = document.createElement("div");
    discardDrop.className = "okey-throw-zone";
    discardDrop.innerHTML = "<span>Seçili taşı atmak için buraya bırakın / çift tıklayın</span>";
    discardDrop.addEventListener("dragover", (event) => event.preventDefault());
    discardDrop.addEventListener("drop", (event) => {
      event.preventDefault();
      const tileId = event.dataTransfer.getData("text/tile");
      if (tileId) send({ type: "game", action: "move", table_id: activeTable, step: "discard", tile_id: tileId });
    });

    const rack = document.createElement("div");
    rack.className = "okey-rack";
    const row1 = document.createElement("div");
    row1.className = "okey-rack-row";
    const row2 = document.createElement("div");
    row2.className = "okey-rack-row";
    const hand = state.hand || [];
    const mid = Math.ceil(hand.length / 2);
    hand.forEach((tile, index) => {
      const el = tileEl(tile, { button: true, draggable: true });
      el.addEventListener("click", () => {
        board.querySelectorAll(".okey-tile.is-selected").forEach((node) => node.classList.remove("is-selected"));
        el.classList.add("is-selected");
      });
      el.addEventListener("dragstart", (event) => {
        event.dataTransfer.setData("text/tile", tile.id);
        el.classList.add("is-dragging");
      });
      el.addEventListener("dragend", () => el.classList.remove("is-dragging"));
      el.addEventListener("dblclick", () => send({ type: "game", action: "move", table_id: activeTable, step: "discard", tile_id: tile.id }));
      el.addEventListener("dragover", (event) => event.preventDefault());
      el.addEventListener("drop", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const moved = event.dataTransfer.getData("text/tile");
        if (!moved || moved === tile.id) return;
        const ids = hand.map((item) => item.id);
        const from = ids.indexOf(moved);
        const to = ids.indexOf(tile.id);
        if (from < 0 || to < 0) return;
        ids.splice(from, 1);
        ids.splice(to, 0, moved);
        send({ type: "game", action: "move", table_id: activeTable, step: "arrange", order: ids });
      });
      (index < mid ? row1 : row2).append(el);
    });
    rack.append(row1, row2);
    youZone.append(youHead, discardDrop, rack);
    table.append(youZone);
    board.append(table);
  }

  function cardFace(card, opts) {
    opts = opts || {};
    const node = document.createElement(opts.button ? "button" : "div");
    if (opts.button) node.type = "button";
    node.className = "pk-card" + (card && card.hidden ? " is-back" : "") + (opts.fan ? " is-fan" : "") + (opts.throwing ? " is-throw" : "");
    if (!card || card.hidden) {
      node.innerHTML = '<span class="pk-back"></span>';
      return node;
    }
    const suit = SUIT[card.s] || card.s;
    const rank = RANK[card.r] || String(card.r);
    node.classList.add("suit-" + (SUIT_CLASS[card.s] || "spade"));
    node.innerHTML = [
      '<span class="pk-corner top"><b>' + rank + "</b><i>" + suit + "</i></span>",
      '<span class="pk-suit">' + suit + "</span>",
      '<span class="pk-corner bot"><b>' + rank + "</b><i>" + suit + "</i></span>",
    ].join("");
    return node;
  }

  function paintPisti(state) {
    const pub = state.public || {};
    const table = document.createElement("div");
    table.className = "pisti-table";

    const opponents = document.createElement("div");
    opponents.className = "pisti-opponents";
    (state.players || []).forEach((seat, index) => {
      if (!seat || index === state.you) return;
      const node = document.createElement("div");
      node.className = "pisti-opp" + (state.turn === index ? " is-turn" : "");
      const count = (pub.hand_counts || {})[seat.id] || 0;
      node.innerHTML = '<span class="game-avatar">' + initial(seat) + "</span><strong>" + seat.name + "</strong><em>" + count + " kart</em>";
      const backs = document.createElement("div");
      backs.className = "pisti-opp-cards";
      for (let i = 0; i < Math.min(count, 4); i += 1) backs.append(cardFace({ hidden: true }));
      node.append(backs);
      opponents.append(node);
    });
    table.append(opponents);

    const center = document.createElement("div");
    center.className = "pisti-center";
    const stock = document.createElement("div");
    stock.className = "pisti-stock";
    stock.innerHTML = '<span class="pk-back"></span><strong>' + (pub.stock_left || 0) + "</strong>";
    const floor = document.createElement("div");
    floor.className = "pisti-floor";
    (pub.floor || []).forEach((card, index) => {
      const el = cardFace(card);
      el.style.setProperty("--fan", String((index - ((pub.floor || []).length - 1) / 2) * 8) + "deg");
      el.style.setProperty("--lift", String(index * 2) + "px");
      floor.append(el);
    });
    if (!(pub.floor || []).length) floor.innerHTML = '<span class="pisti-floor-empty">Orta boş</span>';
    center.append(stock, floor);
    table.append(center);

    const scores = document.createElement("div");
    scores.className = "pisti-scores";
    (state.players || []).forEach((seat) => {
      if (!seat) return;
      const score = (state.scores || {})[seat.id] || 0;
      const chip = document.createElement("span");
      chip.textContent = (seat.id === (state.players[state.you] && state.players[state.you].id) ? "Sen" : seat.name) + ": " + score;
      scores.append(chip);
    });
    table.append(scores);

    const hand = document.createElement("div");
    hand.className = "pisti-hand";
    const cards = state.hand || [];
    cards.forEach((card, index) => {
      const el = cardFace(card, { button: true, fan: true });
      const offset = index - (cards.length - 1) / 2;
      el.style.setProperty("--fan", String(offset * 9) + "deg");
      el.style.setProperty("--x", String(offset * 28) + "px");
      el.addEventListener("click", () => {
        el.classList.add("is-throw");
        setTimeout(() => send({ type: "game", action: "move", table_id: activeTable, card_id: card.id }), 220);
      });
      hand.append(el);
    });
    table.append(hand);
    board.append(table);
  }

  function checkerStack(count, color) {
    const wrap = document.createElement("div");
    wrap.className = "bg-stack color-" + color;
    const show = Math.min(Math.abs(count), 5);
    for (let i = 0; i < show; i += 1) {
      const chip = document.createElement("span");
      chip.className = "bg-chip";
      chip.style.setProperty("--i", String(i));
      wrap.append(chip);
    }
    if (Math.abs(count) > 5) {
      const badge = document.createElement("em");
      badge.className = "bg-badge";
      badge.textContent = "x" + Math.abs(count);
      wrap.append(badge);
    }
    return wrap;
  }

  function legalTargets(state, from) {
    const pub = state.public || {};
    const moves = pub.moves_left || [];
    const youId = state.players[state.you] && state.players[state.you].id;
    const isWhite = youId === pub.white;
    const boardArr = pub.board || [];
    const bar = (pub.bar || {})[youId] || 0;
    const targets = new Set();
    if (!moves.length) return targets;
    if (bar > 0) {
      moves.forEach((die) => {
        const entry = isWhite ? (24 - die) : (die - 1);
        if (entry < 0 || entry > 23) return;
        const target = boardArr[entry];
        if ((isWhite && target <= 1) || (!isWhite && target >= -1)) targets.add(entry);
      });
      return targets;
    }
    if (from == null || from < 0) return targets;
    const stack = boardArr[from] || 0;
    if ((isWhite && stack >= 0) || (!isWhite && stack <= 0)) return targets;
    moves.forEach((die) => {
      const to = isWhite ? from - die : from + die;
      if (to >= 0 && to <= 23) {
        const target = boardArr[to];
        if ((isWhite && target <= 1) || (!isWhite && target >= -1)) targets.add(to);
      } else {
        targets.add(100);
      }
    });
    return targets;
  }

  function paintTavla(state) {
    const pub = state.public || {};
    const boardArr = pub.board || Array(24).fill(0);
    const youId = state.players[state.you] && state.players[state.you].id;
    const isWhite = youId === pub.white;
    const wrap = document.createElement("div");
    wrap.className = "bg-wrap";

    const tools = document.createElement("div");
    tools.className = "bg-tools";
    const diceBox = document.createElement("div");
    diceBox.className = "bg-dice";
    const dice = pub.dice || [];
    (dice.length ? dice : [0, 0]).forEach((n) => {
      const die = document.createElement("span");
      die.className = "bg-die" + (n ? "" : " is-empty");
      die.textContent = n ? (DIE_FACE[n] || String(n)) : "?";
      diceBox.append(die);
    });
    const roll = document.createElement("button");
    roll.type = "button";
    roll.className = "bg-roll";
    roll.textContent = "Zar At";
    roll.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "roll" }));
    const left = document.createElement("span");
    left.className = "bg-moves";
    left.textContent = (pub.moves_left || []).length ? ("Kalan: " + (pub.moves_left || []).join(" · ")) : "Zar bekleniyor";
    tools.append(diceBox, roll, left);
    wrap.append(tools);

    const targets = legalTargets(state, tavlaFrom);
    const boardEl = document.createElement("div");
    boardEl.className = "bg-board";
    const hinge = document.createElement("div");
    hinge.className = "bg-hinge";
    boardEl.append(hinge);

    function pointButton(index, side) {
      const count = boardArr[index] || 0;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "bg-point side-" + side + " tri-" + (index % 2 ? "dark" : "light");
      if (tavlaFrom === index) btn.classList.add("is-from");
      if (targets.has(index)) btn.classList.add("is-target");
      const mine = (isWhite && count < 0) || (!isWhite && count > 0);
      if (mine && (pub.moves_left || []).length && !(pub.bar || {})[youId]) btn.classList.add("is-playable");
      const triangle = document.createElement("span");
      triangle.className = "bg-tri";
      btn.append(triangle);
      if (count) btn.append(checkerStack(count, count < 0 ? "white" : "black"));
      btn.addEventListener("click", () => {
        const barCount = (pub.bar || {})[youId] || 0;
        if (barCount > 0) {
          if (targets.has(index)) {
            send({ type: "game", action: "move", table_id: activeTable, step: "play", from: -1, to: index });
            tavlaFrom = null;
            paint();
          }
          return;
        }
        if (tavlaFrom == null) {
          if (!mine) return;
          tavlaFrom = index;
          paint();
          return;
        }
        if (tavlaFrom === index) {
          tavlaFrom = null;
          paint();
          return;
        }
        send({ type: "game", action: "move", table_id: activeTable, step: "play", from: tavlaFrom, to: index });
        tavlaFrom = null;
      });
      return btn;
    }

    const top = document.createElement("div");
    top.className = "bg-row top";
    for (let i = 12; i <= 23; i += 1) top.append(pointButton(i, "top"));
    const bottom = document.createElement("div");
    bottom.className = "bg-row bottom";
    for (let i = 11; i >= 0; i -= 1) bottom.append(pointButton(i, "bottom"));
    boardEl.append(top, bottom);

    const bar = document.createElement("div");
    bar.className = "bg-bar-rail";
    const whiteBar = (pub.bar || {})[pub.white] || 0;
    const blackBar = (pub.bar || {})[pub.black] || 0;
    if (whiteBar) bar.append(checkerStack(whiteBar, "white"));
    if (blackBar) bar.append(checkerStack(blackBar, "black"));
    if (!whiteBar && !blackBar) bar.innerHTML = "<em>Bar</em>";
    if ((pub.bar || {})[youId]) bar.classList.add("is-playable");
    bar.addEventListener("click", () => {
      if ((pub.bar || {})[youId]) {
        tavlaFrom = -1;
        paint();
      }
    });
    boardEl.append(bar);

    const homes = document.createElement("div");
    homes.className = "bg-homes";
    const offW = (pub.off || {})[pub.white] || 0;
    const offB = (pub.off || {})[pub.black] || 0;
    homes.innerHTML = "<span>Toplanan · Beyaz " + offW + " · Siyah " + offB + "</span>";
    if (targets.has(100) && tavlaFrom != null && tavlaFrom >= 0) {
      const bear = document.createElement("button");
      bear.type = "button";
      bear.className = "bg-bear";
      bear.textContent = "Pul Topla";
      bear.addEventListener("click", () => {
        send({ type: "game", action: "move", table_id: activeTable, step: "play", from: tavlaFrom, to: 100 });
        tavlaFrom = null;
      });
      homes.append(bear);
    }
    wrap.append(boardEl, homes);
    board.append(wrap);
  }

  joinOpen.addEventListener("click", () => {
    if (offered) openSetup(offered, offeredLabel);
  });
  document.getElementById("game-setup-close").addEventListener("click", closeSetup);
  setup.addEventListener("click", (event) => {
    if (event.target === setup) closeSetup();
  });
  setupGo.addEventListener("click", () => { confirmSetup(); });
  document.getElementById("game-close").addEventListener("click", closeModal);
  document.getElementById("game-leave").addEventListener("click", () => {
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    closeModal();
    if (typeof window.bcdLeaveGameTable === "function") window.bcdLeaveGameTable();
  });
  document.getElementById("game-add-bot").addEventListener("click", () => {
    if (activeTable) send({ type: "game", action: "add_bot", table_id: activeTable });
  });
  document.getElementById("game-start").addEventListener("click", () => {
    if (activeTable) send({ type: "game", action: "start", table_id: activeTable });
  });

  window.bcdGameOffer = showJoin;
  window.bcdGameOpen = openModal;
  window.bcdOpenTableSetup = openSetup;
  window.bcdOnLeaveGameTable = () => {
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    closeModal();
    if (activeSlot && typeof window.bcdSetGameTableLabel === "function") {
      window.bcdSetGameTableLabel(activeSlot, (offeredLabel || "Masa") + " (Boş)");
    }
  };
  window.bcdOnGameEvent = (payload) => {
    if (!payload) return;
    if (payload.state && payload.table_id) {
      states[payload.table_id] = payload.state;
      if (payload.table_id === activeTable) paint();
    }
    if (payload.games) {
      states = Object.assign(states, payload.games);
      if (activeTable && states[activeTable]) paint();
    }
    if (payload.error) {
      log.textContent = payload.error;
      if (/pişti|pisti/i.test(String(payload.error))) showFlash("PİŞTİ! +10");
    }
  };
})();
