// BCD Oyun Kütüphanesi eklentisi: Super Plumber, Red Bounce, Pac-Maze, Retro Space Shooter, Brick Breaker.
// Saf canvas 2D, harici kütüphane yok. minigames.js motoruna register() ile bağlanır; motor sesleri (Web Audio),
// rekor kaydı ve yayın (snapshot alanları küçük tutulur) sağlar. Süreler ms, çizim koordinatları 1024x560 sol alan.
(function () {
  "use strict";
  const M = window.bcdMiniGames;
  if (!M || !M.register) return;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const down = (env, ...keys) => keys.some((k) => env.held.has(k));
  const VW = 1024;
  const VH = 560;

  function hud(env, c, items) {
    c.fillStyle = "rgba(0,0,0,0.45)";
    c.fillRect(0, 0, VW, 34);
    items.forEach(([label, value, x], index) => {
      env.text(label, x, 17, 15, "#9aa0ad", "left", 600);
      env.text(String(value), x + 8 + label.length * 9, 17, 20, "#f6e7b4", "left", 800);
    });
  }

  // =====================================================================================
  // 1) SUPER PLUMBER — yan kaydırmalı platform, 3 bölüm (Çayır, Yeraltı, Kale)
  // =====================================================================================
  const T = 32;
  const ROWS = 17;
  function grid(w) { return Array.from({ length: ROWS }, () => Array(w).fill(" ")); }
  function put(m, x, y, ch) { if (m[y] && x >= 0 && x < m[0].length) m[y][x] = ch; }
  function ground(m, x0, x1, h, ch) { for (let x = x0; x < x1; x += 1) for (let y = ROWS - h; y < ROWS; y += 1) put(m, x, y, ch || "#"); }
  function pipe(m, x, h, floor) {
    const top = floor - h;
    put(m, x, top, "["); put(m, x + 1, top, "]");
    for (let y = top + 1; y < floor; y += 1) { put(m, x, y, "("); put(m, x + 1, y, ")"); }
  }
  function row(m, x0, y, n, ch) { for (let i = 0; i < n; i += 1) put(m, x0 + i, y, ch); }
  function stairs(m, x, n, floor, ch) { for (let i = 0; i < n; i += 1) for (let j = 0; j <= i; j += 1) put(m, x + i, floor - 1 - j, ch || "S"); }

  const PLUMBER_LEVELS = [];
  function level(name, theme, w, build) {
    const m = grid(w);
    const spec = { coins: [], enemies: [], start: [2, 13], flag: w - 6 };
    build(m, spec);
    PLUMBER_LEVELS.push({ name, theme, w, m, ...spec });
  }
  // Bölüm 1: Çayır
  level("1-1 Çayır", "sky", 130, (m, s) => {
    ground(m, 0, 30, 2); ground(m, 33, 58, 2); ground(m, 61, 88, 2); ground(m, 91, 130, 2);
    put(m, 14, 11, "Q"); row(m, 18, 11, 5, "B"); put(m, 20, 11, "U"); put(m, 21, 11, "Q"); put(m, 20, 7, "Q");
    pipe(m, 26, 2, 15); pipe(m, 44, 3, 15); pipe(m, 52, 4, 15);
    row(m, 38, 11, 3, "B"); put(m, 39, 11, "Q"); row(m, 64, 11, 4, "B"); put(m, 66, 11, "U"); row(m, 70, 8, 5, "B");
    pipe(m, 80, 2, 15); row(m, 96, 11, 6, "B"); put(m, 99, 11, "Q");
    stairs(m, 108, 6, 15); pipe(m, 118, 2, 15);
    [[15, 9], [16, 9], [24, 12], [31, 11], [32, 10], [47, 8], [48, 8], [49, 8], [72, 6], [73, 6], [74, 6], [86, 12], [100, 9], [101, 9], [102, 9]].forEach((p) => s.coins.push(p));
    [[22, 14, "g"], [36, 14, "g"], [47, 14, "k"], [66, 14, "g"], [70, 14, "g"], [76, 14, "k"], [96, 14, "g"], [100, 14, "g"], [104, 14, "k"]].forEach((e) => s.enemies.push(e));
    s.flag = 124;
  });
  // Bölüm 2: Yeraltı Mağarası
  level("1-2 Yeraltı", "cave", 140, (m, s) => {
    ground(m, 0, 24, 2, "S"); ground(m, 27, 50, 2, "S"); ground(m, 53, 78, 2, "S"); ground(m, 81, 140, 2, "S");
    row(m, 0, 0, 140, "S"); row(m, 0, 1, 140, "S");
    row(m, 10, 11, 4, "B"); put(m, 11, 11, "Q"); put(m, 12, 11, "U"); row(m, 18, 8, 3, "B");
    pipe(m, 22, 2, 15); row(m, 30, 10, 5, "B"); put(m, 32, 10, "Q"); pipe(m, 40, 3, 15); pipe(m, 46, 2, 15);
    row(m, 56, 11, 8, "B"); put(m, 59, 11, "U"); row(m, 60, 7, 4, "B"); put(m, 61, 7, "Q"); pipe(m, 70, 4, 15);
    row(m, 84, 11, 3, "B"); row(m, 90, 9, 3, "B"); put(m, 91, 9, "Q"); row(m, 96, 11, 3, "B"); pipe(m, 104, 3, 15); pipe(m, 110, 2, 15);
    stairs(m, 120, 6, 15);
    for (let i = 0; i < 6; i += 1) s.coins.push([12 + i, 6], [56 + i, 9], [86 + i, 7]);
    [[14, 14, "g"], [20, 14, "g"], [34, 14, "k"], [44, 14, "g"], [58, 14, "g"], [64, 14, "k"], [68, 14, "g"], [86, 14, "g"], [92, 14, "k"], [100, 14, "g"], [108, 14, "k"], [114, 14, "g"]].forEach((e) => s.enemies.push(e));
    s.flag = 134;
  });
  // Bölüm 3: Kale (lav çukurları)
  level("1-3 Kale", "castle", 150, (m, s) => {
    ground(m, 0, 20, 2, "S"); ground(m, 24, 40, 2, "S"); ground(m, 45, 62, 2, "S"); ground(m, 67, 90, 2, "S"); ground(m, 95, 150, 2, "S");
    [[20, 24], [40, 45], [62, 67], [90, 95]].forEach(([a, b]) => { for (let x = a; x < b; x += 1) { put(m, x, 15, "~"); put(m, x, 16, "~"); } });
    row(m, 0, 0, 150, "S"); row(m, 0, 1, 150, "S");
    row(m, 21, 11, 2, "S"); row(m, 41, 11, 3, "S"); row(m, 63, 11, 3, "S"); row(m, 91, 11, 3, "S");
    row(m, 8, 10, 4, "S"); put(m, 9, 10, "Q"); put(m, 10, 10, "U"); row(m, 28, 10, 5, "S"); put(m, 30, 10, "Q");
    row(m, 50, 9, 4, "S"); put(m, 51, 9, "U"); row(m, 72, 10, 6, "S"); put(m, 75, 10, "Q"); row(m, 100, 11, 5, "S"); put(m, 102, 11, "U");
    stairs(m, 112, 5, 15); pipe(m, 124, 3, 15); stairs(m, 132, 6, 15);
    for (let i = 0; i < 4; i += 1) s.coins.push([21 + i % 2, 9], [41 + i % 3, 9], [63 + i % 3, 9], [91 + i % 3, 9]);
    [[12, 14, "k"], [30, 14, "g"], [36, 14, "k"], [50, 14, "k"], [56, 14, "g"], [72, 14, "k"], [80, 14, "g"], [84, 14, "k"], [100, 14, "k"], [106, 14, "g"], [120, 14, "k"], [128, 14, "g"]].forEach((e) => s.enemies.push(e));
    s.flag = 144;
  });

  function tileAt(g, tx, ty) {
    const lv = PLUMBER_LEVELS[g.level - 1];
    if (tx < 0) return "S";
    if (ty < 0 || ty >= ROWS || tx >= lv.w) return " ";
    const key = tx + "," + ty;
    return g.mods[key] !== undefined ? g.mods[key] : lv.m[ty][tx];
  }
  const SOLID = new Set(["#", "B", "Q", "U", "X", "[", "]", "(", ")", "S"]);
  const isSolid = (g, tx, ty) => SOLID.has(tileAt(g, tx, ty));

  function plumberLoad(g, keepState) {
    const lv = PLUMBER_LEVELS[g.level - 1];
    g.mods = {};
    g.coinsGot = [];
    g.px = lv.start[0] * T; g.py = lv.start[1] * T; g.vx = 0; g.vy = 0;
    g.enemies = lv.enemies.map(([x, y, kind]) => ({ x: x * T, y: y * T + 4, vx: -55, vy: 0, kind, alive: true, squash: 0 }));
    g.items = [];
    g.camX = 0; g.clearT = 0; g.freeze = 0; g.inv = 0;
    if (!keepState) g.big = false;
  }
  function plumberBox(g) { return { w: 24, h: g.big ? 54 : 30 }; }

  function moveBody(g, b, dx, dy, onBump) {
    // yatay
    b.x += dx;
    let hitX = false;
    {
      const left = Math.floor(b.x / T), right = Math.floor((b.x + b.w - 0.01) / T);
      const top = Math.floor(b.y / T), bottom = Math.floor((b.y + b.h - 0.01) / T);
      for (let ty = top; ty <= bottom; ty += 1) {
        if (dx > 0 && isSolid(g, right, ty)) { b.x = right * T - b.w; hitX = true; break; }
        if (dx < 0 && isSolid(g, left, ty)) { b.x = (left + 1) * T; hitX = true; break; }
      }
    }
    // dikey
    b.y += dy;
    let ground = false;
    {
      const left = Math.floor(b.x / T), right = Math.floor((b.x + b.w - 0.01) / T);
      const top = Math.floor(b.y / T), bottom = Math.floor((b.y + b.h - 0.01) / T);
      for (let tx = left; tx <= right; tx += 1) {
        if (dy > 0 && isSolid(g, tx, bottom)) { b.y = bottom * T - b.h; ground = true; b.vy = 0; break; }
        if (dy < 0 && isSolid(g, tx, top)) {
          b.y = (top + 1) * T; b.vy = 0;
          if (onBump) onBump(tx, top);
          break;
        }
      }
    }
    return { hitX, ground };
  }

  function plumberDie(g, env) {
    g.lives -= 1;
    env.sfx("die");
    if (g.lives <= 0) { env.finish(); return; }
    plumberLoad(g, false);
    g.freeze = 700;
  }

  function makePlumber(env) {
    const g = { score: 0, over: false, lives: 3, coins: 0, level: 1, best: env.best("plumber"), face: 1, onGround: false, big: false };
    plumberLoad(g, false);
    const P = { x: 0, y: 0, w: 24, h: 30, vy: 0 };
    g.update = (ms) => {
      const dt = Math.min(ms, 40) / 1000;
      if (g.freeze > 0) { g.freeze -= ms; return; }
      if (g.clearT > 0) {
        g.clearT -= ms;
        if (g.clearT <= 0) {
          if (g.level >= PLUMBER_LEVELS.length) { g.score += 3000; env.finish(); return; }
          g.level += 1; plumberLoad(g, true);
        }
        return;
      }
      const lv = PLUMBER_LEVELS[g.level - 1];
      const left = down(env, "arrowleft", "a"), right = down(env, "arrowright", "d");
      const run = down(env, "shift", "x", "z");
      const jumpHeld = down(env, " ", "w", "arrowup");
      const maxV = run ? 330 : 215;
      const acc = (g.onGround ? (run ? 1250 : 900) : 650) * dt;
      if (left === right) {
        const fr = (g.onGround ? 1500 : 250) * dt;
        g.vx = Math.abs(g.vx) <= fr ? 0 : g.vx - Math.sign(g.vx) * fr;
      } else if (left) { g.vx = Math.max(-maxV, g.vx - acc); g.face = -1; }
      else { g.vx = Math.min(maxV, g.vx + acc); g.face = 1; }
      if (g.vx > maxV) g.vx -= 900 * dt;
      if (g.vx < -maxV) g.vx += 900 * dt;
      g.vy += (g.vy < 0 && jumpHeld ? 1500 : 2900) * dt;
      g.vy = Math.min(g.vy, 1100);
      const box = plumberBox(g);
      if (P.h !== box.h) { if (box.h > P.h) g.py -= box.h - P.h; P.h = box.h; }
      P.x = g.px; P.y = g.py; P.w = box.w; P.vy = g.vy;
      const bump = (tx, ty) => {
        const ch = tileAt(g, tx, ty);
        if (ch === "Q") {
          g.mods[tx + "," + ty] = "X"; g.coins += 1; g.score += 200; env.sfx("coin");
          g.items.push({ kind: "c", x: tx * T + 8, y: ty * T - 26, vy: -260, life: 450, alive: true });
        } else if (ch === "U") {
          g.mods[tx + "," + ty] = "X"; env.sfx("power");
          g.items.push({ kind: "m", x: tx * T + 2, y: ty * T - 30, w: 28, h: 28, vx: 90, vy: 0, alive: true, rise: 28 });
        } else if (ch === "B" && g.big) {
          g.mods[tx + "," + ty] = " "; g.score += 50; env.sfx("hit");
        }
      };
      P.vy = g.vy;
      const r = moveBody(g, P, g.vx * dt, g.vy * dt, bump);
      g.vy = P.vy;
      g.px = P.x; g.py = P.y;
      if (r.hitX) g.vx = 0;
      g.onGround = r.ground;
      if (g.inv > 0) g.inv -= ms;
      // zıplama (tuş olayından)
      if (g.wantJump && g.onGround) { g.vy = -860 - Math.abs(g.vx) * 0.12; g.onGround = false; env.sfx("jump"); }
      g.wantJump = false;
      // ölümcül: lav / düşüş
      const feet = Math.floor((g.py + P.h - 2) / T), mid = Math.floor((g.px + P.w / 2) / T);
      if (tileAt(g, mid, feet) === "~" || g.py > ROWS * T + 80) { plumberDie(g, env); return; }
      // paralar
      lv.coins.forEach((c, index) => {
        if (g.coinsGot.indexOf(index) >= 0) return;
        const cx = c[0] * T + 8, cy = c[1] * T + 6;
        if (g.px < cx + 16 && g.px + P.w > cx && g.py < cy + 20 && g.py + P.h > cy) {
          g.coinsGot.push(index); g.coins += 1; g.score += 100; env.sfx("coin");
          if (g.coins % 100 === 0) g.lives += 1;
        }
      });
      // eşyalar (mantar / uçan para)
      g.items.forEach((it) => {
        if (!it.alive) return;
        if (it.kind === "c") { it.y += it.vy * dt; it.vy += 900 * dt; it.life -= ms; if (it.life <= 0) it.alive = false; return; }
        if (it.rise > 0) { const d = Math.min(it.rise, 60 * dt); it.y -= d; it.rise -= d; return; }
        it.vy = Math.min(it.vy + 1600 * dt, 700);
        const body = { x: it.x, y: it.y, w: it.w, h: it.h, vy: it.vy };
        const res = moveBody(g, body, it.vx * dt, it.vy * dt, null);
        it.x = body.x; it.y = body.y; it.vy = body.vy;
        if (res.hitX) it.vx = -it.vx;
        if (it.y > ROWS * T + 60) it.alive = false;
        if (g.px < it.x + it.w && g.px + P.w > it.x && g.py < it.y + it.h && g.py + P.h > it.y) {
          it.alive = false; g.score += 1000; env.sfx("power");
          if (!g.big) { g.big = true; }
        }
      });
      // düşmanlar
      g.enemies.forEach((e) => {
        if (!e.alive) { if (e.squash > 0) e.squash -= ms; return; }
        if (Math.abs(e.x - g.px) > 900) return;
        e.vy = Math.min(e.vy + 1600 * dt, 700);
        const w = 28, h = e.kind === "k" ? 34 : 28;
        const body = { x: e.x, y: e.y, w, h, vy: e.vy };
        const res = moveBody(g, body, e.vx * dt, e.vy * dt, null);
        e.x = body.x; e.y = body.y; e.vy = body.vy;
        if (res.hitX) e.vx = -e.vx;
        if (e.y > ROWS * T + 60) { e.alive = false; return; }
        if (g.px < e.x + w && g.px + P.w > e.x && g.py < e.y + h && g.py + P.h > e.y) {
          const stomp = g.vy > 60 && g.py + P.h - g.vy * dt <= e.y + 14;
          if (stomp) {
            e.alive = false; e.squash = 350; g.vy = -430; g.score += 100; env.sfx("stomp");
          } else if (g.inv <= 0) {
            if (g.big) { g.big = false; g.inv = 1500; env.sfx("hit"); }
            else { plumberDie(g, env); }
          }
        }
      });
      // bayrak
      if (g.px + P.w > lv.flag * T) {
        g.clearT = 1800; g.score += 1000 + Math.max(0, Math.round((lv.flag * T - 0) / 20)); env.sfx("win");
      }
      g.camX = clamp(g.px - 380, 0, lv.w * T - VW);
    };
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === " " || k === "w" || k === "arrowup") { g.wantJump = true; return true; }
      return ["arrowleft", "arrowright", "a", "d", "shift", "x", "z"].includes(k);
    };
    return g;
  }

  function drawPlumber(g, env) {
    const c = env.c();
    const lv = PLUMBER_LEVELS[g.level - 1];
    const themes = { sky: ["#5c94fc", "#9ec6ff"], cave: ["#06060c", "#14102a"], castle: ["#1a0f12", "#3b1a1a"] };
    const th = themes[lv.theme];
    const bg = c.createLinearGradient(0, 0, 0, VH);
    bg.addColorStop(0, th[0]); bg.addColorStop(1, th[1]);
    c.fillStyle = bg; c.fillRect(0, 0, VW, VH);
    const cam = Math.round(g.camX);
    if (lv.theme === "sky") {
      c.fillStyle = "rgba(255,255,255,0.85)";
      for (let i = 0; i < 6; i += 1) { const x = ((i * 380 - cam * 0.4) % 1900 + 1900) % 1900 - 200; c.beginPath(); c.ellipse(x, 90 + (i % 3) * 40, 60, 22, 0, 0, 7); c.ellipse(x + 40, 100 + (i % 3) * 40, 44, 18, 0, 0, 7); c.fill(); }
      c.fillStyle = "#3f9a3b";
      for (let i = 0; i < 5; i += 1) { const x = ((i * 520 - cam * 0.6) % 2600 + 2600) % 2600 - 300; c.beginPath(); c.moveTo(x, 482); c.lineTo(x + 130, 380); c.lineTo(x + 260, 482); c.fill(); }
    }
    const x0 = Math.floor(cam / T), x1 = Math.ceil((cam + VW) / T);
    for (let ty = 0; ty < ROWS; ty += 1) {
      for (let tx = x0; tx <= x1; tx += 1) {
        const ch = tileAt(g, tx, ty);
        if (ch === " ") continue;
        const x = tx * T - cam, y = ty * T + 8;
        if (ch === "#") { c.fillStyle = "#a0522d"; c.fillRect(x, y, T, T); c.fillStyle = "#3f9a3b"; if (!isSolid(g, tx, ty - 1)) c.fillRect(x, y, T, 8); c.strokeStyle = "rgba(0,0,0,0.25)"; c.strokeRect(x + 0.5, y + 0.5, T - 1, T - 1); }
        else if (ch === "B") { c.fillStyle = "#c4642a"; c.fillRect(x, y, T, T); c.strokeStyle = "#5a2b10"; c.strokeRect(x + 1, y + 1, T - 2, T - 2); c.beginPath(); c.moveTo(x, y + 16); c.lineTo(x + T, y + 16); c.moveTo(x + 16, y); c.lineTo(x + 16, y + 16); c.moveTo(x + 8, y + 16); c.lineTo(x + 8, y + T); c.moveTo(x + 24, y + 16); c.lineTo(x + 24, y + T); c.stroke(); }
        else if (ch === "Q" || ch === "U") { c.fillStyle = "#f7b32b"; c.fillRect(x, y, T, T); c.strokeStyle = "#8a5a00"; c.strokeRect(x + 1, y + 1, T - 2, T - 2); env.text("?", x + 16, y + 17, 22, "#fff3c4", "center", 900); }
        else if (ch === "X") { c.fillStyle = "#6b4a2b"; c.fillRect(x, y, T, T); c.strokeStyle = "#2a1a0c"; c.strokeRect(x + 1, y + 1, T - 2, T - 2); }
        else if (ch === "[" || ch === "]") { c.fillStyle = "#2fb04a"; c.fillRect(x - (ch === "]" ? 1 : 0), y, T + 1, T); c.fillStyle = "#1b7a31"; c.fillRect(x + (ch === "[" ? 4 : T - 8), y, 4, T); c.strokeStyle = "#0e4a1d"; c.strokeRect(x + 0.5, y + 0.5, T, T - 1); }
        else if (ch === "(" || ch === ")") { c.fillStyle = "#2fb04a"; c.fillRect(x + 2, y, T - 2, T); c.fillStyle = "#1b7a31"; c.fillRect(x + (ch === "(" ? 8 : T - 12), y, 4, T); }
        else if (ch === "S") { c.fillStyle = lv.theme === "castle" ? "#5a5a66" : "#1f3a5c"; c.fillRect(x, y, T, T); c.strokeStyle = "rgba(0,0,0,0.45)"; c.strokeRect(x + 0.5, y + 0.5, T - 1, T - 1); c.fillStyle = "rgba(255,255,255,0.1)"; c.fillRect(x + 2, y + 2, T - 4, 4); }
        else if (ch === "~") { const wob = Math.sin((x + g.camX) * 0.05 + (performance.now() / 160)) * 3; c.fillStyle = "#ff5a1f"; c.fillRect(x, y + 6 + wob, T, T - 6); c.fillStyle = "#ffd23f"; c.fillRect(x, y + 6 + wob, T, 5); }
      }
    }
    // bayrak
    const fx = lv.flag * T - cam;
    c.fillStyle = "#e5e7eb"; c.fillRect(fx + 14, 8 + 5 * T, 6, 10 * T - 0);
    c.fillStyle = lv.theme === "castle" ? "#f87171" : "#22c55e"; c.beginPath(); c.moveTo(fx + 14, 8 + 5 * T + 6); c.lineTo(fx - 22, 8 + 5 * T + 24); c.lineTo(fx + 14, 8 + 5 * T + 42); c.fill();
    // paralar
    lv.coins.forEach((p, index) => {
      if (g.coinsGot.indexOf(index) >= 0) return;
      const x = p[0] * T + 16 - cam;
      if (x < -20 || x > VW + 20) return;
      const sq = Math.abs(Math.sin(performance.now() / 220 + index));
      c.fillStyle = "#ffd23f"; c.beginPath(); c.ellipse(x, p[1] * T + 24, 3 + 7 * sq, 10, 0, 0, 7); c.fill();
    });
    // eşyalar
    g.items.forEach((it) => {
      if (!it.alive) return;
      const x = it.x - cam, y = it.y + 8;
      if (it.kind === "c") { c.fillStyle = "#ffd23f"; c.beginPath(); c.ellipse(x + 8, y + 8, 7, 10, 0, 0, 7); c.fill(); }
      else { c.fillStyle = "#e11d48"; c.beginPath(); c.arc(x + 14, y + 14, 14, Math.PI, 0); c.fill(); c.fillStyle = "#fff"; c.fillRect(x + 6, y + 12, 16, 3); c.fillStyle = "#f5deb3"; c.fillRect(x + 6, y + 15, 16, 12); c.fillStyle = "#fff"; c.beginPath(); c.arc(x + 8, y + 6, 3, 0, 7); c.arc(x + 20, y + 6, 3, 0, 7); c.fill(); }
    });
    // düşmanlar
    g.enemies.forEach((e) => {
      const x = e.x - cam, y = e.y + 8;
      if (x < -60 || x > VW + 60) return;
      if (!e.alive) { if (e.squash > 0) { c.fillStyle = e.kind === "k" ? "#2fb04a" : "#8b5a2b"; c.fillRect(x, y + 20, 28, 8); } return; }
      const step = Math.floor(performance.now() / 160) % 2;
      if (e.kind === "g") {
        c.fillStyle = "#8b5a2b"; c.beginPath(); c.arc(x + 14, y + 14, 14, Math.PI, 0); c.fill(); c.fillRect(x, y + 14, 28, 8);
        c.fillStyle = "#3a1f0a"; c.fillRect(x + (step ? 2 : 6), y + 22, 8, 6); c.fillRect(x + (step ? 18 : 14), y + 22, 8, 6);
        c.fillStyle = "#fff"; c.fillRect(x + 6, y + 9, 6, 7); c.fillRect(x + 16, y + 9, 6, 7); c.fillStyle = "#111"; c.fillRect(x + 8, y + 12, 3, 4); c.fillRect(x + 17, y + 12, 3, 4);
      } else {
        c.fillStyle = "#2fb04a"; c.beginPath(); c.ellipse(x + 14, y + 24, 15, 12, 0, 0, 7); c.fill();
        c.fillStyle = "#f5deb3"; c.fillRect(x + (e.vx < 0 ? 0 : 16), y + 4, 12, 14); c.fillStyle = "#fff"; c.fillRect(x + (e.vx < 0 ? 2 : 20), y + 7, 5, 5);
        c.fillStyle = "#f5a623"; c.fillRect(x + (step ? 3 : 8), y + 32, 8, 4); c.fillRect(x + (step ? 17 : 12), y + 32, 8, 4);
      }
    });
    // oyuncu
    if (!(g.inv > 0 && Math.floor(performance.now() / 80) % 2)) {
      const h = g.big ? 54 : 30, x = g.px - cam, y = g.py + 8;
      c.fillStyle = "#1d4ed8"; c.fillRect(x + 2, y + h * 0.5, 20, h * 0.5 - 6);
      c.fillStyle = "#e11d48"; c.fillRect(x + 1, y + h * 0.32, 22, h * 0.22);
      c.fillStyle = "#f2c7a0"; c.fillRect(x + 4, y + h * 0.1, 16, h * 0.24);
      c.fillStyle = "#e11d48"; c.fillRect(x + 2, y, 20, h * 0.12); c.fillRect(x + (g.face > 0 ? 8 : -2), y + h * 0.08, 18, 4);
      c.fillStyle = "#111"; c.fillRect(x + (g.face > 0 ? 13 : 6), y + h * 0.15, 3, 4);
      c.fillStyle = "#5a2b10"; c.fillRect(x + 1, y + h - 6, 10, 6); c.fillRect(x + 13, y + h - 6, 10, 6);
    }
    hud(env, c, [["SKOR", g.score, 14], ["PARA", g.coins, 200], ["DÜNYA", lv.name, 380], ["CAN", g.lives, 700]]);
    if (g.clearT > 0) env.text("BÖLÜM TAMAM!", VW / 2, 250, 64, "#fff", "center", 900);
    if (g.freeze > 0) env.text("Can: " + g.lives, VW / 2, 250, 56, "#fca5a5", "center", 900);
    env.panel({ x: 1024, y: 0, w: 1024, h: 560 }, "rgba(239,68,68,0.14)");
    env.text("SUPER PLUMBER", 1094, 70, 46, "#f87171", "left", 900);
    env.stats([["Skor", g.score], ["Bölüm", g.level + "/3"], ["Para", g.coins], ["Rekor", g.best, env.CYAN]], 150);
    env.help(["← → yürü · Shift/X koş · Boşluk/W zıpla (basılı tut = yüksek)", "Düşmanın üstüne zıpla · ? kutusuna alttan vur · Bayrağa ulaş", "N: ses · Tab: kütüphane"]);
  }

  M.register({
    id: "plumber", name: "Super Plumber", icon: "🍄", color: "#ef4444",
    desc: "Yan kaydırmalı platform: 3 bölüm, mantar, para, bayrak.",
    controls: ["← → / A D  yürü · Shift koş", "Boşluk / W / ↑  zıpla (basılı tut = yüksek)"],
    fields: ["lives", "coins", "level", "camX", "px", "py", "big", "face", "inv", "clearT", "freeze", "enemies", "items", "coinsGot", "mods"],
    make: makePlumber, draw: drawPlumber,
  });

  window.__plumberLevels = PLUMBER_LEVELS; // sınama için

  // =====================================================================================
  // 2) RED BOUNCE — fizik tabanlı top platformu, 4 bölüm
  // =====================================================================================
  const R_RAD = 18;
  const poly = (...pts) => pts;
  const rectPoly = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  // Bölüm tanımı: solids (çokgen), movers, lava, water, spikes, stars, key, door, exit, start
  const BOUNCE_LEVELS = [
    { name: "1 · Yeşil Vadi", w: 2300, bg: ["#7cc7ff", "#d9f1ff"], start: [80, 440],
      solids: [rectPoly(0, 500, 1000, 60), poly([1000, 500], [1300, 380], [1300, 500]), rectPoly(1300, 380, 400, 180), poly([1700, 380], [1900, 500], [1700, 500]), rectPoly(1700, 500, 600, 60), rectPoly(560, 410, 140, 18)],
      movers: [], lava: [], water: [], spikes: [], stars: [[620, 370], [1450, 330], [2000, 450]], key: null, door: null, exit: [2200, 440, 60, 60] },
    { name: "2 · Lav Çukuru", w: 2600, bg: ["#3b1724", "#ff7a3d"], start: [80, 440],
      solids: [rectPoly(0, 500, 520, 60), rectPoly(900, 500, 360, 60), rectPoly(1640, 500, 960, 60), poly([1260, 500], [1420, 420], [1420, 500]), rectPoly(1420, 420, 220, 140)],
      movers: [{ x: 540, y: 470, w: 130, h: 16, ax: 150, ay: 0, sp: 1.1, ph: 0 }, { x: 1360, y: 330, w: 110, h: 16, ax: 0, ay: 60, sp: 1.3, ph: 1 }],
      lava: [[520, 530, 380, 30]], water: [], spikes: [[1000, 500, 90], [1120, 500, 90], [1900, 500, 140]],
      stars: [[610, 380], [1300, 300], [1500, 380], [2100, 450]], key: null, door: null, exit: [2500, 440, 60, 60] },
    { name: "3 · Sualtı Mağarası", w: 2700, bg: ["#0c2b4a", "#2f7fb5"], start: [80, 440],
      solids: [rectPoly(0, 500, 600, 60), rectPoly(600, 540, 900, 20), rectPoly(1500, 500, 1200, 60), rectPoly(760, 420, 120, 18), rectPoly(1000, 360, 120, 18), rectPoly(1240, 420, 120, 18), rectPoly(2100, 330, 24, 170)],
      movers: [], lava: [], water: [[600, 330, 900, 230]], spikes: [[1350, 540, 100], [880, 540, 80]],
      stars: [[820, 380], [1060, 320], [1300, 380], [1800, 450]], key: [1750, 440], door: [2100, 330, 24, 170], exit: [2600, 440, 60, 60] },
    { name: "4 · Kale Zirvesi", w: 3200, bg: ["#1c1230", "#6a3d9a"], start: [80, 440],
      solids: [rectPoly(0, 500, 500, 60), poly([500, 500], [760, 380], [760, 500]), rectPoly(760, 380, 240, 180), rectPoly(1360, 500, 700, 60), rectPoly(2160, 500, 1040, 60), poly([2060, 500], [2160, 450], [2160, 500]), rectPoly(1560, 400, 120, 18), rectPoly(2800, 350, 24, 150)],
      movers: [{ x: 1020, y: 400, w: 140, h: 16, ax: 100, ay: 0, sp: 1.4, ph: 0 }, { x: 1180, y: 360, w: 120, h: 16, ax: 0, ay: 80, sp: 1.1, ph: 2 }],
      lava: [[1000, 530, 360, 30]], water: [[2300, 440, 300, 120]], spikes: [[1450, 500, 90], [1700, 500, 100], [2700, 500, 80]],
      stars: [[900, 330], [1240, 280], [1620, 350], [2200, 380], [2900, 440]], key: [2450, 440], door: [2800, 350, 24, 150], exit: [3100, 440, 60, 60] },
  ];

  function moverPos(m, t) { return [m.x + Math.sin(t * m.sp + m.ph) * m.ax, m.y + Math.sin(t * m.sp + m.ph) * m.ay]; }

  // Daire - dışbükey çokgen: { nx, ny, depth } (normal çokgenden daireye doğru)
  function circlePoly(cx, cy, r, pts) {
    let best = null;
    let inside = true;
    let minD = Infinity, minN = null;
    for (let i = 0; i < pts.length; i += 1) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const len2 = ex * ex + ey * ey || 1;
      const t = clamp(((cx - a[0]) * ex + (cy - a[1]) * ey) / len2, 0, 1);
      const px = a[0] + ex * t, py = a[1] + ey * t;
      const dx = cx - px, dy = cy - py;
      const d = Math.hypot(dx, dy);
      // dışbükey çokgende saat yönü: iç taraf (cross>0)
      const cross = ex * (cy - a[1]) - ey * (cx - a[0]);
      if (cross < 0) inside = false;
      if (d < minD) { minD = d; const el = Math.sqrt(len2); minN = [ey / el, -ex / el]; }
      if (d < r && d > 1e-6) {
        const depth = r - d;
        if (!best || depth > best.depth) best = { nx: dx / d, ny: dy / d, depth };
      }
    }
    if (inside) return { nx: minN[0], ny: minN[1], depth: minD + r };
    return best;
  }

  function bounceLoad(g, keepPickups) {
    const lv = BOUNCE_LEVELS[g.level - 1];
    g.bx = lv.start[0]; g.by = lv.start[1]; g.vx = 0; g.vy = 0; g.rot = 0; g.camX = 0; g.t = 0;
    g.inWater = false; g.freeze = 0; g.hint = 0; g.clearT = 0;
    if (!keepPickups) { g.starsGot = []; g.hasKey = false; }
  }

  function makeBounce(env) {
    const g = { score: 0, over: false, lives: 3, level: 1, best: env.best("bounce"), starsGot: [], hasKey: false, ground: 0, jumpBuf: 0 };
    bounceLoad(g, false);
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === " " || k === "w" || k === "arrowup") { g.jumpBuf = 140; return true; }
      return ["arrowleft", "arrowright", "a", "d"].includes(k);
    };
    function die() {
      g.lives -= 1; env.sfx("die");
      if (g.lives <= 0) { env.finish(); return; }
      bounceLoad(g, true); g.freeze = 700;
    }
    g.update = (ms) => {
      const total = Math.min(ms, 40) / 1000;
      if (g.freeze > 0) { g.freeze -= ms; return; }
      if (g.clearT > 0) {
        g.clearT -= ms;
        if (g.clearT <= 0) {
          if (g.level >= BOUNCE_LEVELS.length) { g.score += 2000; env.finish(); return; }
          g.level += 1; bounceLoad(g, false);
        }
        return;
      }
      const lv = BOUNCE_LEVELS[g.level - 1];
      const steps = 4, dt = total / steps;
      const dir = (down(env, "arrowright", "d") ? 1 : 0) - (down(env, "arrowleft", "a") ? 1 : 0);
      g.jumpBuf = Math.max(0, g.jumpBuf - ms);
      g.ground = Math.max(0, g.ground - ms);
      for (let s = 0; s < steps; s += 1) {
        g.t += dt;
        // su
        g.inWater = lv.water.some((w) => g.bx > w[0] && g.bx < w[0] + w[2] && g.by > w[1] && g.by < w[1] + w[3]);
        const grav = g.inWater ? 520 : 1650;
        g.vy += grav * dt;
        const accel = (g.ground > 0 ? 1100 : 560) * (g.inWater ? 0.6 : 1);
        g.vx += dir * accel * dt;
        const maxV = g.inWater ? 230 : 430;
        g.vx = clamp(g.vx, -maxV, maxV);
        if (!dir && g.ground > 0) g.vx -= g.vx * Math.min(1, 0.9 * dt);
        if (g.inWater) { g.vx -= g.vx * 1.2 * dt; g.vy -= g.vy * 1.6 * dt; }
        g.bx += g.vx * dt; g.by += g.vy * dt;
        const shapes = lv.solids.map((p) => ({ pts: p, dx: 0, dy: 0 }));
        lv.movers.forEach((m) => {
          const [mx, my] = moverPos(m, g.t), [px, py] = moverPos(m, g.t - dt);
          shapes.push({ pts: rectPoly(mx, my, m.w, m.h), dx: mx - px, dy: my - py });
        });
        if (lv.door && !g.hasKey) shapes.push({ pts: rectPoly(...lv.door), dx: 0, dy: 0 });
        for (let pass = 0; pass < 2; pass += 1) {
          shapes.forEach((sh) => {
            const hit = circlePoly(g.bx, g.by, R_RAD, sh.pts);
            if (!hit) return;
            g.bx += hit.nx * hit.depth; g.by += hit.ny * hit.depth;
            const vn = g.vx * hit.nx + g.vy * hit.ny;
            if (vn < 0) {
              const e = -vn > 260 ? 0.3 : 0;
              g.vx -= (1 + e) * vn * hit.nx; g.vy -= (1 + e) * vn * hit.ny;
              if (-vn > 260) env.sfx("bounce");
            }
            if (hit.ny < -0.5) { g.ground = 90; g.bx += sh.dx; g.by += sh.dy; }
          });
        }
        if (g.jumpBuf > 0 && g.ground > 0) {
          g.vy = g.inWater ? -400 : -660; g.ground = 0; g.jumpBuf = 0; env.sfx("jump");
        }
        g.rot += (g.vx / R_RAD) * dt;
      }
      g.bx = clamp(g.bx, R_RAD, lv.w - R_RAD);
      // tehlikeler
      if (g.by > VH + 80) { die(); return; }
      if (lv.lava.some((l) => g.bx + R_RAD * 0.6 > l[0] && g.bx - R_RAD * 0.6 < l[0] + l[2] && g.by + R_RAD * 0.6 > l[1])) { die(); return; }
      for (const sp of lv.spikes) {
        const tri = [[sp[0], sp[1]], [sp[0] + sp[2] / 2, sp[1] - 38], [sp[0] + sp[2], sp[1]]];
        if (circlePoly(g.bx, g.by, R_RAD * 0.8, tri)) { die(); return; }
      }
      // yıldız / anahtar
      lv.stars.forEach((st, index) => {
        if (g.starsGot.indexOf(index) >= 0) return;
        if (Math.hypot(st[0] - g.bx, st[1] - g.by) < R_RAD + 14) { g.starsGot.push(index); g.score += 100; env.sfx("coin"); }
      });
      if (lv.key && !g.hasKey && Math.hypot(lv.key[0] - g.bx, lv.key[1] - g.by) < R_RAD + 14) { g.hasKey = true; g.score += 150; env.sfx("power"); }
      // çıkış
      const ex = lv.exit;
      if (g.bx > ex[0] - 10 && g.bx < ex[0] + ex[2] + 10 && g.by > ex[1] - 20 && g.by < ex[1] + ex[3] + 20) {
        if (g.starsGot.length >= lv.stars.length) { g.clearT = 1600; g.score += 500 + Math.max(0, Math.round((70 - g.t) * 10)); env.sfx("win"); }
        else g.hint = 1500;
      }
      if (g.hint > 0) g.hint -= ms;
      g.camX = clamp(g.bx - 380, 0, lv.w - VW);
    };
    return g;
  }

  function drawBounce(g, env) {
    const c = env.c();
    const lv = BOUNCE_LEVELS[g.level - 1];
    const bg = c.createLinearGradient(0, 0, 0, VH);
    bg.addColorStop(0, lv.bg[0]); bg.addColorStop(1, lv.bg[1]);
    c.fillStyle = bg; c.fillRect(0, 0, VW, VH);
    const cam = Math.round(g.camX);
    c.save(); c.translate(-cam, 0);
    // arka plan tepeleri
    c.fillStyle = "rgba(0,0,0,0.12)";
    for (let i = 0; i < 12; i += 1) { const x = i * 330 + cam * 0.5; c.beginPath(); c.moveTo(x, 520); c.lineTo(x + 140, 380 - (i % 3) * 30); c.lineTo(x + 300, 520); c.fill(); }
    lv.water.forEach((w) => { c.fillStyle = "rgba(40,120,220,0.45)"; c.fillRect(w[0], w[1], w[2], w[3]); c.fillStyle = "rgba(255,255,255,0.35)"; c.fillRect(w[0], w[1], w[2], 3); });
    lv.lava.forEach((l) => { const w = Math.sin(g.t * 4) * 3; c.fillStyle = "#ff5a1f"; c.fillRect(l[0], l[1] + w, l[2], l[3]); c.fillStyle = "#ffd23f"; c.fillRect(l[0], l[1] + w, l[2], 6); });
    const solid = (pts, fill) => { c.fillStyle = fill; c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.closePath(); c.fill(); c.strokeStyle = "rgba(0,0,0,0.5)"; c.lineWidth = 3; c.stroke(); };
    lv.solids.forEach((p) => solid(p, "#2c2f3a"));
    lv.solids.forEach((p) => { c.strokeStyle = "#8fd14f"; c.lineWidth = 5; c.beginPath(); c.moveTo(p[0][0], p[0][1]); c.lineTo(p[1][0], p[1][1]); c.stroke(); });
    lv.movers.forEach((m) => { const [x, y] = moverPos(m, g.t); solid(rectPoly(x, y, m.w, m.h), "#c27a2c"); });
    if (lv.door && !g.hasKey) { solid(rectPoly(...lv.door), "#7c3aed"); c.fillStyle = "#facc15"; c.fillRect(lv.door[0] + 6, lv.door[1] + lv.door[3] / 2 - 8, 12, 16); }
    lv.spikes.forEach((sp) => { const n = Math.max(1, Math.round(sp[2] / 30)); for (let i = 0; i < n; i += 1) { const x = sp[0] + (sp[2] / n) * i, w = sp[2] / n; c.fillStyle = "#d1d5db"; c.beginPath(); c.moveTo(x, sp[1]); c.lineTo(x + w / 2, sp[1] - 38); c.lineTo(x + w, sp[1]); c.fill(); c.strokeStyle = "#374151"; c.lineWidth = 2; c.stroke(); } });
    lv.stars.forEach((st, index) => {
      if (g.starsGot.indexOf(index) >= 0) return;
      c.fillStyle = "#ffd23f"; c.beginPath();
      for (let i = 0; i < 10; i += 1) { const a = -Math.PI / 2 + (i * Math.PI) / 5 + Math.sin(g.t * 2 + index) * 0.15, r = i % 2 ? 7 : 16; c.lineTo(st[0] + Math.cos(a) * r, st[1] + Math.sin(a) * r); }
      c.fill();
    });
    if (lv.key && !g.hasKey) { c.fillStyle = "#facc15"; c.beginPath(); c.arc(lv.key[0], lv.key[1], 9, 0, 7); c.fill(); c.fillRect(lv.key[0] + 6, lv.key[1] - 3, 18, 6); }
    const ex = lv.exit, open = g.starsGot.length >= lv.stars.length;
    c.fillStyle = open ? "rgba(74,222,128,0.85)" : "rgba(148,163,184,0.6)"; c.fillRect(ex[0], ex[1], ex[2], ex[3]);
    c.strokeStyle = "#fff"; c.lineWidth = 3; c.strokeRect(ex[0], ex[1], ex[2], ex[3]);
    env.text(open ? "ÇIKIŞ" : "🔒", ex[0] + ex[2] / 2, ex[1] + ex[3] / 2, 20, "#fff", "center", 900);
    // top
    c.save(); c.translate(g.bx, g.by); c.rotate(g.rot);
    const grad = c.createRadialGradient(-6, -6, 3, 0, 0, R_RAD);
    grad.addColorStop(0, "#ff7676"); grad.addColorStop(1, "#b91c1c");
    c.fillStyle = grad; c.beginPath(); c.arc(0, 0, R_RAD, 0, 7); c.fill();
    c.strokeStyle = "#7f1212"; c.lineWidth = 3; c.stroke();
    c.strokeStyle = "rgba(0,0,0,0.35)"; c.lineWidth = 3; c.beginPath(); c.moveTo(-R_RAD + 3, 0); c.lineTo(R_RAD - 3, 0); c.stroke();
    c.restore();
    const look = clamp((g.vx || 0) / 300, -1, 1) * 2.5;
    [-6, 6].forEach((ox) => { c.fillStyle = "#fff"; c.beginPath(); c.ellipse(g.bx + ox, g.by - 5, 4.5, 6, 0, 0, 7); c.fill(); c.fillStyle = "#111"; c.beginPath(); c.arc(g.bx + ox + look, g.by - 4, 2.2, 0, 7); c.fill(); });
    c.restore();
    hud(env, c, [["SKOR", g.score, 14], ["YILDIZ", g.starsGot.length + "/" + lv.stars.length, 190], ["ANAHTAR", lv.key ? (g.hasKey ? "✔" : "—") : "-", 380], ["CAN", g.lives, 600], [lv.name, "", 740]]);
    if (g.hint > 0) env.text("Önce tüm yıldızları topla!", VW / 2, 120, 34, "#fde68a", "center", 900);
    if (g.clearT > 0) env.text("BÖLÜM TAMAM!", VW / 2, 250, 64, "#fff", "center", 900);
    env.panel({ x: 1024, y: 0, w: 1024, h: 560 }, "rgba(239,68,68,0.14)");
    env.text("RED BOUNCE", 1094, 70, 46, "#f87171", "left", 900);
    env.stats([["Skor", g.score], ["Bölüm", g.level + "/4"], ["Can", "●".repeat(Math.max(0, g.lives)) || "-", "#f87171"], ["Rekor", g.best, env.CYAN]], 150);
    env.help(["← → yuvarlan · Boşluk/W/↑ zıpla", "Tüm yıldızları topla, anahtarla kapıyı aç, çıkışa ulaş", "Lav ve dikenlerden kaçın · N: ses · Tab: kütüphane"]);
  }

  M.register({
    id: "bounce", name: "Red Bounce", icon: "🔴", color: "#dc2626",
    desc: "Fizik tabanlı kırmızı top: rampa, lav, su, anahtar, yıldızlar.",
    controls: ["← → / A D  yuvarlan", "Boşluk / W / ↑  zıpla"],
    fields: ["lives", "level", "camX", "bx", "by", "rot", "vx", "t", "starsGot", "hasKey", "hint", "clearT"],
    make: makeBounce, draw: drawBounce,
  });

  // =====================================================================================
  // 3) PAC-MAZE — labirent, 4 hayalet (farklı yapay zekâ), güç hapları, meyve
  // =====================================================================================
  const MAZE = [
    "#####################",
    "#.........#.........#",
    "#.###.###.#.###.###.#",
    "#o###.###.#.###.###o#",
    "#...................#",
    "#.###.#.#####.#.###.#",
    "#.....#...#...#.....#",
    "#####.###...###.#####",
    "#####.####D####.#####",
    "#.....###   ###.....#",
    "#.###.#########.###.#",
    "#.###.#.......#.###.#",
    "#.........#.........#",
    "#.###.###.#.###.###.#",
    "#o..#...........#..o#",
    "###.#.#.#####.#.#.###",
    "#.....#...#...#.....#",
    "#.#######.#.#######.#",
    "#...................#",
    "#.....#########.....#",
    "#####################",
  ];
  const MW = 21, MH = 21, MT = 26, MOX = 239, MOY = 7;
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const GHOSTS = [
    { name: "Blinky", color: "#ef4444", home: [20, 0], start: [10, 7], release: 0 },
    { name: "Pinky", color: "#f472b6", home: [0, 0], start: [9, 9], release: 2500 },
    { name: "Inky", color: "#22d3ee", home: [20, 20], start: [10, 9], release: 6000 },
    { name: "Clyde", color: "#fb923c", home: [0, 20], start: [11, 9], release: 10000 },
  ];
  const cell = (x, y) => (y < 0 || y >= MH || x < 0 || x >= MW ? "#" : MAZE[y][x]);
  const passable = (x, y, ghost) => { const ch = cell(x, y); return ch !== "#" && (ch !== "D" || ghost); };

  function pacLoad(g, full) {
    if (full) {
      g.dots = "";
      for (let y = 0; y < MH; y += 1) for (let x = 0; x < MW; x += 1) g.dots += (cell(x, y) === "." || cell(x, y) === "o") ? "1" : "0";
      g.eaten = 0; g.fruit = 0; g.fruitShown = 0;
    }
    g.pac = { tx: 10, ty: 18, dx: 0, dy: 0, p: 0 };
    g.want = [0, 0];
    g.ghosts = GHOSTS.map((d) => ({ tx: d.start[0], ty: d.start[1], dx: 0, dy: 0, p: 0, state: d.release ? "house" : "chase", wait: d.release }));
    g.ghosts[0].dx = -1;
    g.fright = 0; g.combo = 0; g.t = 0; g.freeze = 1200;
  }
  const total = () => (MAZE.join("").match(/[.o]/g) || []).length;

  function ghostTarget(g, i) {
    const d = GHOSTS[i], p = g.pac, gh = g.ghosts[i];
    const scatter = g.t % 27000 < 7000 && g.level < 4;
    if (gh.state === "eyes") return [10, 7];
    if (gh.state === "leave") return [10, 7];
    if (scatter) return d.home;
    const px = p.tx + p.dx * p.p, py = p.ty + p.dy * p.p;
    if (i === 0) return [Math.round(px), Math.round(py)];
    if (i === 1) return [Math.round(px) + p.dx * 4, Math.round(py) + p.dy * 4];
    if (i === 2) { const b = g.ghosts[0]; const ax = Math.round(px) + p.dx * 2, ay = Math.round(py) + p.dy * 2; return [ax * 2 - b.tx, ay * 2 - b.ty]; }
    return Math.hypot(px - gh.tx, py - gh.ty) > 8 ? [Math.round(px), Math.round(py)] : d.home;
  }

  function makePac(env) {
    const g = { score: 0, over: false, lives: 3, level: 1, best: env.best("pacmaze"), dots: "", eaten: 0, fruit: 0, fruitShown: 0, mouth: 0 };
    pacLoad(g, true);
    g.key = (event) => {
      const map = { arrowright: [1, 0], d: [1, 0], arrowleft: [-1, 0], a: [-1, 0], arrowdown: [0, 1], s: [0, 1], arrowup: [0, -1], w: [0, -1] };
      const w = map[event.key.toLowerCase()];
      if (!w) return false;
      g.want = w;
      const p = g.pac;
      // ters yön: anında geri dön
      if (p.dx === -w[0] && p.dy === -w[1] && (p.dx || p.dy)) { p.tx += p.dx; p.ty += p.dy; p.p = 1 - p.p; p.dx = w[0]; p.dy = w[1]; }
      return true;
    };
    const eatAt = (x, y) => {
      const i = y * MW + x;
      if (g.dots[i] !== "1") return;
      g.dots = g.dots.slice(0, i) + "0" + g.dots.slice(i + 1);
      g.eaten += 1;
      if (cell(x, y) === "o") {
        g.score += 50; g.fright = Math.max(2500, 7000 - g.level * 700); g.combo = 0; env.sfx("power");
        g.ghosts.forEach((gh) => { if (gh.state === "chase") { gh.state = "fright"; gh.dx = -gh.dx; gh.dy = -gh.dy; } });
      } else { g.score += 10; env.sfx("eat"); }
      if (g.eaten === 70 || g.eaten === 140) { g.fruit = 9000; }
    };
    const chooseGhost = (gh, i) => {
      const options = DIRS.filter(([dx, dy]) => passable(gh.tx + dx, gh.ty + dy, true) && !(dx === -gh.dx && dy === -gh.dy && (gh.dx || gh.dy)));
      let list = options.length ? options : DIRS.filter(([dx, dy]) => passable(gh.tx + dx, gh.ty + dy, true));
      if (gh.state === "chase" || gh.state === "eyes" || gh.state === "leave") {
        // kapı yalnız çıkış / dönüş durumunda geçilir
        if (gh.state === "chase") list = list.filter(([dx, dy]) => cell(gh.tx + dx, gh.ty + dy) !== "D");
        const t = ghostTarget(g, i);
        let best = list[0], bd = Infinity;
        list.forEach(([dx, dy]) => { const d = (gh.tx + dx - t[0]) ** 2 + (gh.ty + dy - t[1]) ** 2; if (d < bd) { bd = d; best = [dx, dy]; } });
        gh.dx = best[0]; gh.dy = best[1];
      } else {
        list = list.filter(([dx, dy]) => cell(gh.tx + dx, gh.ty + dy) !== "D");
        const pick = list[Math.floor(Math.random() * list.length)] || [0, 0];
        gh.dx = pick[0]; gh.dy = pick[1];
      }
    };
    g.update = (ms) => {
      const dt = Math.min(ms, 40);
      if (g.freeze > 0) { g.freeze -= dt; return; }
      g.t += dt; g.mouth += dt;
      if (g.fruit > 0) g.fruit -= dt;
      if (g.fright > 0) { g.fright -= dt; if (g.fright <= 0) g.ghosts.forEach((gh) => { if (gh.state === "fright") gh.state = "chase"; }); }
      const sp = 1 + (g.level - 1) * 0.05;
      // Pac-Man
      const p = g.pac;
      let move = 6.2 * sp * dt / 1000;
      const pick = () => {
        if (passable(p.tx + g.want[0], p.ty + g.want[1], false) && (g.want[0] || g.want[1])) { p.dx = g.want[0]; p.dy = g.want[1]; }
        else if (!passable(p.tx + p.dx, p.ty + p.dy, false)) { p.dx = 0; p.dy = 0; }
      };
      if (!p.dx && !p.dy) pick();
      while (move > 0 && (p.dx || p.dy)) {
        const step = Math.min(move, 1 - p.p);
        p.p += step; move -= step;
        if (p.p >= 1 - 1e-9) { p.tx += p.dx; p.ty += p.dy; p.p = 0; eatAt(p.tx, p.ty); pick(); }
      }
      // Meyve
      if (g.fruit > 0 && Math.abs(p.tx + p.dx * p.p - 10) < 0.6 && Math.abs(p.ty + p.dy * p.p - 11) < 0.6) { g.fruit = 0; g.score += 100 * g.level + 200; env.sfx("coin"); }
      // Hayaletler
      g.ghosts.forEach((gh, i) => {
        if (gh.state === "house") {
          gh.wait -= dt;
          gh.ty = 9; gh.p = 0; gh.dx = 0; gh.dy = 0;
          if (gh.wait <= 0) { gh.state = "leave"; gh.tx = 10; }
          return;
        }
        const speed = (gh.state === "eyes" ? 11 : gh.state === "fright" ? 3.6 : 5.4 * sp) * dt / 1000;
        let rest = speed;
        if (!gh.dx && !gh.dy) chooseGhost(gh, i);
        while (rest > 0 && (gh.dx || gh.dy)) {
          const step = Math.min(rest, 1 - gh.p);
          gh.p += step; rest -= step;
          if (gh.p >= 1 - 1e-9) {
            gh.tx += gh.dx; gh.ty += gh.dy; gh.p = 0;
            if (gh.state === "leave" && gh.ty <= 7) gh.state = g.fright > 0 ? "fright" : "chase";
            if (gh.state === "eyes" && gh.tx === 10 && gh.ty <= 8) { gh.state = "leave"; gh.dx = 0; gh.dy = 1; gh.ty = 9; gh.wait = 0; }
            chooseGhost(gh, i);
          }
        }
        // çarpışma
        const hx = gh.tx + gh.dx * gh.p, hy = gh.ty + gh.dy * gh.p;
        const px = p.tx + p.dx * p.p, py = p.ty + p.dy * p.p;
        if (Math.hypot(hx - px, hy - py) < 0.55) {
          if (gh.state === "fright") { gh.state = "eyes"; g.combo += 1; g.score += 100 * 2 ** g.combo; env.sfx("coin"); }
          else if (gh.state === "chase" || gh.state === "leave") {
            g.lives -= 1; env.sfx("die");
            if (g.lives <= 0) env.finish(); else pacLoad(g, false);
          }
        }
      });
      if (g.over) return;
      if (g.eaten >= total()) {
        g.level += 1; g.score += 500; env.sfx("win"); pacLoad(g, true);
      }
    };
    return g;
  }

  function drawPac(g, env) {
    const c = env.c();
    c.fillStyle = "#04040a"; c.fillRect(0, 0, VW, VH);
    c.save(); c.translate(MOX, MOY);
    for (let y = 0; y < MH; y += 1) {
      for (let x = 0; x < MW; x += 1) {
        const ch = cell(x, y), px = x * MT, py = y * MT;
        if (ch === "#") {
          c.fillStyle = "#16226b"; c.fillRect(px, py, MT, MT);
          c.fillStyle = "#2a3fd1"; c.fillRect(px + 2, py + 2, MT - 4, MT - 4);
          c.fillStyle = "#0b1240"; c.fillRect(px + 6, py + 6, MT - 12, MT - 12);
        } else if (ch === "D") { c.fillStyle = "#f9a8d4"; c.fillRect(px, py + MT / 2 - 2, MT, 4); }
        else if (g.dots[y * MW + x] === "1") {
          c.fillStyle = "#fde7b0";
          if (ch === "o") { c.beginPath(); c.arc(px + MT / 2, py + MT / 2, 7 + Math.sin(performance.now() / 150) * 1.5, 0, 7); c.fill(); }
          else { c.beginPath(); c.arc(px + MT / 2, py + MT / 2, 2.6, 0, 7); c.fill(); }
        }
      }
    }
    if (g.fruit > 0) { const fx = 10 * MT + MT / 2, fy = 11 * MT + MT / 2; c.fillStyle = "#ef4444"; c.beginPath(); c.arc(fx - 4, fy + 2, 6, 0, 7); c.arc(fx + 5, fy + 3, 6, 0, 7); c.fill(); c.strokeStyle = "#22c55e"; c.lineWidth = 2; c.beginPath(); c.moveTo(fx - 4, fy - 4); c.lineTo(fx + 2, fy - 10); c.lineTo(fx + 5, fy - 3); c.stroke(); }
    // pac
    const p = g.pac, px = (p.tx + p.dx * p.p + 0.5) * MT, py = (p.ty + p.dy * p.p + 0.5) * MT;
    const ang = Math.atan2(p.dy || 0, p.dx || 1), open = (p.dx || p.dy) ? Math.abs(Math.sin(g.mouth / 90)) * 0.55 : 0.2;
    c.fillStyle = "#ffe14a"; c.beginPath(); c.moveTo(px, py); c.arc(px, py, MT * 0.42, ang + open, ang + Math.PI * 2 - open); c.closePath(); c.fill();
    // hayaletler
    g.ghosts.forEach((gh, i) => {
      const x = (gh.tx + gh.dx * gh.p + 0.5) * MT, y = (gh.ty + gh.dy * gh.p + 0.5) * MT, r = MT * 0.42;
      const flash = gh.state === "fright" && g.fright < 2000 && Math.floor(performance.now() / 180) % 2;
      if (gh.state !== "eyes") {
        c.fillStyle = gh.state === "fright" ? (flash ? "#fff" : "#2f4bff") : GHOSTS[i].color;
        c.beginPath(); c.arc(x, y - 1, r, Math.PI, 0); c.lineTo(x + r, y + r);
        for (let k = 0; k < 4; k += 1) c.lineTo(x + r - (k + 0.5) * (r / 2), y + r - (k % 2 ? 0 : 4));
        c.lineTo(x - r, y + r); c.closePath(); c.fill();
      }
      c.fillStyle = "#fff"; c.beginPath(); c.arc(x - 5, y - 3, 4, 0, 7); c.arc(x + 5, y - 3, 4, 0, 7); c.fill();
      c.fillStyle = gh.state === "fright" ? "#fff" : "#1d4ed8"; c.beginPath(); c.arc(x - 5 + gh.dx * 1.8, y - 3 + gh.dy * 1.8, 2, 0, 7); c.arc(x + 5 + gh.dx * 1.8, y - 3 + gh.dy * 1.8, 2, 0, 7); c.fill();
    });
    c.restore();
    if (g.freeze > 0) env.text("HAZIR!", VW / 2, 316, 40, "#ffe14a", "center", 900);
    env.panel({ x: 1024, y: 0, w: 1024, h: 560 }, "rgba(250,204,21,0.12)");
    env.text("PAC-MAZE", 1094, 70, 46, "#fde047", "left", 900);
    env.stats([["Skor", g.score], ["Seviye", g.level], ["Can", "●".repeat(Math.max(0, g.lives)) || "-", "#fde047"], ["Rekor", g.best, env.CYAN]], 150);
    env.help(["WASD / ok tuşları yön · tüm noktaları ye", "Köşe hapı hayaletleri yenilebilir yapar · meyve bonus", "N: ses · Tab: kütüphane"]);
  }

  M.register({
    id: "pacmaze", name: "Pac-Maze", icon: "👻", color: "#facc15",
    desc: "Labirent, 4 hayalet, güç hapları ve meyve bonusu.",
    controls: ["WASD / ok tuşları  yön değiştir", "Köşelerdeki büyük hap = hayalet avı"],
    fields: ["lives", "level", "pac", "ghosts", "dots", "fruit", "fright", "mouth", "freeze"],
    make: makePac, draw: drawPac,
  });

  // =====================================================================================
  // 4) RETRO SPACE SHOOTER — dalgalar, siperler, güçlendirmeler, boss
  // =====================================================================================
  const SPR = [
    [["..X.....X..", "...X...X...", "..XXXXXXX..", ".XX.XXX.XX.", "XXXXXXXXXXX", "X.XXXXXXX.X", "X.X.....X.X", "...XX.XX..."], ["..X.....X..", "X..X...X..X", "X.XXXXXXX.X", "XXX.XXX.XXX", "XXXXXXXXXXX", ".XXXXXXXXX.", "..X.....X..", ".X.......X."]],
    [["...XXXX...", ".XXXXXXXX.", "XXXXXXXXXX", "XXX.XX.XXX", "XXXXXXXXXX", "..XX..XX..", ".XX.XX.XX.", "XX......XX"], ["...XXXX...", ".XXXXXXXX.", "XXXXXXXXXX", "XXX.XX.XXX", "XXXXXXXXXX", "..X.XX.X..", ".X..XX..X.", "..X....X.."]],
    [["....XX....", "...XXXX...", "..XXXXXX..", ".XX.XX.XX.", "XXXXXXXXXX", "..X.XX.X..", ".X......X.", "..X....X.."], ["....XX....", "...XXXX...", "..XXXXXX..", ".XX.XX.XX.", "XXXXXXXXXX", ".X.X..X.X.", "X........X", ".X......X."]],
  ];
  const ALIEN_COLORS = ["#4ade80", "#38bdf8", "#f472b6", "#fbbf24", "#a78bfa"];
  const FCOLS = 10, AW = 44, AH = 32, SPX = 62, SPY = 46;
  const BUNK_W = 11, BUNK_H = 6, BC = 8;
  const bunkerX = (i) => 100 + i * 230;

  function spawnWave(g) {
    const boss = g.wave % 5 === 0;
    g.boss = boss ? { x: 400, y: 80, w: 220, h: 90, hp: 30 + g.wave * 4, max: 30 + g.wave * 4, dir: 1, fire: 900 } : null;
    const rows = Math.min(5, 3 + Math.floor((g.wave - 1) / 2));
    g.rows = boss ? 0 : rows;
    g.aliens = boss ? "" : "1".repeat(FCOLS * rows);
    g.total = g.aliens.length;
    g.ox = 90; g.oy = 60; g.dir = 1; g.bullets = []; g.enemyBullets = []; g.powers = [];
    g.bunkers = "";
    for (let b = 0; b < 4; b += 1) for (let y = 0; y < BUNK_H; y += 1) for (let x = 0; x < BUNK_W; x += 1) {
      const notch = y >= 4 && x >= 3 && x <= 7;
      const round = y === 0 && (x === 0 || x === BUNK_W - 1);
      g.bunkers += notch || round ? "0" : "1";
    }
  }

  function makeShooter(env) {
    const g = { score: 0, over: false, lives: 3, wave: 1, best: env.best("shooter"), x: 512, cool: 0, inv: 0, dbl: 0, laser: 0, shield: 0, fireEnemy: 1200, anim: 0, msg: 0 };
    spawnWave(g);
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === " ") { fire(); return true; }
      return ["arrowleft", "arrowright", "a", "d"].includes(k);
    };
    function fire() {
      if (g.cool > 0 || g.over) return;
      const speed = g.laser > 0 ? 980 : 720;
      const mk = (dx) => g.bullets.push({ x: g.x + dx, y: 500, vy: -speed, pierce: g.laser > 0 });
      if (g.dbl > 0) { mk(-14); mk(14); } else mk(0);
      g.cool = g.laser > 0 ? 160 : 320; env.sfx("shoot");
    }
    function hitBunker(x, y) {
      for (let b = 0; b < 4; b += 1) {
        const bx = bunkerX(b), by = 410;
        const cx = Math.floor((x - bx) / BC), cy = Math.floor((y - by) / BC);
        if (cx < 0 || cy < 0 || cx >= BUNK_W || cy >= BUNK_H) continue;
        const i = b * BUNK_W * BUNK_H + cy * BUNK_W + cx;
        if (g.bunkers[i] === "1") { g.bunkers = g.bunkers.slice(0, i) + "0" + g.bunkers.slice(i + 1); return true; }
      }
      return false;
    }
    function hurt() {
      if (g.inv > 0) return;
      if (g.shield > 0) { g.shield = 0; g.inv = 600; env.sfx("hit"); return; }
      g.lives -= 1; g.inv = 1800; env.sfx("hit");
      if (g.lives <= 0) env.finish();
    }
    g.update = (ms) => {
      const dt = Math.min(ms, 40) / 1000;
      g.anim += ms; g.cool -= ms; g.inv -= ms;
      ["dbl", "laser"].forEach((k) => { if (g[k] > 0) g[k] -= ms; });
      if (g.msg > 0) g.msg -= ms;
      const dir = (down(env, "arrowright", "d") ? 1 : 0) - (down(env, "arrowleft", "a") ? 1 : 0);
      g.x = clamp(g.x + dir * 460 * dt, 30, VW - 30);
      if (down(env, " ")) fire();
      // oyuncu mermileri
      g.bullets.forEach((b) => { b.y += b.vy * dt; });
      // filo
      const alive = (g.aliens.match(/1/g) || []).length;
      if (!g.boss && alive > 0) {
        const ratio = 1 - alive / g.total;
        const speed = (50 + g.wave * 8) * (1 + ratio * 2.6);
        g.ox += g.dir * speed * dt;
        let minC = FCOLS, maxC = -1;
        for (let i = 0; i < g.aliens.length; i += 1) if (g.aliens[i] === "1") { const c = i % FCOLS; minC = Math.min(minC, c); maxC = Math.max(maxC, c); }
        if ((g.dir > 0 && g.ox + maxC * SPX + AW > VW - 20) || (g.dir < 0 && g.ox + minC * SPX < 20)) { g.dir = -g.dir; g.oy += 22; }
        // bunker erimesi / alt çizgi
        let lowest = 0;
        for (let i = 0; i < g.aliens.length; i += 1) if (g.aliens[i] === "1") lowest = Math.max(lowest, Math.floor(i / FCOLS));
        if (g.oy + lowest * SPY + AH > 470) { g.lives = 0; env.finish(); return; }
        g.fireEnemy -= ms;
        if (g.fireEnemy <= 0) {
          g.fireEnemy = Math.max(280, 1100 - g.wave * 70 - ratio * 400);
          const cols = [];
          for (let c = 0; c < FCOLS; c += 1) { for (let r = g.rows - 1; r >= 0; r -= 1) if (g.aliens[r * FCOLS + c] === "1") { cols.push([c, r]); break; } }
          const pick = cols[Math.floor(Math.random() * cols.length)];
          if (pick) g.enemyBullets.push({ x: g.ox + pick[0] * SPX + AW / 2, y: g.oy + pick[1] * SPY + AH, vy: 250 + g.wave * 12 });
        }
        // mermi - uzaylı
        g.bullets.forEach((b) => {
          if (b.dead) return;
          for (let i = 0; i < g.aliens.length; i += 1) {
            if (g.aliens[i] !== "1") continue;
            const ax = g.ox + (i % FCOLS) * SPX, ay = g.oy + Math.floor(i / FCOLS) * SPY;
            if (b.x > ax && b.x < ax + AW && b.y > ay && b.y < ay + AH) {
              g.aliens = g.aliens.slice(0, i) + "0" + g.aliens.slice(i + 1);
              g.score += (3 - Math.min(2, Math.floor(i / FCOLS / 2))) * 10 + 10; env.sfx("stomp");
              if (Math.random() < 0.12) g.powers.push({ x: ax + AW / 2, y: ay, kind: ["D", "L", "S"][Math.floor(Math.random() * 3)] });
              if (!b.pierce) { b.dead = true; break; }
            }
          }
        });
        if (alive === 1 && !(g.aliens.match(/1/g) || []).length) { /* dalga sonu aşağıda */ }
      }
      // boss
      if (g.boss) {
        const bs = g.boss;
        bs.x += bs.dir * (120 + g.wave * 6) * dt;
        if (bs.x < 20 || bs.x + bs.w > VW - 20) bs.dir = -bs.dir;
        bs.fire -= ms;
        if (bs.fire <= 0) {
          bs.fire = Math.max(500, 1100 - g.wave * 30);
          for (let i = -2; i <= 2; i += 1) g.enemyBullets.push({ x: bs.x + bs.w / 2 + i * 38, y: bs.y + bs.h, vy: 260, vx: i * 40 });
        }
        g.bullets.forEach((b) => {
          if (b.dead) return;
          if (b.x > bs.x && b.x < bs.x + bs.w && b.y > bs.y && b.y < bs.y + bs.h) { bs.hp -= 1; b.dead = !b.pierce; g.score += 15; env.sfx("stomp"); }
        });
        if (bs.hp <= 0) { g.score += 2000; g.boss = null; env.sfx("win"); }
      }
      // düşman mermileri
      g.enemyBullets.forEach((b) => { b.y += b.vy * dt; if (b.vx) b.x += b.vx * dt; });
      g.enemyBullets.forEach((b) => {
        if (b.dead) return;
        if (hitBunker(b.x, b.y + 6)) { b.dead = true; return; }
        if (b.y > 500 && b.y < 540 && Math.abs(b.x - g.x) < 24) { b.dead = true; hurt(); }
      });
      g.bullets.forEach((b) => { if (!b.dead && hitBunker(b.x, b.y)) { b.dead = !b.pierce; } if (b.y < -10) b.dead = true; });
      g.bullets = g.bullets.filter((b) => !b.dead);
      g.enemyBullets = g.enemyBullets.filter((b) => !b.dead && b.y < VH + 20);
      // güçlendirmeler
      g.powers.forEach((p) => {
        p.y += 130 * dt;
        if (!p.dead && p.y > 490 && p.y < 545 && Math.abs(p.x - g.x) < 30) {
          p.dead = true; env.sfx("power"); g.msg = 1200;
          if (p.kind === "D") g.dbl = 12000; else if (p.kind === "L") g.laser = 9000; else g.shield = 1;
        }
      });
      g.powers = g.powers.filter((p) => !p.dead && p.y < VH + 20);
      // dalga bitti mi
      if (!g.boss && !g.aliens.includes("1")) { g.wave += 1; g.score += 300; env.sfx("win"); spawnWave(g); g.msg = 1400; }
    };
    return g;
  }

  function drawShooter(g, env) {
    const c = env.c();
    c.fillStyle = "#04030d"; c.fillRect(0, 0, VW, VH);
    for (let i = 0; i < 60; i += 1) { c.fillStyle = "rgba(255,255,255," + (0.25 + (i % 5) * 0.12) + ")"; c.fillRect((i * 173) % VW, ((i * 97 + g.anim * (0.01 + (i % 4) * 0.01)) % VH), 2, 2); }
    // uzaylılar
    const frame = Math.floor(g.anim / 450) % 2;
    for (let i = 0; i < g.aliens.length; i += 1) {
      if (g.aliens[i] !== "1") continue;
      const col = i % FCOLS, rowI = Math.floor(i / FCOLS);
      const type = rowI === 0 ? 2 : rowI < 3 ? 1 : 0;
      const sprite = SPR[type][frame], ax = g.ox + col * SPX, ay = g.oy + rowI * SPY;
      c.fillStyle = ALIEN_COLORS[rowI % ALIEN_COLORS.length];
      sprite.forEach((line, y) => { for (let x = 0; x < line.length; x += 1) if (line[x] === "X") c.fillRect(ax + x * 4, ay + y * 4, 4, 4); });
    }
    if (g.boss) {
      const b = g.boss;
      c.fillStyle = "#7c3aed"; c.fillRect(b.x, b.y + 20, b.w, b.h - 30); c.fillStyle = "#a78bfa"; c.fillRect(b.x + 20, b.y, b.w - 40, 36);
      c.fillStyle = "#ef4444"; c.fillRect(b.x + 40, b.y + 40, 30, 22); c.fillRect(b.x + b.w - 70, b.y + 40, 30, 22);
      c.fillStyle = "#222"; c.fillRect(b.x + b.w / 2 - 8, b.y + b.h - 14, 16, 22);
      c.fillStyle = "#331"; c.fillRect(b.x, b.y - 14, b.w, 8); c.fillStyle = "#f43f5e"; c.fillRect(b.x, b.y - 14, b.w * Math.max(0, b.hp) / b.max, 8);
      env.text("BOSS", b.x + b.w / 2, b.y + 76, 16, "#fde68a", "center", 900);
    }
    // siperler
    for (let b = 0; b < 4; b += 1) for (let y = 0; y < BUNK_H; y += 1) for (let x = 0; x < BUNK_W; x += 1) {
      if (g.bunkers[b * BUNK_W * BUNK_H + y * BUNK_W + x] !== "1") continue;
      c.fillStyle = "#22c55e"; c.fillRect(bunkerX(b) + x * BC, 410 + y * BC, BC - 1, BC - 1);
    }
    // mermiler
    g.bullets.forEach((b) => { c.fillStyle = b.pierce ? "#e879f9" : "#fef08a"; c.fillRect(b.x - 2, b.y - 10, b.pierce ? 5 : 4, b.pierce ? 22 : 14); });
    g.enemyBullets.forEach((b) => { c.fillStyle = "#fb7185"; c.fillRect(b.x - 2, b.y - 8, 5, 16); });
    g.powers.forEach((p) => { const col = { D: "#22d3ee", L: "#e879f9", S: "#fbbf24" }[p.kind]; c.fillStyle = col; c.beginPath(); c.arc(p.x, p.y, 13, 0, 7); c.fill(); env.text(p.kind, p.x, p.y + 1, 16, "#111", "center", 900); });
    // oyuncu
    if (!(g.inv > 0 && Math.floor(g.anim / 90) % 2)) {
      c.fillStyle = "#e5e7eb"; c.beginPath(); c.moveTo(g.x, 500); c.lineTo(g.x + 24, 538); c.lineTo(g.x + 10, 532); c.lineTo(g.x - 10, 532); c.lineTo(g.x - 24, 538); c.closePath(); c.fill();
      c.fillStyle = "#38bdf8"; c.fillRect(g.x - 4, 510, 8, 14);
      if (g.shield > 0) { c.strokeStyle = "rgba(251,191,36,0.9)"; c.lineWidth = 3; c.beginPath(); c.arc(g.x, 522, 34, 0, 7); c.stroke(); }
    }
    hud(env, c, [["SKOR", g.score, 14], ["DALGA", g.wave, 200], ["CAN", g.lives, 380], [g.dbl > 0 ? "ÇİFT ATEŞ" : g.laser > 0 ? "LAZER" : "", "", 560]]);
    if (g.msg > 0) env.text(g.boss ? "BOSS DALGASI!" : "DALGA " + g.wave, VW / 2, 240, 52, "#fde68a", "center", 900);
    env.panel({ x: 1024, y: 0, w: 1024, h: 560 }, "rgba(56,189,248,0.12)");
    env.text("SPACE SHOOTER", 1094, 70, 46, "#7dd3fc", "left", 900);
    env.stats([["Skor", g.score], ["Dalga", g.wave], ["Can", "●".repeat(Math.max(0, g.lives)) || "-", "#7dd3fc"], ["Rekor", g.best, env.CYAN]], 150);
    env.help(["← → hareket · Boşluk ateş (basılı tut)", "D çift ateş · L lazer · S kalkan · 5. dalgada boss", "N: ses · Tab: kütüphane"]);
  }

  M.register({
    id: "shooter", name: "Space Shooter", icon: "🚀", color: "#38bdf8",
    desc: "Uzaylı filolarını vur, siperlerin arkasına saklan, boss'u yen.",
    controls: ["← → / A D  hareket", "Boşluk  ateş · güçlendirmeleri topla"],
    fields: ["lives", "wave", "x", "inv", "dbl", "laser", "shield", "anim", "msg", "aliens", "rows", "ox", "oy", "bunkers", "bullets", "enemyBullets", "powers", "boss"],
    make: makeShooter, draw: drawShooter,
  });

  // =====================================================================================
  // 5) BRICK BREAKER — çok top, büyük top, geniş raket, 5 bölüm
  // =====================================================================================
  const BB_COLS = 13, BB_W = 72, BB_H = 26, BB_GAP = 4, BB_OX = 20, BB_OY = 64;
  const BB_COLORS = ["#ef4444", "#f97316", "#facc15", "#4ade80", "#22d3ee", "#818cf8", "#e879f9", "#f472b6"];
  const BB_LEVELS = [
    () => Array.from({ length: 5 }, (_, r) => Array(BB_COLS).fill(1)),
    () => Array.from({ length: 6 }, (_, r) => Array.from({ length: BB_COLS }, (_, c) => ((r + c) % 2 ? 1 : 2))),
    () => Array.from({ length: 7 }, (_, r) => Array.from({ length: BB_COLS }, (_, c) => (c < r / 2 + 0 || c > BB_COLS - 1 - r / 2 ? 0 : (r === 0 && (c === 0 || c === BB_COLS - 1) ? 9 : 1 + (r % 2))))),
    () => Array.from({ length: 8 }, (_, r) => Array.from({ length: BB_COLS }, (_, c) => (r % 3 === 2 && c % 4 === 1 ? 9 : 1 + (r % 3)))),
    () => Array.from({ length: 8 }, (_, r) => Array.from({ length: BB_COLS }, (_, c) => ((c + r) % 5 === 0 ? 9 : 1 + ((r + c) % 3)))),
  ];
  const bbStr = (rows) => rows.map((row) => row.join("")).join("");

  function makeBricks(env) {
    const g = { score: 0, over: false, lives: 3, level: 1, best: env.best("bricks"), px: 512, pw: 130, wide: 0, bigT: 0, balls: [], stuck: true, powers: [], bricks: "", rows: 0, msg: 0 };
    function load() {
      const rows = BB_LEVELS[(g.level - 1) % BB_LEVELS.length]();
      g.rows = rows.length; g.bricks = bbStr(rows);
      g.powers = []; g.stuck = true; g.balls = [{ x: g.px, y: 520, vx: 0, vy: 0, r: 9 }]; g.msg = 1400;
    }
    load();
    const speed = () => 430 + (g.level - 1) * 28;
    function launch() {
      if (!g.stuck) return;
      g.stuck = false;
      const b = g.balls[0];
      const a = -Math.PI / 2 + rnd(-0.35, 0.35);
      b.vx = Math.cos(a) * speed(); b.vy = Math.sin(a) * speed();
      env.sfx("blip");
    }
    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (k === " ") { launch(); return true; }
      return ["arrowleft", "arrowright", "a", "d"].includes(k);
    };
    const setBrick = (i, v) => { g.bricks = g.bricks.slice(0, i) + v + g.bricks.slice(i + 1); };
    function breakBrick(i) {
      const hp = Number(g.bricks[i]);
      if (hp === 9) { env.sfx("bounce"); return; }
      setBrick(i, String(hp - 1));
      if (hp - 1 <= 0) {
        g.score += 10 * (1 + Math.floor(i / BB_COLS) % 3) + 10; env.sfx("coin");
        const r = Math.random();
        const cx = BB_OX + (i % BB_COLS) * (BB_W + BB_GAP) + BB_W / 2, cy = BB_OY + Math.floor(i / BB_COLS) * (BB_H + BB_GAP);
        if (r < 0.17) g.powers.push({ x: cx, y: cy, kind: ["B", "M", "W", "M", "W", "+"][Math.floor(Math.random() * 6)] });
      } else env.sfx("bounce");
    }
    g.update = (ms) => {
      const dt = Math.min(ms, 40) / 1000;
      if (g.msg > 0) g.msg -= ms;
      const dir = (down(env, "arrowright", "d") ? 1 : 0) - (down(env, "arrowleft", "a") ? 1 : 0);
      if (g.wide > 0) g.wide -= ms;
      if (g.bigT > 0) g.bigT -= ms;
      const targetW = g.wide > 0 ? 210 : 130;
      g.pw += (targetW - g.pw) * Math.min(1, dt * 8);
      g.px = clamp(g.px + dir * 720 * dt, g.pw / 2 + 8, VW - g.pw / 2 - 8);
      const R = g.bigT > 0 ? 17 : 9;
      if (g.stuck) { g.balls[0].x = g.px; g.balls[0].y = 520; }
      g.balls.forEach((b) => {
        b.r += (R - b.r) * Math.min(1, dt * 10);
        if (g.stuck) return;
        const steps = 3;
        for (let s = 0; s < steps; s += 1) {
          b.x += (b.vx * dt) / steps; b.y += (b.vy * dt) / steps;
          if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx); env.sfx("bounce"); }
          if (b.x > VW - b.r) { b.x = VW - b.r; b.vx = -Math.abs(b.vx); env.sfx("bounce"); }
          if (b.y < 40 + b.r) { b.y = 40 + b.r; b.vy = Math.abs(b.vy); env.sfx("bounce"); }
          // raket
          if (b.vy > 0 && b.y + b.r >= 536 && b.y - b.r <= 552 && b.x > g.px - g.pw / 2 - 4 && b.x < g.px + g.pw / 2 + 4) {
            const rel = clamp((b.x - g.px) / (g.pw / 2), -1, 1);
            const a = -Math.PI / 2 + rel * 1.05, sp = Math.min(speed() * 1.35, Math.hypot(b.vx, b.vy) + 6);
            b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp; b.y = 536 - b.r; env.sfx("bounce");
          }
          // tuğlalar
          for (let i = 0; i < g.bricks.length; i += 1) {
            if (g.bricks[i] === "0") continue;
            const x = BB_OX + (i % BB_COLS) * (BB_W + BB_GAP), y = BB_OY + Math.floor(i / BB_COLS) * (BB_H + BB_GAP);
            if (b.x + b.r > x && b.x - b.r < x + BB_W && b.y + b.r > y && b.y - b.r < y + BB_H) {
              const ox = Math.min(b.x + b.r - x, x + BB_W - (b.x - b.r)), oy = Math.min(b.y + b.r - y, y + BB_H - (b.y - b.r));
              if (ox < oy) b.vx = (b.x < x + BB_W / 2 ? -1 : 1) * Math.abs(b.vx); else b.vy = (b.y < y + BB_H / 2 ? -1 : 1) * Math.abs(b.vy);
              breakBrick(i);
              break;
            }
          }
        }
      });
      g.balls = g.balls.filter((b) => b.y < VH + 30);
      if (!g.stuck && !g.balls.length) {
        g.lives -= 1; env.sfx("die");
        if (g.lives <= 0) { env.finish(); return; }
        g.stuck = true; g.balls = [{ x: g.px, y: 520, vx: 0, vy: 0, r: 9 }]; g.wide = 0; g.bigT = 0;
      }
      // güçlendirmeler
      g.powers.forEach((p) => {
        p.y += 150 * dt;
        if (!p.dead && p.y > 530 && p.y < 560 && Math.abs(p.x - g.px) < g.pw / 2 + 12) {
          p.dead = true; env.sfx("power"); g.score += 25;
          if (p.kind === "B") g.bigT = 12000;
          else if (p.kind === "W") g.wide = 15000;
          else if (p.kind === "+") g.lives += 1;
          else if (p.kind === "M") {
            const src = g.balls[0] || { x: g.px, y: 500, vx: 100, vy: -400, r: 9 };
            const sp = Math.max(300, Math.hypot(src.vx, src.vy));
            [-0.5, 0.5].forEach((da) => { const a = Math.atan2(src.vy || -1, src.vx || 0) + da; g.balls.push({ x: src.x, y: src.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: src.r }); });
          }
        }
      });
      g.powers = g.powers.filter((p) => !p.dead && p.y < VH + 20);
      // bölüm sonu (kırılmaz tuğlalar sayılmaz)
      if (!/[1-8]/.test(g.bricks)) {
        g.level += 1; g.score += 300; env.sfx("win");
        if (g.level > 5) { g.score += 2000; env.finish(); return; }
        load();
      }
    };
    return g;
  }

  function drawBricks(g, env) {
    const c = env.c();
    const bg = c.createLinearGradient(0, 0, 0, VH);
    bg.addColorStop(0, "#0b0820"); bg.addColorStop(1, "#1a0f3a");
    c.fillStyle = bg; c.fillRect(0, 0, VW, VH);
    for (let i = 0; i < g.bricks.length; i += 1) {
      const ch = g.bricks[i];
      if (ch === "0") continue;
      const x = BB_OX + (i % BB_COLS) * (BB_W + BB_GAP), y = BB_OY + Math.floor(i / BB_COLS) * (BB_H + BB_GAP);
      const hp = Number(ch);
      c.fillStyle = hp === 9 ? "#6b7280" : BB_COLORS[(Math.floor(i / BB_COLS) + (i % BB_COLS)) % BB_COLORS.length];
      c.globalAlpha = hp === 9 ? 1 : 0.55 + hp * 0.15;
      c.fillRect(x, y, BB_W, BB_H);
      c.globalAlpha = 1;
      c.fillStyle = "rgba(255,255,255,0.28)"; c.fillRect(x, y, BB_W, 5);
      if (hp === 9) { c.strokeStyle = "#d1d5db"; c.lineWidth = 2; c.strokeRect(x + 1, y + 1, BB_W - 2, BB_H - 2); }
      else if (hp > 1) { c.fillStyle = "rgba(0,0,0,0.35)"; for (let k = 0; k < hp - 1; k += 1) c.fillRect(x + BB_W - 14 - k * 10, y + BB_H - 9, 6, 5); }
    }
    g.powers.forEach((p) => { const col = { B: "#fb923c", M: "#22d3ee", W: "#4ade80", "+": "#f43f5e" }[p.kind]; c.fillStyle = col; c.fillRect(p.x - 18, p.y - 10, 36, 20); env.text(p.kind, p.x, p.y + 1, 16, "#111", "center", 900); });
    const grad = c.createLinearGradient(0, 536, 0, 552);
    grad.addColorStop(0, "#e5e7eb"); grad.addColorStop(1, "#6366f1");
    c.fillStyle = grad; c.fillRect(g.px - g.pw / 2, 536, g.pw, 14);
    g.balls.forEach((b) => { c.fillStyle = "#fff"; c.shadowColor = "#a5b4fc"; c.shadowBlur = 12; c.beginPath(); c.arc(b.x, b.y, b.r, 0, 7); c.fill(); c.shadowBlur = 0; });
    hud(env, c, [["SKOR", g.score, 14], ["BÖLÜM", g.level + "/5", 200], ["CAN", g.lives, 400], [g.bigT > 0 ? "BÜYÜK TOP" : "", "", 560], [g.wide > 0 ? "GENİŞ RAKET" : "", "", 760]]);
    if (g.stuck) env.text("Boşluk: topu fırlat", VW / 2, 440, 28, "#c7c9d1", "center", 700);
    if (g.msg > 0) env.text("BÖLÜM " + g.level, VW / 2, 300, 56, "#fff", "center", 900);
    env.panel({ x: 1024, y: 0, w: 1024, h: 560 }, "rgba(129,140,248,0.14)");
    env.text("BRICK BREAKER", 1094, 70, 46, "#a5b4fc", "left", 900);
    env.stats([["Skor", g.score], ["Bölüm", g.level + "/5"], ["Can", "●".repeat(Math.max(0, g.lives)) || "-", "#a5b4fc"], ["Rekor", g.best, env.CYAN]], 150);
    env.help(["← → raket · Boşluk fırlat", "B büyük top · M çoklu top · W geniş raket · + can", "N: ses · Tab: kütüphane"]);
  }

  M.register({
    id: "bricks", name: "Brick Breaker", icon: "🧨", color: "#818cf8",
    desc: "Atari tuğla kırma: çoklu top, büyük top, geniş raket, 5 bölüm.",
    controls: ["← → / A D  raket", "Boşluk  topu fırlat · düşen güçlendirmeleri yakala"],
    fields: ["lives", "level", "px", "pw", "wide", "bigT", "balls", "stuck", "powers", "bricks", "msg"],
    make: makeBricks, draw: drawBricks,
  });
})();
