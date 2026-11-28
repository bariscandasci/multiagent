// Oyun Odası bilgisayarları: "BCD OS" + Tetris, Yılan, Neon Breakout.
// Oyunlar ayrı bir pencerede değil, doğrudan 3D masadaki çift monitörde oynanır: office.js bir
// canvas verir (2048 x 560; sol yarı sol monitör, sağ yarı sağ monitör), motor her karede bu
// canvas'a çizer ve office.js onu monitörlere doku olarak uygular. Açıkken klavye yalnız oyuna
// gider (3D hareket kilitli). ESC kapatır; "Kalk" (office.js aksiyon rozeti) kapatıp kaldırır.
(function () {
  const W = 2048;
  const H = 560;
  const L = { x: 0, y: 0, w: 1024, h: 560 }; // sol monitör: oyun alanı
  const R = { x: 1024, y: 0, w: 1024, h: 560 }; // sağ monitör: bilgi / menü
  const GOLD = "#d4af37";
  const CYAN = "#22d3ee";
  const PURPLE = "#a855f7";
  const GAMES = [
    { id: "tetris", name: "Tetris", desc: "Blokları yerleştir, satırları temizle." },
    { id: "snake", name: "Yılan", desc: "Yemi ye, büyü, kendine çarpma." },
    { id: "breakout", name: "Neon Breakout", desc: "Topu sektir, neon tuğlaları kır." },
  ];

  let canvas = null;
  let ctx = null;
  let raf = 0;
  let last = 0;
  let state = "menu";
  let selected = 0;
  let game = null;
  let options = {};
  const held = new Set();

  function best(id) {
    try { return Number(localStorage.getItem("bcd-" + id + "-best") || 0) || 0; } catch (error) { return 0; }
  }
  function saveBest(id, score) {
    if (score <= best(id)) return false;
    try { localStorage.setItem("bcd-" + id + "-best", String(score)); } catch (error) { /* depolama kapalı */ }
    return true;
  }

  // ---- Çizim yardımcıları ----
  function text(value, x, y, size, color, align, weight) {
    ctx.font = (weight || 700) + " " + size + "px Inter, 'Segoe UI', sans-serif";
    ctx.fillStyle = color || "#f2f3f5";
    ctx.textAlign = align || "left";
    ctx.textBaseline = "middle";
    ctx.fillText(value, x, y);
  }
  function panel(area, glow) {
    const g = ctx.createRadialGradient(area.x + area.w / 2, area.y, 40, area.x + area.w / 2, area.y + area.h / 2, area.w);
    g.addColorStop(0, glow || "rgba(168,85,247,0.16)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = "#07080c";
    ctx.fillRect(area.x, area.y, area.w, area.h);
    ctx.fillStyle = g;
    ctx.fillRect(area.x, area.y, area.w, area.h);
  }
  function block(x, y, size, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x + 1, y + 1, size - 2, size - 2);
    ctx.fillStyle = "rgba(255,255,255,0.2)";
    ctx.fillRect(x + 1, y + 1, size - 2, Math.max(3, size * 0.16));
  }
  function stats(rows, startY) {
    rows.forEach(([label, value, color], index) => {
      const y = startY + index * 58;
      text(label, R.x + 70, y, 30, "#8b8f9a", "left", 600);
      text(String(value), R.x + R.w - 70, y, 40, color || "#f3e3b3", "right", 800);
    });
  }
  function help(lines) {
    lines.forEach((line, index) => text(line, R.x + 70, R.h - 40 - (lines.length - 1 - index) * 34, 22, "#6b7080", "left", 500));
  }

  // ---- Menü ----
  function drawMenu() {
    panel(L, "rgba(212,175,55,0.14)");
    panel(R, "rgba(34,211,238,0.12)");
    text("BCD OS", L.x + 80, 80, 54, GOLD, "left", 900);
    text("Oyun Odası terminali", L.x + 80, 128, 26, "#8b8f9a", "left", 500);
    GAMES.forEach((item, index) => {
      const y = 210 + index * 100;
      const on = index === selected;
      ctx.fillStyle = on ? "rgba(212,175,55,0.16)" : "rgba(255,255,255,0.04)";
      ctx.fillRect(L.x + 60, y - 40, L.w - 120, 80);
      if (on) {
        ctx.fillStyle = GOLD;
        ctx.fillRect(L.x + 60, y - 40, 8, 80);
      }
      text((index + 1) + "  " + item.name, L.x + 96, y, 40, on ? "#fff" : "#c7c9d1", "left", 800);
      text("Rekor " + best(item.id), L.x + L.w - 90, y, 26, on ? CYAN : "#6b7080", "right", 700);
    });
    const item = GAMES[selected];
    text(item.name, R.x + 70, 110, 56, "#fff", "left", 900);
    text(item.desc, R.x + 70, 175, 30, "#b5bac1", "left", 500);
    text("En yüksek skor: " + best(item.id), R.x + 70, 240, 32, CYAN, "left", 700);
    help(["↑ / ↓ seç · Enter ya da 1-3 başlat", "ESC: bilgisayarı kapat"]);
  }

  function menuKey(event) {
    const k = event.key.toLowerCase();
    if (k === "arrowup" || k === "w") selected = (selected + GAMES.length - 1) % GAMES.length;
    else if (k === "arrowdown" || k === "s") selected = (selected + 1) % GAMES.length;
    else if (k === "enter" || k === " ") start(GAMES[selected].id);
    else if (["1", "2", "3"].includes(k)) start(GAMES[Number(k) - 1].id);
    else return false;
    return true;
  }

  function start(id) {
    selected = Math.max(0, GAMES.findIndex((item) => item.id === id));
    game = id === "tetris" ? tetris() : id === "snake" ? snake() : breakout();
    game.id = id;
    state = "game";
  }

  function drawOver() {
    ctx.fillStyle = "rgba(4,5,9,0.78)";
    ctx.fillRect(L.x, L.y, L.w, L.h);
    text("OYUN BİTTİ", L.x + L.w / 2, 170, 64, "#fff", "center", 900);
    text(String(game.score), L.x + L.w / 2, 270, 96, GOLD, "center", 900);
    text(game.record ? "Yeni rekor!" : "Rekor: " + best(game.id), L.x + L.w / 2, 350, 32, CYAN, "center", 700);
    text("Enter: Tekrar Oyna   ·   M: Oyun Seçimine Dön", L.x + L.w / 2, 450, 28, "#c7c9d1", "center", 600);
  }

  function finish() {
    game.over = true;
    game.record = saveBest(game.id, game.score);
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
  const COLORS = { I: CYAN, O: "#facc15", T: PURPLE, S: "#4ade80", Z: "#f87171", J: "#60a5fa", L: GOLD };

  function tetris() {
    const COLS = 10;
    const ROWS = 20;
    const CELL = 26;
    const ox = L.x + (L.w - COLS * CELL) / 2;
    const oy = L.y + (L.h - ROWS * CELL) / 2;
    const board = Array.from({ length: ROWS }, () => Array(COLS).fill(""));
    let bag = [];
    const next7 = () => {
      if (!bag.length) bag = Object.keys(SHAPES).sort(() => Math.random() - 0.5);
      return bag.pop();
    };
    const spawn = (type) => {
      const shape = SHAPES[type].map((row) => row.slice());
      return { type, shape, x: Math.floor((COLS - shape[0].length) / 2), y: type === "I" ? -1 : 0 };
    };
    const g = { score: 0, over: false, paused: false };
    let piece = spawn(next7());
    let upcoming = next7();
    let lines = 0;
    let level = 1;
    let acc = 0;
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
        g.score += [0, 100, 300, 500, 800][cleared] * level;
        lines += cleared;
        level = Math.floor(lines / 10) + 1;
      }
      piece = spawn(upcoming);
      upcoming = next7();
      acc = 0;
      if (collides(piece, 0, 0)) finish();
    }
    g.update = (dt) => {
      if (g.paused) return;
      acc += dt;
      if (acc >= interval()) {
        acc = 0;
        if (!collides(piece, 0, 1)) piece.y += 1;
        else lock();
      }
    };
    g.draw = () => {
      panel(L, "rgba(168,85,247,0.12)");
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(ox, oy, COLS * CELL, ROWS * CELL);
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.strokeRect(ox, oy, COLS * CELL, ROWS * CELL);
      board.forEach((row, y) => row.forEach((type, x) => { if (type) block(ox + x * CELL, oy + y * CELL, CELL, COLORS[type]); }));
      if (!g.over) {
        let ghost = 0;
        while (!collides(piece, 0, ghost + 1)) ghost += 1;
        ctx.globalAlpha = 0.22;
        piece.shape.forEach((row, y) => row.forEach((v, x) => { if (v) block(ox + (piece.x + x) * CELL, oy + (piece.y + y + ghost) * CELL, CELL, COLORS[piece.type]); }));
        ctx.globalAlpha = 1;
        piece.shape.forEach((row, y) => row.forEach((v, x) => { if (v && piece.y + y >= 0) block(ox + (piece.x + x) * CELL, oy + (piece.y + y) * CELL, CELL, COLORS[piece.type]); }));
      }
      if (g.paused) text("DURAKLATILDI  (P)", L.x + L.w / 2, L.h / 2, 44, "#fff", "center", 900);
      panel(R, "rgba(168,85,247,0.14)");
      text("TETRIS", R.x + 70, 70, 46, PURPLE, "left", 900);
      stats([["Skor", g.score], ["Satır", lines], ["Seviye", level], ["Rekor", best("tetris"), CYAN]], 150);
      text("Sonraki", R.x + 640, 150, 28, "#8b8f9a", "left", 600);
      const shape = SHAPES[upcoming];
      shape.forEach((row, y) => row.forEach((v, x) => { if (v) block(R.x + 640 + x * 34, 190 + y * 34, 34, COLORS[upcoming]); }));
      help(["← → hareket · ↑/W döndür · ↓ yumuşak düşür", "Boşluk hızlı düşür · P duraklat · ESC kapat"]);
    };
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === "p") { g.paused = !g.paused; return true; }
      if (g.paused) return false;
      if (k === "arrowleft" || k === "a") { if (!collides(piece, -1, 0)) piece.x -= 1; return true; }
      if (k === "arrowright" || k === "d") { if (!collides(piece, 1, 0)) piece.x += 1; return true; }
      if (k === "arrowdown" || k === "s") {
        if (!collides(piece, 0, 1)) { piece.y += 1; g.score += 1; } else lock();
        acc = 0;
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
        g.score += dist * 2;
        lock();
        return true;
      }
      return false;
    };
    return g;
  }

  // ---- Yılan ----
  function snake() {
    const COLS = 30;
    const ROWS = 16;
    const CELL = 32;
    const ox = L.x + (L.w - COLS * CELL) / 2;
    const oy = L.y + (L.h - ROWS * CELL) / 2;
    const g = { score: 0, over: false };
    let body = [{ x: 12, y: 8 }, { x: 11, y: 8 }, { x: 10, y: 8 }];
    let dir = { x: 1, y: 0 };
    const queue = [];
    let acc = 0;
    const place = () => {
      let spot;
      do spot = { x: Math.floor(Math.random() * COLS), y: Math.floor(Math.random() * ROWS) };
      while (body.some((part) => part.x === spot.x && part.y === spot.y));
      return spot;
    };
    let food = place();
    const step = () => Math.max(60, 125 - Math.floor(g.score / 5) * 5);
    function tick() {
      if (queue.length) dir = queue.shift();
      const head = { x: body[0].x + dir.x, y: body[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= COLS || head.y >= ROWS || body.some((part) => part.x === head.x && part.y === head.y)) {
        finish();
        return;
      }
      body.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        g.score += 1;
        food = place();
      } else {
        body.pop();
      }
    }
    g.update = (dt) => {
      acc += dt;
      while (!g.over && acc >= step()) {
        acc -= step();
        tick();
      }
    };
    g.draw = () => {
      panel(L, "rgba(212,175,55,0.1)");
      ctx.fillStyle = "#0b0d12";
      ctx.fillRect(ox, oy, COLS * CELL, ROWS * CELL);
      ctx.strokeStyle = "rgba(212,175,55,0.06)";
      for (let i = 1; i < COLS; i += 1) { ctx.beginPath(); ctx.moveTo(ox + i * CELL, oy); ctx.lineTo(ox + i * CELL, oy + ROWS * CELL); ctx.stroke(); }
      for (let i = 1; i < ROWS; i += 1) { ctx.beginPath(); ctx.moveTo(ox, oy + i * CELL); ctx.lineTo(ox + COLS * CELL, oy + i * CELL); ctx.stroke(); }
      ctx.shadowColor = CYAN;
      ctx.shadowBlur = 18;
      ctx.fillStyle = CYAN;
      ctx.beginPath();
      ctx.arc(ox + food.x * CELL + CELL / 2, oy + food.y * CELL + CELL / 2, CELL * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = GOLD;
      body.forEach((part, index) => {
        ctx.shadowBlur = index ? 8 : 20;
        ctx.fillStyle = index ? "rgba(212,175,55," + Math.max(0.45, 1 - index * 0.03) + ")" : "#ffe08a";
        ctx.fillRect(ox + part.x * CELL + 3, oy + part.y * CELL + 3, CELL - 6, CELL - 6);
      });
      ctx.shadowBlur = 0;
      panel(R, "rgba(212,175,55,0.14)");
      text("YILAN", R.x + 70, 70, 46, GOLD, "left", 900);
      stats([["Skor", g.score], ["Uzunluk", body.length], ["Rekor", best("snake"), CYAN]], 150);
      help(["Yön tuşları / WASD ile yönlendir", "ESC kapat"]);
    };
    g.key = (event) => {
      const map = { arrowup: [0, -1], w: [0, -1], arrowdown: [0, 1], s: [0, 1], arrowleft: [-1, 0], a: [-1, 0], arrowright: [1, 0], d: [1, 0] };
      const want = map[event.key.toLowerCase()];
      if (!want) return false;
      const prev = queue.length ? queue[queue.length - 1] : dir;
      if ((want[0] === -prev.x && want[1] === -prev.y) || (want[0] === prev.x && want[1] === prev.y)) return true;
      if (queue.length < 3) queue.push({ x: want[0], y: want[1] });
      return true;
    };
    return g;
  }

  // ---- Neon Breakout ----
  function breakout() {
    const ROW_COLORS = [PURPLE, "#ec4899", "#f97316", GOLD, "#4ade80", CYAN, "#60a5fa", "#c084fc"];
    const COLS = 12;
    const BW = 72;
    const BH = 24;
    const GAP = 8;
    const left = L.x + (L.w - (COLS * BW + (COLS - 1) * GAP)) / 2;
    const g = { score: 0, over: false };
    let lives = 3;
    let level = 1;
    let bricks = [];
    const paddle = { x: L.x + L.w / 2, w: 150, y: L.h - 44 };
    const ball = { x: 0, y: 0, vx: 0, vy: 0, r: 9, stuck: true };
    function layout() {
      bricks = [];
      const rows = Math.min(8, 4 + level);
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < COLS; c += 1) {
          // Üst sıralar ileri bölümlerde iki vuruşta kırılır.
          bricks.push({ x: left + c * (BW + GAP), y: 60 + r * (BH + GAP), hp: level > 1 && r < level - 1 ? 2 : 1, color: ROW_COLORS[r % ROW_COLORS.length], value: (rows - r) * 10 });
        }
      }
      reset();
    }
    function reset() {
      ball.stuck = true;
      ball.vx = 0;
      ball.vy = 0;
    }
    function launch() {
      if (!ball.stuck) return;
      const speed = 420 + level * 45;
      const angle = (Math.random() * 0.8 - 0.4);
      ball.vx = Math.sin(angle) * speed;
      ball.vy = -Math.cos(angle) * speed;
      ball.stuck = false;
    }
    g.update = (dt) => {
      const s = dt / 1000;
      const move = 720 * s;
      if (held.has("arrowleft") || held.has("a")) paddle.x -= move;
      if (held.has("arrowright") || held.has("d")) paddle.x += move;
      paddle.x = Math.max(L.x + paddle.w / 2 + 10, Math.min(L.x + L.w - paddle.w / 2 - 10, paddle.x));
      if (ball.stuck) {
        ball.x = paddle.x;
        ball.y = paddle.y - ball.r - 2;
        return;
      }
      // Alt adımlar: hızlı topta tuğlaların içinden geçmesin.
      const steps = Math.ceil(Math.hypot(ball.vx, ball.vy) * s / 6);
      for (let i = 0; i < steps; i += 1) {
        ball.x += ball.vx * s / steps;
        ball.y += ball.vy * s / steps;
        if (ball.x < L.x + ball.r) { ball.x = L.x + ball.r; ball.vx = Math.abs(ball.vx); }
        if (ball.x > L.x + L.w - ball.r) { ball.x = L.x + L.w - ball.r; ball.vx = -Math.abs(ball.vx); }
        if (ball.y < ball.r) { ball.y = ball.r; ball.vy = Math.abs(ball.vy); }
        if (ball.vy > 0 && ball.y + ball.r >= paddle.y && ball.y + ball.r <= paddle.y + 16 && Math.abs(ball.x - paddle.x) <= paddle.w / 2 + ball.r) {
          // Rakette çarpma noktasına göre açı.
          const hit = (ball.x - paddle.x) / (paddle.w / 2);
          const speed = Math.hypot(ball.vx, ball.vy) * 1.01;
          ball.vx = Math.sin(hit * 1.05) * speed;
          ball.vy = -Math.abs(Math.cos(hit * 1.05) * speed);
          ball.y = paddle.y - ball.r;
        }
        const brick = bricks.find((b) => b.hp > 0 && ball.x + ball.r > b.x && ball.x - ball.r < b.x + BW && ball.y + ball.r > b.y && ball.y - ball.r < b.y + BH);
        if (brick) {
          const overlapX = Math.min(ball.x + ball.r - brick.x, brick.x + BW - (ball.x - ball.r));
          const overlapY = Math.min(ball.y + ball.r - brick.y, brick.y + BH - (ball.y - ball.r));
          if (overlapX < overlapY) ball.vx = -ball.vx;
          else ball.vy = -ball.vy;
          brick.hp -= 1;
          if (brick.hp <= 0) g.score += brick.value;
          break;
        }
        if (ball.y > L.h + 20) {
          lives -= 1;
          if (lives <= 0) { finish(); return; }
          reset();
          return;
        }
      }
      if (!bricks.some((b) => b.hp > 0)) {
        level += 1;
        g.score += 250;
        layout();
      }
    };
    g.draw = () => {
      panel(L, "rgba(34,211,238,0.1)");
      bricks.forEach((b) => {
        if (b.hp <= 0) return;
        ctx.shadowColor = b.color;
        ctx.shadowBlur = 12;
        ctx.fillStyle = b.color;
        ctx.globalAlpha = b.hp > 1 ? 1 : 0.85;
        ctx.fillRect(b.x, b.y, BW, BH);
        if (b.hp > 1) {
          ctx.strokeStyle = "#fff";
          ctx.lineWidth = 2;
          ctx.strokeRect(b.x + 3, b.y + 3, BW - 6, BH - 6);
        }
      });
      ctx.globalAlpha = 1;
      ctx.shadowColor = GOLD;
      ctx.shadowBlur = 18;
      ctx.fillStyle = GOLD;
      ctx.fillRect(paddle.x - paddle.w / 2, paddle.y, paddle.w, 14);
      ctx.shadowColor = "#fff";
      ctx.fillStyle = "#fff8dc";
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, ball.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      if (ball.stuck && !g.over) text("Boşluk: topu fırlat", L.x + L.w / 2, L.h / 2 + 60, 34, "#c7c9d1", "center", 700);
      panel(R, "rgba(34,211,238,0.14)");
      text("NEON BREAKOUT", R.x + 70, 70, 46, CYAN, "left", 900);
      stats([["Skor", g.score], ["Bölüm", level], ["Can", "●".repeat(Math.max(0, lives)) || "-", "#f87171"], ["Rekor", best("breakout"), CYAN]], 150);
      help(["A / D ya da ← → raketi kaydır", "Boşluk fırlat · ESC kapat"]);
    };
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === " ") { launch(); return true; }
      return ["arrowleft", "arrowright", "a", "d"].includes(k);
    };
    layout();
    return g;
  }

  // ---- Döngü ----
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(250, now - (last || now));
    last = now;
    if (state === "game" && game && !game.over) game.update(dt);
    if (state === "menu") drawMenu();
    else if (game) {
      game.draw();
      if (game.over) drawOver();
    }
    if (typeof options.onFrame === "function") options.onFrame();
  }

  function open(opts) {
    options = opts || {};
    canvas = options.canvas;
    if (!canvas) return;
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext("2d");
    state = "menu";
    game = null;
    held.clear();
    window.bcdMiniGameOpen = true;
    last = 0;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(frame);
  }

  function close(stand) {
    if (!window.bcdMiniGameOpen) return;
    window.bcdMiniGameOpen = false;
    cancelAnimationFrame(raf);
    held.clear();
    game = null;
    state = "menu";
    const done = options;
    options = {};
    if (typeof done.onClose === "function") done.onClose();
    if (stand && typeof done.onStand === "function") done.onStand();
  }

  // Açıkken bütün tuşlar burada yakalanır: 3D oda hareket / kamera kısayolları çalışmaz.
  window.addEventListener("keydown", (event) => {
    if (!window.bcdMiniGameOpen) return;
    const tag = event.target && event.target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    event.stopImmediatePropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close(false);
      return;
    }
    held.add(event.key.toLowerCase());
    let used = false;
    if (state === "menu") used = menuKey(event);
    else if (game && game.over) {
      const k = event.key.toLowerCase();
      if (k === "enter" || k === " ") { start(game.id); used = true; }
      else if (k === "m" || k === "backspace") { state = "menu"; game = null; used = true; }
    } else if (game) used = game.key(event);
    if (used || ["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(event.key.toLowerCase())) event.preventDefault();
  }, true);
  window.addEventListener("keyup", (event) => {
    if (!window.bcdMiniGameOpen) return;
    held.delete(event.key.toLowerCase());
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener("blur", () => held.clear());

  window.bcdMiniGames = { open, close, isOpen: () => Boolean(window.bcdMiniGameOpen), size: { width: W, height: H } };
})();
