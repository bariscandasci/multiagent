// Oyun Odası bilgisayarları: "BCD OS" ekranı + Tetris ve Yılan.
// 3D odada oyuncu koltuğunda otururken E (ya da monitöre tıklama) ile açılır (office.js).
// Açıkken klavye yalnız oyuna gider; 3D hareket kilitlidir. ESC / "Kapat" ekranı kapatır,
// "Bilgisayardan Kalk" ekranı kapatıp karakteri kaldırır.
(function () {
  const KEYS = { tetris: "bcd-tetris-best", snake: "bcd-snake-best" };
  let overlay = null;
  let screen = null;
  let current = null; // çalışan oyun: { stop(), key(event) }
  let onClose = null;
  let onStand = null;

  function best(game) {
    try { return Number(localStorage.getItem(KEYS[game]) || 0) || 0; } catch (error) { return 0; }
  }
  function saveBest(game, score) {
    if (score <= best(game)) return false;
    try { localStorage.setItem(KEYS[game], String(score)); } catch (error) { /* depolama kapalı */ }
    return true;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, className, handler) {
    const node = el("button", "mg-btn " + (className || ""), label);
    node.type = "button";
    node.addEventListener("click", handler);
    return node;
  }

  function build() {
    overlay = el("div", "mg-overlay");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "Bilgisayar");
    const frame = el("div", "mg-frame");
    const bar = el("div", "mg-bar");
    bar.append(el("span", "mg-dot"), el("strong", "", "BCD OS"), el("span", "mg-bar-sub", "Oyun Odası terminali"));
    const actions = el("div", "mg-bar-actions");
    actions.append(button("Bilgisayardan Kalk", "is-ghost", () => close(true)), button("Kapat (ESC)", "", () => close(false)));
    bar.append(actions);
    screen = el("div", "mg-screen");
    frame.append(bar, screen);
    overlay.append(frame);
    document.body.append(overlay);
  }

  function stopGame() {
    if (current) current.stop();
    current = null;
  }

  // ---- Oyun seçimi ----
  function launcher() {
    stopGame();
    const box = el("div", "mg-launcher");
    box.append(el("h2", "", "Bir oyun seç"));
    const grid = el("div", "mg-cards");
    [["tetris", "Tetris", "Blokları yerleştir, satırları temizle.", "▦"], ["snake", "Yılan", "Yemi ye, büyü, kendine çarpma.", "〰"]].forEach(([id, name, desc, icon]) => {
      const card = el("button", "mg-card");
      card.type = "button";
      card.dataset.game = id;
      card.append(el("span", "mg-card-icon", icon), el("strong", "", name), el("span", "mg-card-desc", desc), el("span", "mg-card-best", "Rekor: " + best(id)));
      card.addEventListener("click", () => start(id));
      grid.append(card);
    });
    box.append(grid, el("p", "mg-hint", "Tetris: ← → hareket · ↑/W döndür · ↓ yumuşak düşür · Boşluk hızlı düşür · P duraklat   |   Yılan: Yön tuşları / WASD"));
    screen.replaceChildren(box);
    const first = grid.querySelector("button");
    if (first) first.focus({ preventScroll: true });
  }

  function start(id) {
    stopGame();
    current = id === "tetris" ? tetris() : snake();
  }

  function gameOver(game, score) {
    const record = saveBest(game, score);
    const panel = el("div", "mg-over");
    panel.append(el("h3", "", "Oyun Bitti"), el("p", "mg-over-score", String(score)), el("p", "mg-over-best", record ? "Yeni rekor!" : "Rekor: " + best(game)));
    const row = el("div", "mg-over-actions");
    const again = button("Tekrar Oyna", "is-primary", () => start(game));
    row.append(again, button("Oyun Seçimine Dön", "", launcher));
    panel.append(row);
    screen.querySelector(".mg-stage").append(panel);
    again.focus({ preventScroll: true });
  }

  function stage(game, title) {
    const wrap = el("div", "mg-game");
    const play = el("div", "mg-stage");
    const canvas = el("canvas", "mg-canvas");
    play.append(canvas);
    const side = el("aside", "mg-side");
    side.append(el("h3", "", title));
    const stats = el("dl", "mg-stats");
    const stat = (label) => {
      const dt = el("dt", "", label);
      const dd = el("dd", "", "0");
      stats.append(dt, dd);
      return dd;
    };
    side.append(stats);
    wrap.append(play, side);
    screen.replaceChildren(wrap);
    return { canvas, side, play, stat, back: () => side.append(button("Oyun Seçimine Dön", "", launcher)) };
  }

  // ---- Tetris ----
  const SHAPES = {
    I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    O: [[1, 1], [1, 1]],
    T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
    J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
  };
  const COLORS = { I: "#22d3ee", O: "#facc15", T: "#a855f7", S: "#4ade80", Z: "#f87171", J: "#60a5fa", L: "#d4af37" };

  function tetris() {
    const COLS = 10;
    const ROWS = 20;
    const CELL = 26;
    const ui = stage("tetris", "Tetris");
    const ctx = ui.canvas.getContext("2d");
    ui.canvas.width = COLS * CELL;
    ui.canvas.height = ROWS * CELL;
    const scoreEl = ui.stat("Skor");
    const linesEl = ui.stat("Satır");
    const levelEl = ui.stat("Seviye");
    const bestEl = ui.stat("Rekor");
    bestEl.textContent = String(best("tetris"));
    ui.side.append(el("p", "mg-label", "Sonraki"));
    const next = el("canvas", "mg-next");
    next.width = 4 * 20;
    next.height = 4 * 20;
    ui.side.append(next);
    ui.back();
    const nctx = next.getContext("2d");
    const board = Array.from({ length: ROWS }, () => Array(COLS).fill(""));
    let bag = [];
    const draw7 = () => {
      if (!bag.length) bag = Object.keys(SHAPES).sort(() => Math.random() - 0.5);
      return bag.pop();
    };
    const spawn = (type) => {
      const shape = SHAPES[type].map((row) => row.slice());
      return { type, shape, x: Math.floor((COLS - shape[0].length) / 2), y: type === "I" ? -1 : 0 };
    };
    let piece = spawn(draw7());
    let upcoming = draw7();
    let score = 0;
    let lines = 0;
    let level = 1;
    let paused = false;
    let over = false;
    let dropAcc = 0;
    let last = performance.now();
    let raf = 0;

    const collides = (p, dx, dy, shape) => (shape || p.shape).some((row, y) => row.some((v, x) => {
      if (!v) return false;
      const nx = p.x + x + dx;
      const ny = p.y + y + dy;
      return nx < 0 || nx >= COLS || ny >= ROWS || (ny >= 0 && board[ny][nx]);
    }));
    const rotate = (shape) => shape[0].map((_, x) => shape.map((row) => row[x]).reverse());
    const interval = () => Math.max(80, 900 * Math.pow(0.82, level - 1));

    function lock() {
      piece.shape.forEach((row, y) => row.forEach((v, x) => {
        if (v && piece.y + y >= 0) board[piece.y + y][piece.x + x] = piece.type;
      }));
      let cleared = 0;
      for (let y = ROWS - 1; y >= 0; y -= 1) {
        if (board[y].every(Boolean)) {
          board.splice(y, 1);
          board.unshift(Array(COLS).fill(""));
          cleared += 1;
          y += 1;
        }
      }
      if (cleared) {
        score += [0, 100, 300, 500, 800][cleared] * level;
        lines += cleared;
        level = Math.floor(lines / 10) + 1;
      }
      piece = spawn(upcoming);
      upcoming = draw7();
      if (collides(piece, 0, 0)) finish();
      paintStats();
    }
    function finish() {
      over = true;
      cancelAnimationFrame(raf);
      render();
      gameOver("tetris", score);
    }
    function paintStats() {
      scoreEl.textContent = String(score);
      linesEl.textContent = String(lines);
      levelEl.textContent = String(level);
      nctx.clearRect(0, 0, next.width, next.height);
      const shape = SHAPES[upcoming];
      const off = (4 - shape[0].length) / 2;
      shape.forEach((row, y) => row.forEach((v, x) => { if (v) cell(nctx, x + off, y + (upcoming === "I" ? 0 : 0.5), 20, COLORS[upcoming]); }));
    }
    function cell(c, x, y, size, color) {
      c.fillStyle = color;
      c.fillRect(x * size + 1, y * size + 1, size - 2, size - 2);
      c.fillStyle = "rgba(255,255,255,0.18)";
      c.fillRect(x * size + 1, y * size + 1, size - 2, 4);
    }
    function render() {
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(0, 0, ui.canvas.width, ui.canvas.height);
      ctx.strokeStyle = "rgba(255,255,255,0.04)";
      for (let x = 1; x < COLS; x += 1) { ctx.beginPath(); ctx.moveTo(x * CELL, 0); ctx.lineTo(x * CELL, ROWS * CELL); ctx.stroke(); }
      for (let y = 1; y < ROWS; y += 1) { ctx.beginPath(); ctx.moveTo(0, y * CELL); ctx.lineTo(COLS * CELL, y * CELL); ctx.stroke(); }
      board.forEach((row, y) => row.forEach((type, x) => { if (type) cell(ctx, x, y, CELL, COLORS[type]); }));
      if (!over) {
        // Hayalet parça: düşeceği yer
        let ghost = 0;
        while (!collides(piece, 0, ghost + 1)) ghost += 1;
        ctx.globalAlpha = 0.22;
        piece.shape.forEach((row, y) => row.forEach((v, x) => { if (v) cell(ctx, piece.x + x, piece.y + y + ghost, CELL, COLORS[piece.type]); }));
        ctx.globalAlpha = 1;
        piece.shape.forEach((row, y) => row.forEach((v, x) => { if (v && piece.y + y >= 0) cell(ctx, piece.x + x, piece.y + y, CELL, COLORS[piece.type]); }));
      }
      if (paused) {
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(0, 0, ui.canvas.width, ui.canvas.height);
        ctx.fillStyle = "#fff";
        ctx.font = "700 22px Inter, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("Duraklatıldı (P)", ui.canvas.width / 2, ui.canvas.height / 2);
      }
    }
    function loop(now) {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(100, now - last);
      last = now;
      if (!paused && !over) {
        dropAcc += dt;
        if (dropAcc >= interval()) {
          dropAcc = 0;
          if (!collides(piece, 0, 1)) piece.y += 1;
          else lock();
        }
      }
      render();
    }
    paintStats();
    raf = requestAnimationFrame(loop);
    return {
      stop: () => cancelAnimationFrame(raf),
      key(event) {
        if (over) return false;
        const k = event.key.toLowerCase();
        if (k === "p") { paused = !paused; return true; }
        if (paused) return false;
        if (k === "arrowleft" || k === "a") { if (!collides(piece, -1, 0)) piece.x -= 1; return true; }
        if (k === "arrowright" || k === "d") { if (!collides(piece, 1, 0)) piece.x += 1; return true; }
        if (k === "arrowdown" || k === "s") {
          if (!collides(piece, 0, 1)) { piece.y += 1; score += 1; paintStats(); } else lock();
          dropAcc = 0;
          return true;
        }
        if (k === "arrowup" || k === "w") {
          const turned = rotate(piece.shape);
          const kick = [0, -1, 1, -2, 2].find((dx) => !collides(piece, dx, 0, turned));
          if (kick !== undefined) { piece.shape = turned; piece.x += kick; }
          return true;
        }
        if (k === " ") {
          let dist = 0;
          while (!collides(piece, 0, dist + 1)) dist += 1;
          piece.y += dist;
          score += dist * 2;
          lock();
          dropAcc = 0;
          return true;
        }
        return false;
      },
    };
  }

  // ---- Yılan ----
  function snake() {
    const N = 22;
    const CELL = 22;
    const ui = stage("snake", "Yılan");
    const ctx = ui.canvas.getContext("2d");
    ui.canvas.width = N * CELL;
    ui.canvas.height = N * CELL;
    const scoreEl = ui.stat("Skor");
    const bestEl = ui.stat("Rekor");
    bestEl.textContent = String(best("snake"));
    ui.back();
    let body = [{ x: 10, y: 11 }, { x: 9, y: 11 }, { x: 8, y: 11 }];
    let dir = { x: 1, y: 0 };
    const queue = [];
    let food = place();
    let score = 0;
    let over = false;
    let acc = 0;
    let last = performance.now();
    let raf = 0;
    const step = () => Math.max(60, 120 - Math.floor(score / 5) * 4);

    function place() {
      let spot;
      do spot = { x: Math.floor(Math.random() * N), y: Math.floor(Math.random() * N) };
      while (body.some((part) => part.x === spot.x && part.y === spot.y));
      return spot;
    }
    function tick() {
      if (queue.length) dir = queue.shift();
      const head = { x: body[0].x + dir.x, y: body[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= N || head.y >= N || body.some((part) => part.x === head.x && part.y === head.y)) {
        over = true;
        cancelAnimationFrame(raf);
        render();
        gameOver("snake", score);
        return;
      }
      body.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        score += 1;
        scoreEl.textContent = String(score);
        food = place();
      } else {
        body.pop();
      }
    }
    function render() {
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(0, 0, ui.canvas.width, ui.canvas.height);
      ctx.strokeStyle = "rgba(212,175,55,0.05)";
      for (let i = 1; i < N; i += 1) {
        ctx.beginPath(); ctx.moveTo(i * CELL, 0); ctx.lineTo(i * CELL, N * CELL); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * CELL); ctx.lineTo(N * CELL, i * CELL); ctx.stroke();
      }
      // Yem: camgöbeği neon
      ctx.shadowColor = "#22d3ee";
      ctx.shadowBlur = 14;
      ctx.fillStyle = "#22d3ee";
      ctx.beginPath();
      ctx.arc(food.x * CELL + CELL / 2, food.y * CELL + CELL / 2, CELL * 0.32, 0, Math.PI * 2);
      ctx.fill();
      // Yılan: altın neon, baş daha parlak
      ctx.shadowColor = "#d4af37";
      body.forEach((part, index) => {
        ctx.shadowBlur = index ? 6 : 16;
        ctx.fillStyle = index ? "rgba(212,175,55," + Math.max(0.45, 1 - index * 0.03) + ")" : "#ffe08a";
        ctx.fillRect(part.x * CELL + 2, part.y * CELL + 2, CELL - 4, CELL - 4);
      });
      ctx.shadowBlur = 0;
    }
    function loop(now) {
      raf = requestAnimationFrame(loop);
      acc += Math.min(250, now - last);
      last = now;
      while (!over && acc >= step()) {
        acc -= step();
        tick();
      }
      if (!over) render();
    }
    render();
    raf = requestAnimationFrame(loop);
    return {
      stop: () => cancelAnimationFrame(raf),
      key(event) {
        if (over) return false;
        const k = event.key.toLowerCase();
        const map = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
        const want = map[k];
        if (!want) return false;
        const prev = queue.length ? queue[queue.length - 1] : dir;
        if (want[0] === -prev.x && want[1] === -prev.y) return true; // geri dönüş yok
        if (want[0] === prev.x && want[1] === prev.y) return true;
        if (queue.length < 3) queue.push({ x: want[0], y: want[1] });
        return true;
      },
    };
  }

  // ---- Aç / kapat ----
  function open(options) {
    if (!overlay) build();
    onClose = options && options.onClose;
    onStand = options && options.onStand;
    overlay.classList.add("is-open");
    window.bcdMiniGameOpen = true;
    launcher();
  }

  function close(stand) {
    if (!overlay || !overlay.classList.contains("is-open")) return;
    stopGame();
    overlay.classList.remove("is-open");
    window.bcdMiniGameOpen = false;
    if (typeof onClose === "function") onClose();
    if (stand && typeof onStand === "function") onStand();
  }

  // Açıkken bütün tuşlar burada yakalanır: 3D oda hareket / kamera kısayolları çalışmaz.
  window.addEventListener("keydown", (event) => {
    if (!window.bcdMiniGameOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      close(false);
      return;
    }
    const inButton = event.target && event.target.closest && event.target.closest(".mg-overlay button");
    if (inButton && (event.key === "Enter" || event.key === " ") && !current) return;
    if (current && current.key(event)) event.preventDefault();
    else if (inButton && (event.key === "Enter" || event.key === " ")) return;
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("keyup", (event) => {
    if (window.bcdMiniGameOpen) event.stopImmediatePropagation();
  }, true);

  window.bcdMiniGames = { open, close, isOpen: () => Boolean(window.bcdMiniGameOpen) };
})();
