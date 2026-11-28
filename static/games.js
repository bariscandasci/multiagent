(function () {
  // 3D Oyun Odası: Okey / 101 / Pişti / Tavla modalı ve masa katılımı.
  const root = document.createElement("div");
  root.id = "game-root";
  root.innerHTML = [
    '<div id="game-join-bar" class="game-join-bar hidden" hidden>',
    '  <span id="game-join-label">Oyun masası</span>',
    '  <button id="game-join-open" type="button">Oyuna Katıl / Masayı Aç</button>',
    "</div>",
    '<div id="game-modal" class="game-modal hidden" hidden>',
    '  <div class="game-card">',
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
  ].join("");
  document.body.appendChild(root);

  const joinBar = document.getElementById("game-join-bar");
  const joinLabel = document.getElementById("game-join-label");
  const joinOpen = document.getElementById("game-join-open");
  const modal = document.getElementById("game-modal");
  const board = document.getElementById("game-board");
  const title = document.getElementById("game-title");
  const meta = document.getElementById("game-meta");
  const log = document.getElementById("game-log");
  let activeTable = "";
  let states = {};
  let offered = "";

  function send(payload) {
    if (typeof window.bcdSend === "function") window.bcdSend(payload);
    else if (window.bcdOfficeSocket && window.bcdOfficeSocket.readyState === 1) {
      window.bcdOfficeSocket.send(JSON.stringify(payload));
    }
  }

  function showJoin(tableId, label) {
    offered = tableId || "";
    if (!offered) {
      joinBar.hidden = true;
      joinBar.classList.add("hidden");
      return;
    }
    joinLabel.textContent = (label || "Oyun") + " masası";
    joinBar.hidden = false;
    joinBar.classList.remove("hidden");
  }

  function openModal(tableId) {
    activeTable = tableId;
    modal.hidden = false;
    modal.classList.remove("hidden");
    send({ type: "game", action: "join", table_id: tableId });
    send({ type: "game", action: "state", table_id: tableId });
  }

  function closeModal() {
    modal.hidden = true;
    modal.classList.add("hidden");
  }

  function paint() {
    const state = states[activeTable];
    if (!state || !board) return;
    title.textContent = state.label || activeTable;
    const names = (state.players || []).map((seat, index) => (seat ? (index === state.you ? "Sen" : seat.name) + (seat.bot ? " (bot)" : "") : "—"));
    meta.textContent = state.phase + " · Sıra: " + (state.turn + 1) + " · " + names.join(" · ");
    log.textContent = (state.log || []).join(" · ");
    board.replaceChildren();
    if (state.kind === "okey" || state.kind === "okey101") paintOkey(state);
    else if (state.kind === "pisti") paintPisti(state);
    else paintTavla(state);
  }

  function tileLabel(tile) {
    if (!tile) return "";
    if (tile.joker) return "★";
    return (tile.c || "") + (tile.v || "");
  }

  function paintOkey(state) {
    const pub = state.public || {};
    const top = document.createElement("div");
    top.className = "game-row";
    top.innerHTML = "<span>Gösterge: <b>" + tileLabel(pub.indicator) + "</b></span><span>Okey: <b>" + tileLabel(pub.okey) + "</b></span><span>Deste: " + (pub.stock_left || 0) + "</span>";
    board.append(top);
    const discard = document.createElement("div");
    discard.className = "game-row";
    const last = (pub.discard || [])[(pub.discard || []).length - 1];
    const discardBtn = document.createElement("button");
    discardBtn.type = "button";
    discardBtn.textContent = last ? "Yerden al (" + tileLabel(last) + ")" : "Yer boş";
    discardBtn.disabled = !last;
    discardBtn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "draw_discard" }));
    const stockBtn = document.createElement("button");
    stockBtn.type = "button";
    stockBtn.textContent = "Ortadan çek";
    stockBtn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "draw_stock" }));
    discard.append(stockBtn, discardBtn);
    board.append(discard);
    const hand = document.createElement("div");
    hand.className = "game-hand";
    (state.hand || []).forEach((tile) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-tile" + (tile.is_okey || tile.joker ? " is-okey" : "");
      btn.dataset.color = tile.c || "";
      btn.textContent = tileLabel(tile);
      btn.draggable = true;
      btn.addEventListener("dragstart", (event) => event.dataTransfer.setData("text/tile", tile.id));
      btn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "discard", tile_id: tile.id }));
      hand.append(btn);
    });
    hand.addEventListener("dragover", (event) => event.preventDefault());
    hand.addEventListener("drop", (event) => {
      event.preventDefault();
      const moved = event.dataTransfer.getData("text/tile");
      const ids = (state.hand || []).map((tile) => tile.id);
      const from = ids.indexOf(moved);
      if (from < 0) return;
      ids.splice(from, 1);
      ids.push(moved);
      send({ type: "game", action: "move", table_id: activeTable, step: "arrange", order: ids });
    });
    board.append(hand);
    const hint = document.createElement("p");
    hint.className = "game-hint";
    hint.textContent = "Taşı atmak için tıklayın · Sürükleyerek dizyin · Önce ortadan/yerden çekin";
    board.append(hint);
  }

  function paintPisti(state) {
    const pub = state.public || {};
    const floor = document.createElement("div");
    floor.className = "game-hand";
    (pub.floor || []).forEach((card) => {
      const node = document.createElement("span");
      node.className = "game-card" + (card.hidden ? " is-hidden" : "");
      node.textContent = card.hidden ? "🂠" : (card.s + card.r);
      floor.append(node);
    });
    board.append(floor);
    const hand = document.createElement("div");
    hand.className = "game-hand";
    (state.hand || []).forEach((card) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "game-card";
      btn.textContent = card.s + card.r;
      btn.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, card_id: card.id }));
      hand.append(btn);
    });
    board.append(hand);
    const scores = document.createElement("p");
    scores.className = "game-hint";
    scores.textContent = "Skor: " + JSON.stringify(state.scores || {}) + " · Deste: " + (pub.stock_left || 0);
    board.append(scores);
  }

  function paintTavla(state) {
    const pub = state.public || {};
    const tools = document.createElement("div");
    tools.className = "game-row";
    const roll = document.createElement("button");
    roll.type = "button";
    roll.textContent = "Zar At";
    roll.addEventListener("click", () => send({ type: "game", action: "move", table_id: activeTable, step: "roll" }));
    tools.append(roll, document.createTextNode(" Zar: " + ((pub.dice || []).join("-") || "—") + " · Kalan: " + ((pub.moves_left || []).join(",") || "—")));
    board.append(tools);
    const grid = document.createElement("div");
    grid.className = "tavla-grid";
    (pub.board || []).forEach((count, index) => {
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "tavla-point";
      cell.textContent = index + 1 + ":" + count;
      cell.addEventListener("click", () => {
        if (!grid.dataset.from) {
          grid.dataset.from = String(index);
          cell.classList.add("is-from");
          return;
        }
        const frm = Number(grid.dataset.from);
        send({ type: "game", action: "move", table_id: activeTable, step: "play", from: frm, to: index });
        delete grid.dataset.from;
      });
      grid.append(cell);
    });
    board.append(grid);
    const bar = document.createElement("p");
    bar.className = "game-hint";
    bar.textContent = "Bar: " + JSON.stringify(pub.bar || {}) + " · Toplanan: " + JSON.stringify(pub.off || {});
    board.append(bar);
  }

  joinOpen.addEventListener("click", () => { if (offered) openModal(offered); });
  document.getElementById("game-close").addEventListener("click", closeModal);
  document.getElementById("game-leave").addEventListener("click", () => {
    if (activeTable) send({ type: "game", action: "leave", table_id: activeTable });
    closeModal();
  });
  document.getElementById("game-add-bot").addEventListener("click", () => {
    if (activeTable) send({ type: "game", action: "add_bot", table_id: activeTable });
  });
  document.getElementById("game-start").addEventListener("click", () => {
    if (activeTable) send({ type: "game", action: "start", table_id: activeTable });
  });

  window.bcdGameOffer = showJoin;
  window.bcdGameOpen = openModal;
  window.bcdOnGameEvent = (payload) => {
    if (!payload) return;
    if (payload.state && payload.table_id) {
      states[payload.table_id] = payload.state;
      if (payload.table_id === activeTable) paint();
    }
    if (payload.games) states = Object.assign(states, payload.games);
  };
})();
