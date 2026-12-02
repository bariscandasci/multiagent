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
    { id: "tetris", name: "Tetris", desc: "Blokları yerleştir, satırları temizle.", icon: "🧱", color: "#a855f7", controls: ["← → hareket · ↑ döndür", "↓ yumuşak · Boşluk hızlı düşür"] },
    { id: "snake", name: "Yılan", desc: "Yemi ye, büyü, kendine çarpma.", icon: "🐍", color: "#22c55e", controls: ["WASD / Ok tuşları ile yön ver"] },
    { id: "breakout", name: "Neon Breakout", desc: "Topu sektir, neon tuğlaları kır.", icon: "🔆", color: "#22d3ee", controls: ["← → / A D raket · Boşluk fırlat"] },
  ];
  // Ek oyunlar modules/minigames_pack.js ile register() üzerinden eklenir.
  const REG = {};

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

  // ---- Hafif Web Audio 8-bit ses efektleri (harici dosya yok; N tuşu sesi açar / kapatır) ----
  let audioCtx = null;
  let muted = false;
  try { muted = localStorage.getItem("bcd-minigame-mute") === "1"; } catch (error) { muted = false; }
  const TONES = {
    jump: [["square", 330, 660, 0.13, 0.05]],
    coin: [["square", 988, 988, 0.06, 0.05], ["square", 1319, 1319, 0.12, 0.05]],
    hit: [["sawtooth", 220, 60, 0.22, 0.07]],
    stomp: [["square", 200, 90, 0.1, 0.06]],
    power: [["square", 392, 392, 0.07, 0.05], ["square", 523, 523, 0.07, 0.05], ["square", 784, 784, 0.12, 0.05]],
    win: [["square", 523, 523, 0.1, 0.05], ["square", 659, 659, 0.1, 0.05], ["square", 784, 784, 0.1, 0.05], ["square", 1047, 1047, 0.25, 0.05]],
    shoot: [["square", 880, 220, 0.09, 0.035]],
    bounce: [["triangle", 260, 330, 0.07, 0.07]],
    die: [["sawtooth", 440, 110, 0.5, 0.06]],
    eat: [["square", 520, 620, 0.04, 0.03]],
    blip: [["square", 600, 600, 0.04, 0.03]],
  };
  function sfx(name) {
    if (muted) return;
    try {
      if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") audioCtx.resume();
      let when = audioCtx.currentTime;
      (TONES[name] || []).forEach(([type, from, to, length, gain]) => {
        const osc = audioCtx.createOscillator();
        const amp = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(from, when);
        osc.frequency.exponentialRampToValueAtTime(Math.max(30, to), when + length);
        amp.gain.setValueAtTime(gain, when);
        amp.gain.exponentialRampToValueAtTime(0.0001, when + length);
        osc.connect(amp).connect(audioCtx.destination);
        osc.start(when);
        osc.stop(when + length + 0.02);
        when += length * 0.9;
      });
    } catch (error) { /* ses desteklenmiyor */ }
  }
  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem("bcd-minigame-mute", muted ? "1" : "0"); } catch (error) { /* yok */ }
    if (!muted) sfx("blip");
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

  // ---- Menü: oyun kütüphanesi (sol: kaydırmalı liste, sağ: seçili oyunun kartı) ----
  const MENU_ROWS = 7;
  function drawMenu(view) {
    const sel = view ? view.selected : selected;
    const bests = view ? view.bests : GAMES.map((item) => best(item.id));
    panel(L, "rgba(212,175,55,0.14)");
    panel(R, "rgba(34,211,238,0.12)");
    text("BCD OS", L.x + 70, 52, 44, GOLD, "left", 900);
    text("Oyun Kütüphanesi · " + GAMES.length + " oyun", L.x + 70, 94, 22, "#8b8f9a", "left", 500);
    const top = Math.max(0, Math.min(Math.max(0, GAMES.length - MENU_ROWS), sel - 3));
    for (let row = 0; row < MENU_ROWS && top + row < GAMES.length; row += 1) {
      const index = top + row;
      const item = GAMES[index];
      const y = 150 + row * 56;
      const on = index === sel;
      ctx.fillStyle = on ? "rgba(212,175,55,0.16)" : "rgba(255,255,255,0.04)";
      ctx.fillRect(L.x + 50, y - 24, L.w - 100, 50);
      if (on) { ctx.fillStyle = GOLD; ctx.fillRect(L.x + 50, y - 24, 7, 50); }
      text(item.icon || "🎮", L.x + 90, y + 1, 28, "#fff", "center", 400);
      text((index + 1) + "  " + item.name, L.x + 122, y + 1, 30, on ? "#fff" : "#c7c9d1", "left", 800);
      text("Rekor " + (bests[index] || 0), L.x + L.w - 76, y + 1, 22, on ? CYAN : "#6b7080", "right", 700);
    }
    if (top > 0) text("▲", L.x + L.w / 2, 128, 16, "#6b7080", "center", 700);
    if (top + MENU_ROWS < GAMES.length) text("▼", L.x + L.w / 2, 150 + MENU_ROWS * 56 - 14, 16, "#6b7080", "center", 700);
    const item = GAMES[sel] || GAMES[0];
    // Kart: kapak ikonu, ad, açıklama, kontroller, rekor, Oyna düğmesi
    ctx.fillStyle = item.color || PURPLE;
    ctx.globalAlpha = 0.22;
    ctx.fillRect(R.x + 60, 40, 150, 150);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = item.color || PURPLE;
    ctx.lineWidth = 4;
    ctx.strokeRect(R.x + 60, 40, 150, 150);
    text(item.icon || "🎮", R.x + 135, 116, 84, "#fff", "center", 400);
    text(item.name, R.x + 240, 78, 46, "#fff", "left", 900);
    text(item.desc, R.x + 240, 130, 22, "#b5bac1", "left", 500);
    text("En yüksek skor: " + (bests[sel] || 0), R.x + 240, 170, 26, CYAN, "left", 700);
    (item.controls || []).slice(0, 3).forEach((line, index) => text(line, R.x + 70, 232 + index * 34, 24, "#e4e6eb", "left", 600));
    ctx.fillStyle = GOLD;
    ctx.fillRect(R.x + 70, 350, 250, 62);
    text("Enter  ▶  Oyna", R.x + 195, 382, 28, "#1a1405", "center", 900);
    text("Ses: " + (muted ? "kapalı" : "açık") + "  (N)", R.x + 350, 382, 24, muted ? "#f87171" : "#4ade80", "left", 700);
    help(["↑ / ↓ seç · Enter ya da 1-" + Math.min(9, GAMES.length) + " başlat", "Oyun içinde: Tab = kütüphane · N = ses · ESC = kapat"]);
  }

  function menuKey(event) {
    const k = event.key.toLowerCase();
    if (k === "arrowup" || k === "w") selected = (selected + GAMES.length - 1) % GAMES.length;
    else if (k === "arrowdown" || k === "s") selected = (selected + 1) % GAMES.length;
    else if (k === "enter" || k === " ") start(GAMES[selected].id);
    else if (/^[1-9]$/.test(k) && GAMES[Number(k) - 1]) start(GAMES[Number(k) - 1].id);
    else return false;
    sfx("blip");
    return true;
  }

  function start(id) {
    selected = Math.max(0, GAMES.findIndex((item) => item.id === id));
    const def = REG[id];
    game = def ? def.make(env) : id === "tetris" ? tetris() : id === "snake" ? snake() : breakout();
    game.id = id;
    state = "game";
  }

  function drawOver(g) {
    ctx.fillStyle = "rgba(4,5,9,0.78)";
    ctx.fillRect(L.x, L.y, L.w, L.h);
    text("OYUN BİTTİ", L.x + L.w / 2, 170, 64, "#fff", "center", 900);
    text(String(g.score), L.x + L.w / 2, 270, 96, GOLD, "center", 900);
    text(g.record ? "Yeni rekor!" : "Rekor: " + g.best, L.x + L.w / 2, 350, 32, CYAN, "center", 700);
    text("Enter: Tekrar Oyna   ·   M: Oyun Seçimine Dön", L.x + L.w / 2, 450, 28, "#c7c9d1", "center", 600);
  }

  function finish() {
    game.over = true;
    game.record = saveBest(game.id, game.score);
    game.best = best(game.id);
    sfx(game.record ? "win" : "die");
    // Rekor: oda sohbetine / bildirime kısa skor duyurusu (office.js verir).
    if (game.record && game.score >= 10 && typeof options.onRecord === "function") {
      const item = GAMES.find((entry) => entry.id === game.id);
      options.onRecord({ id: game.id, name: item ? item.name : game.id, score: game.score });
    }
  }

  // Ek oyunların kullandığı ortak araçlar.
  const env = {
    held, W, H, L, R, GOLD, CYAN, PURPLE, text, panel, block, stats, help, best,
    c: () => ctx,
    finish: () => finish(),
    sfx,
  };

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

  const T_COLS = 10;
  const T_ROWS = 20;
  const T_CELL = 26;
  function tetrisCollides(board, p, dx, dy, shape) {
    return (shape || p.shape).some((row, y) => row.some((v, x) => {
      if (!v) return false;
      const nx = p.x + x + dx;
      const ny = p.y + y + dy;
      return nx < 0 || nx >= T_COLS || ny >= T_ROWS || (ny >= 0 && board[ny][nx]);
    }));
  }
  function drawTetris(g) {
    const ox = L.x + (L.w - T_COLS * T_CELL) / 2;
    const oy = L.y + (L.h - T_ROWS * T_CELL) / 2;
    panel(L, "rgba(168,85,247,0.12)");
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(ox, oy, T_COLS * T_CELL, T_ROWS * T_CELL);
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    ctx.strokeRect(ox, oy, T_COLS * T_CELL, T_ROWS * T_CELL);
    g.board.forEach((row, y) => row.forEach((type, x) => { if (type) block(ox + x * T_CELL, oy + y * T_CELL, T_CELL, COLORS[type]); }));
    const piece = g.piece;
    if (!g.over && piece) {
      let ghost = 0;
      while (!tetrisCollides(g.board, piece, 0, ghost + 1)) ghost += 1;
      ctx.globalAlpha = 0.22;
      piece.shape.forEach((row, y) => row.forEach((v, x) => { if (v) block(ox + (piece.x + x) * T_CELL, oy + (piece.y + y + ghost) * T_CELL, T_CELL, COLORS[piece.type]); }));
      ctx.globalAlpha = 1;
      piece.shape.forEach((row, y) => row.forEach((v, x) => { if (v && piece.y + y >= 0) block(ox + (piece.x + x) * T_CELL, oy + (piece.y + y) * T_CELL, T_CELL, COLORS[piece.type]); }));
    }
    if (g.paused) text("DURAKLATILDI  (P)", L.x + L.w / 2, L.h / 2, 44, "#fff", "center", 900);
    panel(R, "rgba(168,85,247,0.14)");
    text("TETRIS", R.x + 70, 70, 46, PURPLE, "left", 900);
    stats([["Skor", g.score], ["Satır", g.lines], ["Seviye", g.level], ["Rekor", g.best, CYAN]], 150);
    text("Sonraki", R.x + 640, 150, 28, "#8b8f9a", "left", 600);
    const shape = SHAPES[g.upcoming] || [];
    shape.forEach((row, y) => row.forEach((v, x) => { if (v) block(R.x + 640 + x * 34, 190 + y * 34, 34, COLORS[g.upcoming]); }));
    help(["← → hareket · ↑/W döndür · ↓ yumuşak düşür", "Boşluk hızlı düşür · P duraklat · ESC kapat"]);
  }

  function tetris() {
    const COLS = T_COLS;
    const ROWS = T_ROWS;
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
    // Oyun durumu tek nesnede (g): izleyicilere aynen yayınlanır ve aynı çizimle çizilir.
    const g = { score: 0, over: false, paused: false, board, piece: spawn(next7()), upcoming: next7(), lines: 0, level: 1, best: best("tetris") };
    let acc = 0;
    const collides = (p, dx, dy, shape) => tetrisCollides(board, p, dx, dy, shape);
    const rotate = (shape) => shape[0].map((_, x) => shape.map((row) => row[x]).reverse());
    const interval = () => Math.max(80, 900 * Math.pow(0.82, g.level - 1));
    function lock() {
      const piece = g.piece;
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
        g.score += [0, 100, 300, 500, 800][cleared] * g.level;
        g.lines += cleared;
        g.level = Math.floor(g.lines / 10) + 1;
      }
      g.piece = spawn(g.upcoming);
      g.upcoming = next7();
      acc = 0;
      if (collides(g.piece, 0, 0)) finish();
    }
    g.update = (dt) => {
      if (g.paused) return;
      acc += dt;
      if (acc >= interval()) {
        acc = 0;
        if (!collides(g.piece, 0, 1)) g.piece.y += 1;
        else lock();
      }
    };
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === "p") { g.paused = !g.paused; return true; }
      if (g.paused) return false;
      const piece = g.piece;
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
  const S_COLS = 30;
  const S_ROWS = 16;
  const S_CELL = 32;
  function drawSnake(g) {
    const ox = L.x + (L.w - S_COLS * S_CELL) / 2;
    const oy = L.y + (L.h - S_ROWS * S_CELL) / 2;
    panel(L, "rgba(212,175,55,0.1)");
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(ox, oy, S_COLS * S_CELL, S_ROWS * S_CELL);
    ctx.strokeStyle = "rgba(212,175,55,0.06)";
    for (let i = 1; i < S_COLS; i += 1) { ctx.beginPath(); ctx.moveTo(ox + i * S_CELL, oy); ctx.lineTo(ox + i * S_CELL, oy + S_ROWS * S_CELL); ctx.stroke(); }
    for (let i = 1; i < S_ROWS; i += 1) { ctx.beginPath(); ctx.moveTo(ox, oy + i * S_CELL); ctx.lineTo(ox + S_COLS * S_CELL, oy + i * S_CELL); ctx.stroke(); }
    ctx.shadowColor = CYAN;
    ctx.shadowBlur = 18;
    ctx.fillStyle = CYAN;
    ctx.beginPath();
    ctx.arc(ox + g.food.x * S_CELL + S_CELL / 2, oy + g.food.y * S_CELL + S_CELL / 2, S_CELL * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = GOLD;
    g.body.forEach((part, index) => {
      ctx.shadowBlur = index ? 8 : 20;
      ctx.fillStyle = index ? "rgba(212,175,55," + Math.max(0.45, 1 - index * 0.03) + ")" : "#ffe08a";
      ctx.fillRect(ox + part.x * S_CELL + 3, oy + part.y * S_CELL + 3, S_CELL - 6, S_CELL - 6);
    });
    ctx.shadowBlur = 0;
    panel(R, "rgba(212,175,55,0.14)");
    text("YILAN", R.x + 70, 70, 46, GOLD, "left", 900);
    stats([["Skor", g.score], ["Uzunluk", g.body.length], ["Rekor", g.best, CYAN]], 150);
    help(["Yön tuşları / WASD ile yönlendir", "ESC kapat"]);
  }

  function snake() {
    const g = { score: 0, over: false, body: [{ x: 12, y: 8 }, { x: 11, y: 8 }, { x: 10, y: 8 }], food: null, best: best("snake") };
    let dir = { x: 1, y: 0 };
    const queue = [];
    let acc = 0;
    const place = () => {
      let spot;
      do spot = { x: Math.floor(Math.random() * S_COLS), y: Math.floor(Math.random() * S_ROWS) };
      while (g.body.some((part) => part.x === spot.x && part.y === spot.y));
      return spot;
    };
    g.food = place();
    const step = () => Math.max(60, 125 - Math.floor(g.score / 5) * 5);
    function tick() {
      if (queue.length) dir = queue.shift();
      const head = { x: g.body[0].x + dir.x, y: g.body[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= S_COLS || head.y >= S_ROWS || g.body.some((part) => part.x === head.x && part.y === head.y)) {
        finish();
        return;
      }
      g.body.unshift(head);
      if (head.x === g.food.x && head.y === g.food.y) {
        g.score += 1;
        g.food = place();
      } else {
        g.body.pop();
      }
    }
    g.update = (dt) => {
      acc += dt;
      while (!g.over && acc >= step()) {
        acc -= step();
        tick();
      }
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
  const ROW_COLORS = [PURPLE, "#ec4899", "#f97316", GOLD, "#4ade80", CYAN, "#60a5fa", "#c084fc"];
  const B_COLS = 12;
  const BW = 72;
  const BH = 24;
  const GAP = 8;
  const B_LEFT = L.x + (L.w - (B_COLS * BW + (B_COLS - 1) * GAP)) / 2;
  const brickX = (index) => B_LEFT + (index % B_COLS) * (BW + GAP);
  const brickY = (index) => 60 + Math.floor(index / B_COLS) * (BH + GAP);
  const PADDLE_W = 150;
  const PADDLE_Y = L.h - 44;
  const BALL_R = 9;

  function drawBreakout(g) {
    panel(L, "rgba(34,211,238,0.1)");
    g.hp.forEach((hp, index) => {
      if (hp <= 0) return;
      const color = ROW_COLORS[Math.floor(index / B_COLS) % ROW_COLORS.length];
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.fillStyle = color;
      ctx.globalAlpha = hp > 1 ? 1 : 0.85;
      ctx.fillRect(brickX(index), brickY(index), BW, BH);
      if (hp > 1) {
        ctx.strokeStyle = "#fff";
        ctx.lineWidth = 2;
        ctx.strokeRect(brickX(index) + 3, brickY(index) + 3, BW - 6, BH - 6);
      }
    });
    ctx.globalAlpha = 1;
    ctx.shadowColor = GOLD;
    ctx.shadowBlur = 18;
    ctx.fillStyle = GOLD;
    ctx.fillRect(g.px - PADDLE_W / 2, PADDLE_Y, PADDLE_W, 14);
    ctx.shadowColor = "#fff";
    ctx.fillStyle = "#fff8dc";
    ctx.beginPath();
    ctx.arc(g.bx, g.by, BALL_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    if (g.stuck && !g.over) text("Boşluk: topu fırlat", L.x + L.w / 2, L.h / 2 + 60, 34, "#c7c9d1", "center", 700);
    panel(R, "rgba(34,211,238,0.14)");
    text("NEON BREAKOUT", R.x + 70, 70, 46, CYAN, "left", 900);
    stats([["Skor", g.score], ["Bölüm", g.level], ["Can", "●".repeat(Math.max(0, g.lives)) || "-", "#f87171"], ["Rekor", g.best, CYAN]], 150);
    help(["A / D ya da ← → raketi kaydır", "Boşluk fırlat · ESC kapat"]);
  }

  function breakout() {
    const g = { score: 0, over: false, lives: 3, level: 1, hp: [], px: L.x + L.w / 2, bx: 0, by: 0, stuck: true, best: best("breakout") };
    const ball = { vx: 0, vy: 0 };
    function layout() {
      const rows = Math.min(8, 4 + g.level);
      g.hp = [];
      for (let r = 0; r < rows; r += 1) {
        // Üst sıralar ileri bölümlerde iki vuruşta kırılır.
        for (let c = 0; c < B_COLS; c += 1) g.hp.push(g.level > 1 && r < g.level - 1 ? 2 : 1);
      }
      g.stuck = true;
    }
    function launch() {
      if (!g.stuck) return;
      const speed = 420 + g.level * 45;
      const angle = Math.random() * 0.8 - 0.4;
      ball.vx = Math.sin(angle) * speed;
      ball.vy = -Math.cos(angle) * speed;
      g.stuck = false;
    }
    g.update = (dt) => {
      const s = dt / 1000;
      const move = 720 * s;
      if (held.has("arrowleft") || held.has("a")) g.px -= move;
      if (held.has("arrowright") || held.has("d")) g.px += move;
      g.px = Math.max(L.x + PADDLE_W / 2 + 10, Math.min(L.x + L.w - PADDLE_W / 2 - 10, g.px));
      if (g.stuck) {
        g.bx = g.px;
        g.by = PADDLE_Y - BALL_R - 2;
        return;
      }
      const rows = g.hp.length / B_COLS;
      const steps = Math.ceil(Math.hypot(ball.vx, ball.vy) * s / 6);
      for (let i = 0; i < steps; i += 1) {
        g.bx += ball.vx * s / steps;
        g.by += ball.vy * s / steps;
        if (g.bx < L.x + BALL_R) { g.bx = L.x + BALL_R; ball.vx = Math.abs(ball.vx); }
        if (g.bx > L.x + L.w - BALL_R) { g.bx = L.x + L.w - BALL_R; ball.vx = -Math.abs(ball.vx); }
        if (g.by < BALL_R) { g.by = BALL_R; ball.vy = Math.abs(ball.vy); }
        if (ball.vy > 0 && g.by + BALL_R >= PADDLE_Y && g.by + BALL_R <= PADDLE_Y + 16 && Math.abs(g.bx - g.px) <= PADDLE_W / 2 + BALL_R) {
          const hit = (g.bx - g.px) / (PADDLE_W / 2);
          const speed = Math.hypot(ball.vx, ball.vy) * 1.01;
          ball.vx = Math.sin(hit * 1.05) * speed;
          ball.vy = -Math.abs(Math.cos(hit * 1.05) * speed);
          g.by = PADDLE_Y - BALL_R;
        }
        const index = g.hp.findIndex((hp, n) => hp > 0 && g.bx + BALL_R > brickX(n) && g.bx - BALL_R < brickX(n) + BW && g.by + BALL_R > brickY(n) && g.by - BALL_R < brickY(n) + BH);
        if (index >= 0) {
          const x = brickX(index);
          const y = brickY(index);
          const overlapX = Math.min(g.bx + BALL_R - x, x + BW - (g.bx - BALL_R));
          const overlapY = Math.min(g.by + BALL_R - y, y + BH - (g.by - BALL_R));
          if (overlapX < overlapY) ball.vx = -ball.vx;
          else ball.vy = -ball.vy;
          g.hp[index] -= 1;
          if (g.hp[index] <= 0) g.score += (rows - Math.floor(index / B_COLS)) * 10;
          break;
        }
        if (g.by > L.h + 20) {
          g.lives -= 1;
          if (g.lives <= 0) { finish(); return; }
          g.stuck = true;
          return;
        }
      }
      if (!g.hp.some((hp) => hp > 0)) {
        g.level += 1;
        g.score += 250;
        layout();
      }
    };
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === " ") { launch(); return true; }
      return ["arrowleft", "arrowright", "a", "d"].includes(k);
    };
    layout();
    return g;
  }

  const DRAW = { tetris: drawTetris, snake: drawSnake, breakout: drawBreakout };
  // Yayına giden alanlar (fonksiyonlar ve iç sayaçlar hariç).
  const SNAP = {
    tetris: ["score", "over", "paused", "board", "piece", "upcoming", "lines", "level", "best", "record"],
    snake: ["score", "over", "body", "food", "best", "record"],
    breakout: ["score", "over", "lives", "level", "hp", "px", "bx", "by", "stuck", "best", "record"],
  };

  function register(def) {
    if (REG[def.id]) return;
    REG[def.id] = def;
    GAMES.push({ id: def.id, name: def.name, desc: def.desc, icon: def.icon, color: def.color, controls: def.controls });
    DRAW[def.id] = (g) => def.draw(g, env);
    SNAP[def.id] = def.fields.concat(["score", "over", "best", "record"]);
  }

  function render(view) {
    if (!view || view.screen === "menu") drawMenu(view && view.screen === "menu" ? view : null);
    else if (DRAW[view.game] && view.state) {
      DRAW[view.game](view.state);
      if (view.state.over) drawOver(view.state);
    }
  }

  // Şu anki ekranın yayınlanabilir hâli (izleyiciler aynı çizimle çizer).
  function snapshot() {
    if (state === "menu" || !game) return { screen: "menu", selected, bests: GAMES.map((item) => best(item.id)) };
    const out = {};
    SNAP[game.id].forEach((key) => { out[key] = game[key]; });
    return { screen: "game", game: game.id, state: out };
  }

  // ---- Döngü ----
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(250, now - (last || now));
    last = now;
    if (state === "game" && game && !game.over) game.update(dt);
    render(state === "menu" || !game ? null : { screen: "game", game: game.id, state: game });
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
    if (options.game && (REG[options.game] || GAMES.some((item) => item.id === options.game))) start(options.game);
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
    const lower = event.key.toLowerCase();
    if (lower === "n") { event.preventDefault(); toggleMute(); return; }
    if (lower === "tab") { event.preventDefault(); state = "menu"; game = null; held.clear(); return; }
    held.add(lower);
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

  // İzleyici: başka birinin oyununu verilen canvas'a çizer (oyunu çalıştırmaz).
  function renderRemote(target, view) {
    if (!target) return;
    if (target.width !== W) target.width = W;
    if (target.height !== H) target.height = H;
    const own = ctx;
    ctx = target.getContext("2d");
    try {
      render(view);
    } finally {
      ctx = own;
    }
  }

  window.bcdMiniGames = { register, open, close, snapshot, renderRemote, isOpen: () => Boolean(window.bcdMiniGameOpen), size: { width: W, height: H } };
})();
