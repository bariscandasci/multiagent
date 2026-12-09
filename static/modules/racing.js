// BCD Racing v2: Oyun Odası konsol TV'sinde oynanan sözde-3B (OutRun tarzı) araba yarışı.
// Saf canvas 2D, harici kütüphane yok. minigames.js motoruna register() ile bağlanır. Çizim yalnızca oyun
// durumuna (g) bağlıdır: izleyiciler aynı çizimi yayın verisiyle yapar (parçacıklar yalnız oynayanda görünür).
// Araba ve dekor sprite'ları bir kez ekran dışı tuvallere çizilip önbelleğe alınır.
(function () {
  "use strict";
  const M = window.bcdMiniGames;
  if (!M || !M.register) return;
  const VW = 1024;
  const VH = 560;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const SEG = 200;
  const ROAD_W = 2000;
  const RUMBLE = 3;
  const LANES = 3;
  const CAM_H = 1000;
  const BASE_DEPTH = 1 / Math.tan((100 / 2) * Math.PI / 180);
  const PLAYER_Z = CAM_H * BASE_DEPTH;
  const DRAW_DIST = 120;
  const MAX_SPEED = SEG * 60;
  const STEP = 1 / 60;
  const CENTRIFUGAL = 0.32;

  // ---------------------------------------------------------------- Pist tanımları
  const E = { in: (a, b, p) => a + (b - a) * p * p, out: (a, b, p) => a + (b - a) * (1 - (1 - p) * (1 - p)), both: (a, b, p) => a + (b - a) * (-Math.cos(p * Math.PI) / 2 + 0.5) };
  const S = 25;
  const TRACKS = [
    {
      id: "neon", name: "Neon Şehir", desc: "Gece yarısı, neon tabelalar, geniş virajlar.", level: "Kolay",
      sky: ["#06021a", "#3d0f66", "#c0268f"], sun: "#ff4fd8", far: ["#1b0a38", "#2a0f52"], near: ["#120626", "#1d0b3a"],
      grass: ["#0e051a", "#140722"], road: ["#26223a", "#2e2945"], rumble: ["#ff2fb3", "#22d3ee"], lane: "#e9d5ff", fog: "#241046",
      night: true, scenery: "tower", small: "board", weather: "rain", ai: 0.94,
      build: [[S, S, S, 0, 0], [S, 50, S, 2, 0], [S, S, S, 0, 20], [S, 40, S, -3, -20], [S, S, S, 0, 0], [30, 60, 30, 4, 0], [S, 30, S, -2, 25], [S, 40, S, 0, -25], [S, 50, S, -4, 0], [S, S, S, 3, 0], [S, 70, S, 0, 0], [S, S, S, -3, 0]],
    },
    {
      id: "desert", name: "Çöl Yolu", desc: "Gün batımı, kumul tepeleri ve sert kıvrımlar.", level: "Orta",
      sky: ["#4a2a6a", "#ff7a3a", "#ffd9a0"], sun: "#fff0b8", far: ["#d98a4a", "#b86a33"], near: ["#a85a2b", "#8c4620"],
      grass: ["#dba55c", "#d09952"], road: ["#6a6a70", "#757579"], rumble: ["#ffffff", "#d33a2c"], lane: "#fff", fog: "#f2bd7a",
      night: false, scenery: "cactus", small: "rock", weather: "", ai: 0.97,
      build: [[S, S, S, 0, 0], [S, 40, S, 0, 40], [S, S, S, 4, -40], [S, 30, S, -5, 20], [S, 40, S, 0, 60], [S, 30, S, 3, -60], [S, S, S, -3, 0], [S, 40, S, 6, 30], [S, 30, S, -6, -30], [S, 50, S, 0, 40], [S, 30, S, 4, -40], [S, S, S, -2, 0], [S, 40, S, 0, 20], [S, 30, S, 5, -20]],
    },
    {
      id: "coast", name: "Sahil Yolu", desc: "Palmiyeler, deniz kenarı, uzun hızlı düzlükler.", level: "Orta",
      sky: ["#1e7bff", "#6cc0ff", "#d4f0ff"], sun: "#fffbe0", far: ["#5db3d6", "#3c97bd"], near: ["#2d8f7b", "#237a6a"],
      grass: ["#2fb56c", "#29a863"], road: ["#585a64", "#62646e"], rumble: ["#ffffff", "#2563eb"], lane: "#fff", fog: "#cdeeff",
      night: false, scenery: "palm", small: "bush", weather: "", ai: 1.0,
      build: [[S, 80, S, 0, 0], [S, 40, S, 3, 20], [S, S, S, 0, -20], [S, 40, S, -4, 40], [S, 60, S, 0, -40], [S, 40, S, 5, 0], [S, S, S, -2, 25], [S, 70, S, 0, -25], [S, 30, S, -5, 0], [S, S, S, 2, 0], [S, 90, S, 0, 0], [S, 30, S, 4, 30], [S, 40, S, -3, -30]],
    },
    {
      id: "snow", name: "Karlı Dağ", desc: "Dar virajlar, dik inişler. Uzmanlar için.", level: "Zor",
      sky: ["#5a86b8", "#a9c8e4", "#f1f7fc"], sun: "#ffffff", far: ["#b7cfe6", "#9ab8d4"], near: ["#8aa7c2", "#6f8fad"],
      grass: ["#eef4fa", "#dde9f3"], road: ["#454953", "#4f535d"], rumble: ["#d9232d", "#ffffff"], lane: "#fff", fog: "#dfeaf5",
      night: false, scenery: "pine", small: "rock", weather: "snow", ai: 1.03,
      build: [[S, S, S, 0, 0], [S, 30, S, 5, 40], [S, 30, S, -6, 60], [S, S, S, 0, -60], [S, 30, S, 6, -40], [S, 40, S, -4, 40], [S, 30, S, 7, 0], [S, 30, S, -7, 30], [S, 40, S, 0, -50], [S, 30, S, 5, 50], [S, S, S, -5, -50], [S, 40, S, 4, 0], [S, 30, S, -6, 30], [S, 30, S, 0, -30]],
    },
  ];
  const CARS = [
    { id: "red", name: "Kırmızı Şimşek", color: "#ef4444", dark: "#7f1d1d", accent: "#ffffff", top: 1.0, acc: 1.0, hnd: 0.95, note: "Dengeli, her pistte güvenilir" },
    { id: "blue", name: "Mavi Fırtına", color: "#3b82f6", dark: "#1e3a8a", accent: "#fde68a", top: 0.95, acc: 1.15, hnd: 1.1, note: "Hızlı kalkış, çevik" },
    { id: "gold", name: "Altın Kaplan", color: "#facc15", dark: "#854d0e", accent: "#111111", top: 1.07, acc: 0.85, hnd: 0.8, note: "En yüksek son hız" },
    { id: "violet", name: "Mor Hayalet", color: "#a855f7", dark: "#581c87", accent: "#22d3ee", top: 0.92, acc: 1.0, hnd: 1.3, note: "Keskin yol tutuşu" },
  ];
  const RIVALS = [
    { n: "Rüzgar", c: "#10b981", d: "#065f46" }, { n: "Kıvılcım", c: "#f97316", d: "#7c2d12" }, { n: "Şahin", c: "#e5e7eb", d: "#4b5563" },
    { n: "Fırtına", c: "#ec4899", d: "#831843" }, { n: "Kaplan", c: "#22d3ee", d: "#155e75" },
  ];
  const LAP_OPTIONS = [1, 3, 5];
  const DIFFS = [{ n: "Kolay", k: 0.93 }, { n: "Normal", k: 1.0 }, { n: "Zor", k: 1.06 }];

  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  // ---------------------------------------------------------------- Pist üretimi (önbellekli)
  const built = {};
  function buildTrack(def) {
    if (built[def.id]) return built[def.id];
    const segs = [];
    let lastY = 0;
    const add = (curve, y) => {
      const n = segs.length;
      segs.push({ index: n, curve, y0: lastY, y1: y, sprites: [], pads: 0, padO: 0, cones: null, color: Math.floor(n / RUMBLE) % 2 });
      lastY = y;
    };
    const road = (enter, hold, leave, curve, hill) => {
      const startY = lastY;
      const endY = startY + hill * SEG;
      const total = enter + hold + leave;
      for (let n = 0; n < enter; n += 1) add(E.in(0, curve, n / enter), E.both(startY, endY, n / total));
      for (let n = 0; n < hold; n += 1) add(curve, E.both(startY, endY, (enter + n) / total));
      for (let n = 0; n < leave; n += 1) add(E.out(curve, 0, n / leave), E.both(startY, endY, (enter + hold + n) / total));
    };
    def.build.forEach((b) => road(b[0], b[1], b[2], b[3], b[4]));
    road(30, 30, 30, 0, -lastY / SEG);
    const rand = rng(def.id.length * 7919 + def.id.charCodeAt(0) * 31);
    const len = segs.length;
    for (let n = 8; n < len - 8; n += 3 + Math.floor(rand() * 5)) {
      const side = rand() < 0.5 ? -1 : 1;
      segs[n].sprites.push({ k: "main", o: side * (1.45 + rand() * 1.7), s: 0.55 + rand() * 0.75, v: Math.floor(rand() * 3) });
      if (rand() < 0.4) segs[n].sprites.push({ k: "main", o: -side * (1.5 + rand() * 1.9), s: 0.5 + rand() * 0.6, v: Math.floor(rand() * 3) });
      if (rand() < 0.5) segs[n + 1].sprites.push({ k: "small", o: side * (1.3 + rand() * 0.6), s: 0.25 + rand() * 0.25, v: Math.floor(rand() * 3) });
    }
    for (let n = 10; n < len - 10; n += 12) {
      segs[n].sprites.push({ k: "lamp", o: -1.28, s: 0.3, v: 0 });
      segs[n + 6].sprites.push({ k: "lamp", o: 1.28, s: 0.3, v: 1 });
    }
    for (let n = 14; n < len - 14; n += 1) {
      if (Math.abs(segs[n].curve) >= 4 && Math.abs(segs[n - 1].curve) < Math.abs(segs[n].curve) && n % 2 === 0) {
        const dir = segs[n].curve > 0 ? 1 : -1;
        [0, 4, 8].forEach((d) => segs[n + d] && segs[n + d].sprites.push({ k: dir > 0 ? "signR" : "signL", o: -dir * 1.4, s: 0.42, v: 0 }));
      }
    }
    for (let n = 70; n < len - 60; n += 90 + Math.floor(rand() * 60)) {
      const o = (rand() - 0.5) * 1.1;
      for (let i = 0; i < 6; i += 1) { segs[n + i].pads = 1 + (Math.floor(i / 2) % 2); segs[n + i].padO = o; }
    }
    for (let n = 110; n < len - 80; n += 130 + Math.floor(rand() * 90)) {
      const o = (rand() - 0.5) * 1.3;
      [0, 2, 4].forEach((d) => { segs[n + d].cones = { o: o + (d - 2) * 0.03, hit: false }; });
    }
    // mini harita: viraj integrali, uçlar kapanacak şekilde düzeltilir
    const raw = [];
    let hx = 0; let x = 0; let y = 0;
    segs.forEach((sg) => { hx += sg.curve * 0.0018; x += Math.cos(hx); y += Math.sin(hx); raw.push([x, y]); });
    const ex = raw[raw.length - 1][0]; const ey = raw[raw.length - 1][1];
    const all = raw.map(([px, py], i) => [px - (ex * i) / raw.length, py - (ey * i) / raw.length]);
    let minX = 1e9; let maxX = -1e9; let minY = 1e9; let maxY = -1e9;
    all.forEach(([px, py]) => { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); });
    const track = { def, segs, length: len * SEG, map: { pts: all.filter((_, i) => i % 6 === 0), minX, maxX, minY, maxY, all } };
    built[def.id] = track;
    return track;
  }
  const trackOf = (g) => buildTrack(TRACKS[g.mapIdx] || TRACKS[0]);

  // ---------------------------------------------------------------- Sprite üretimi
  const sprites = {};
  const cv = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  function shade(hex, amount) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => clamp(Math.round(v + amount), 0, 255);
    return "rgb(" + f(n >> 16) + "," + f((n >> 8) & 255) + "," + f(n & 255) + ")";
  }
  function vgrad(c, y0, y1, stops) {
    const g = c.createLinearGradient(0, y0, 0, y1);
    stops.forEach(([p, col]) => g.addColorStop(p, col));
    return g;
  }

  // Arkadan görünen araba (320 x 190)
  function carSprite(color, dark, accent) {
    const key = "car:" + color;
    if (sprites[key]) return sprites[key];
    const W = 320; const H = 190;
    const can = cv(W, H); const c = can.getContext("2d");
    [10, 262].forEach((x) => {
      c.fillStyle = vgrad(c, 92, 188, [[0, "#1b1b22"], [1, "#050507"]]);
      rr(c, x, 92, 48, 96, 12); c.fill();
      c.strokeStyle = "rgba(255,255,255,0.12)"; c.lineWidth = 2;
      for (let i = 0; i < 6; i += 1) { c.beginPath(); c.moveTo(x + 6, 104 + i * 14); c.lineTo(x + 42, 104 + i * 14); c.stroke(); }
    });
    c.fillStyle = "#08080b"; rr(c, 52, 138, 216, 46, 8); c.fill();
    c.strokeStyle = "rgba(255,255,255,0.1)"; c.lineWidth = 3;
    for (let i = 0; i < 9; i += 1) { c.beginPath(); c.moveTo(70 + i * 22, 150); c.lineTo(70 + i * 22, 182); c.stroke(); }
    [112, 208].forEach((x) => {
      const g = c.createRadialGradient(x, 166, 2, x, 166, 17);
      g.addColorStop(0, "#050505"); g.addColorStop(0.55, "#2a2a30"); g.addColorStop(0.8, "#cfd3dc"); g.addColorStop(1, "#6b7280");
      c.fillStyle = g; c.beginPath(); c.arc(x, 166, 17, 0, Math.PI * 2); c.fill();
    });
    c.fillStyle = vgrad(c, 92, 150, [[0, shade(color, 40)], [0.45, color], [1, dark]]);
    c.beginPath(); c.moveTo(20, 150); c.quadraticCurveTo(14, 112, 40, 94); c.lineTo(280, 94); c.quadraticCurveTo(306, 112, 300, 150); c.closePath(); c.fill();
    c.fillStyle = vgrad(c, 60, 98, [[0, shade(color, 60)], [1, color]]);
    c.beginPath(); c.moveTo(38, 96); c.quadraticCurveTo(52, 66, 84, 62); c.lineTo(236, 62); c.quadraticCurveTo(268, 66, 282, 96); c.closePath(); c.fill();
    c.fillStyle = "rgba(255,255,255,0.16)";
    c.beginPath(); c.moveTo(70, 70); c.lineTo(250, 70); c.lineTo(264, 92); c.lineTo(56, 92); c.closePath(); c.fill();
    c.fillStyle = accent; c.globalAlpha = 0.9; c.fillRect(148, 64, 24, 30); c.globalAlpha = 1;
    c.fillStyle = vgrad(c, 20, 66, [[0, shade(color, 55)], [1, color]]);
    c.beginPath(); c.moveTo(80, 64); c.quadraticCurveTo(92, 24, 116, 20); c.lineTo(204, 20); c.quadraticCurveTo(228, 24, 240, 64); c.closePath(); c.fill();
    c.fillStyle = vgrad(c, 26, 62, [[0, "#1e2a44"], [0.5, "#0a0f1e"], [1, "#05070f"]]);
    c.beginPath(); c.moveTo(94, 60); c.quadraticCurveTo(103, 32, 121, 29); c.lineTo(199, 29); c.quadraticCurveTo(217, 32, 226, 60); c.closePath(); c.fill();
    c.fillStyle = "rgba(255,255,255,0.14)";
    c.beginPath(); c.moveTo(112, 58); c.lineTo(128, 31); c.lineTo(150, 31); c.lineTo(134, 58); c.closePath(); c.fill();
    c.fillStyle = "#0c0c10"; c.fillRect(104, 44, 8, 22); c.fillRect(208, 44, 8, 22);
    c.fillStyle = vgrad(c, 32, 50, [[0, "#2b2b34"], [1, "#0a0a0e"]]);
    rr(c, 30, 32, 260, 18, 5); c.fill();
    c.fillStyle = accent; c.globalAlpha = 0.85; c.fillRect(34, 32, 252, 3); c.globalAlpha = 1;
    c.fillStyle = "#0a0a0e"; c.fillRect(24, 24, 10, 44); c.fillRect(286, 24, 10, 44);
    c.fillStyle = vgrad(c, 100, 126, [[0, "#ff4a4a"], [1, "#a30f0f"]]);
    rr(c, 40, 100, 78, 24, 8); c.fill(); rr(c, 202, 100, 78, 24, 8); c.fill();
    c.fillStyle = "#c01818"; c.fillRect(118, 108, 84, 7);
    c.fillStyle = "rgba(255,255,255,0.35)"; c.fillRect(46, 103, 64, 3); c.fillRect(208, 103, 64, 3);
    c.fillStyle = "#e5e7eb"; rr(c, 134, 124, 52, 14, 3); c.fill();
    c.fillStyle = "#111"; c.font = "800 11px sans-serif"; c.textAlign = "center"; c.fillText("BCD", 160, 135);
    sprites[key] = can;
    return can;
  }

  function sceneryCanvas(def, kind, v) {
    const key = def.id + ":" + kind + ":" + v;
    if (sprites[key]) return sprites[key];
    const r = rng(def.id.charCodeAt(0) * 97 + v * 13 + kind.length * 5);
    let can; let c;
    if (kind === "lamp") {
      can = cv(120, 360); c = can.getContext("2d");
      c.fillStyle = vgrad(c, 0, 360, [[0, "#9aa1b3"], [1, "#4b5160"]]);
      c.fillRect(54, 40, 10, 320);
      c.beginPath(); c.moveTo(54, 40); c.quadraticCurveTo(58, 8, v ? 20 : 100, 12); c.lineTo(v ? 20 : 100, 20); c.quadraticCurveTo(66, 24, 64, 50); c.fill();
      c.fillStyle = def.night ? "#fff2c4" : "#e5e7eb"; rr(c, v ? 6 : 86, 10, 28, 14, 5); c.fill();
    } else if (kind === "signL" || kind === "signR") {
      can = cv(200, 220); c = can.getContext("2d");
      c.fillStyle = "#555b6a"; c.fillRect(60, 140, 10, 80); c.fillRect(130, 140, 10, 80);
      c.fillStyle = "#111318"; rr(c, 8, 30, 184, 118, 10); c.fill();
      c.fillStyle = "#facc15"; rr(c, 14, 36, 172, 106, 8); c.fill();
      c.strokeStyle = "#111318"; c.lineWidth = 16; c.lineJoin = "miter";
      const dir = kind === "signR" ? 1 : -1;
      [-34, 22].forEach((ox) => { c.beginPath(); c.moveTo(100 + ox - dir * 18, 56); c.lineTo(100 + ox + dir * 18, 89); c.lineTo(100 + ox - dir * 18, 122); c.stroke(); });
    } else if (def.scenery === "tower" && kind === "main") {
      const H = [420, 540, 360][v]; can = cv(220, H + 20); c = can.getContext("2d");
      c.fillStyle = vgrad(c, 20, H, [[0, "#2c1457"], [1, "#0f0522"]]); c.fillRect(20, 20, 180, H - 20);
      c.fillStyle = "rgba(255,255,255,0.08)"; c.fillRect(20, 20, 10, H - 20);
      const cols = ["#ffd27a", "#7ae7ff", "#ff7ad9"];
      for (let row = 0; row < Math.floor((H - 70) / 34); row += 1) for (let col = 0; col < 5; col += 1) {
        if (r() < 0.38) continue;
        c.fillStyle = cols[Math.floor(r() * 3)]; c.globalAlpha = 0.5 + r() * 0.5;
        c.fillRect(34 + col * 33, 56 + row * 34, 18, 18);
      }
      c.globalAlpha = 1;
      c.fillStyle = def.rumble[v % 2]; c.shadowColor = c.fillStyle; c.shadowBlur = 18; c.fillRect(20, 28, 180, 8); c.shadowBlur = 0;
      c.fillStyle = "#ff3b3b"; c.fillRect(108, 2, 4, 20); c.beginPath(); c.arc(110, 4, 5, 0, 7); c.fill();
    } else if (def.scenery === "tower" && kind === "small") {
      can = cv(260, 220); c = can.getContext("2d");
      c.fillStyle = "#444a5a"; c.fillRect(120, 120, 12, 100);
      const col = [def.rumble[0], def.rumble[1], "#facc15"][v];
      c.fillStyle = "#0b0716"; rr(c, 14, 20, 232, 104, 10); c.fill();
      c.strokeStyle = col; c.shadowColor = col; c.shadowBlur = 16; c.lineWidth = 5; rr(c, 20, 26, 220, 92, 8); c.stroke(); c.shadowBlur = 0;
      c.fillStyle = col; c.font = "900 52px sans-serif"; c.textAlign = "center"; c.fillText(["BCD", "RACE", "NEON"][v], 130, 88);
    } else if (def.scenery === "cactus" && kind === "main") {
      can = cv(220, 380); c = can.getContext("2d");
      const body = (x, y, w, h) => { c.fillStyle = vgrad(c, y, y + h, [[0, "#58b84c"], [1, "#2c7a33"]]); rr(c, x, y, w, h, w / 2); c.fill(); c.fillStyle = "rgba(0,0,0,0.18)"; c.fillRect(x + w * 0.62, y + 6, w * 0.12, h - 12); c.fillStyle = "rgba(255,255,255,0.15)"; c.fillRect(x + w * 0.2, y + 6, w * 0.1, h - 12); };
      body(90, 30, 40, 340);
      if (v !== 1) { body(34, 130, 26, 90); body(34, 196, 80, 26); }
      if (v !== 0) { body(160, 90, 26, 100); body(106, 166, 80, 26); }
      c.fillStyle = "#f472b6"; c.beginPath(); c.arc(110, 30, 9, 0, 7); c.fill();
    } else if (def.scenery === "cactus" && kind === "small") {
      can = cv(200, 120); c = can.getContext("2d");
      c.fillStyle = vgrad(c, 20, 120, [[0, "#b8855a"], [1, "#7c5233"]]);
      c.beginPath(); c.moveTo(10, 118); c.lineTo(34, 54); c.lineTo(70, 28); c.lineTo(120, 40); c.lineTo(168, 86); c.lineTo(190, 118); c.closePath(); c.fill();
      c.fillStyle = "rgba(255,255,255,0.18)"; c.beginPath(); c.moveTo(34, 54); c.lineTo(70, 28); c.lineTo(86, 70); c.closePath(); c.fill();
    } else if (def.scenery === "palm" && kind === "main") {
      can = cv(320, 420); c = can.getContext("2d");
      c.strokeStyle = "#6b4a2b"; c.lineWidth = 20; c.lineCap = "round";
      c.beginPath(); c.moveTo(150, 416); c.quadraticCurveTo(170 + v * 10, 250, 160, 120); c.stroke();
      c.strokeStyle = "rgba(0,0,0,0.25)"; c.lineWidth = 3;
      for (let i = 0; i < 12; i += 1) { c.beginPath(); c.moveTo(140, 400 - i * 24); c.lineTo(166, 396 - i * 24); c.stroke(); }
      for (let i = -3; i <= 3; i += 1) {
        const ex = 160 + i * 52; const ey = 130 + Math.abs(i) * 24;
        c.fillStyle = vgrad(c, 40, 190, [[0, "#35c26a"], [1, "#17773f"]]);
        c.beginPath(); c.moveTo(160, 120); c.quadraticCurveTo(160 + i * 28, 36 - (3 - Math.abs(i)) * 6, ex, ey); c.quadraticCurveTo(160 + i * 26, 78, 160, 128); c.fill();
      }
      c.fillStyle = "#4a2f17"; c.beginPath(); c.arc(150, 130, 8, 0, 7); c.arc(170, 132, 8, 0, 7); c.fill();
    } else if (def.scenery === "palm" && kind === "small") {
      can = cv(200, 120); c = can.getContext("2d");
      [[60, 80, 44], [110, 70, 52], [150, 88, 38]].forEach(([x, y, rad]) => { c.fillStyle = vgrad(c, y - rad, y + rad, [[0, "#3fcf72"], [1, "#1a7a40"]]); c.beginPath(); c.arc(x, y, rad, 0, 7); c.fill(); });
      c.fillStyle = ["#f472b6", "#fde047", "#fb7185"][v];
      for (let i = 0; i < 9; i += 1) { c.beginPath(); c.arc(40 + r() * 120, 40 + r() * 60, 5, 0, 7); c.fill(); }
    } else if (def.scenery === "pine" && kind === "main") {
      can = cv(260, 420); c = can.getContext("2d");
      c.fillStyle = "#5a3b22"; c.fillRect(120, 340, 20, 80);
      for (let i = 0; i < 4; i += 1) {
        const y = 24 + i * 78; const w = 70 + i * 28;
        c.fillStyle = vgrad(c, y, y + 120, [[0, "#2f8a58"], [1, "#134b32"]]);
        c.beginPath(); c.moveTo(130, y); c.lineTo(130 + w, y + 120); c.lineTo(130 - w, y + 120); c.closePath(); c.fill();
        c.fillStyle = "rgba(255,255,255,0.92)";
        c.beginPath(); c.moveTo(130, y); c.lineTo(130 + w * 0.5, y + 60); c.quadraticCurveTo(130, y + 48, 130 - w * 0.5, y + 60); c.closePath(); c.fill();
      }
    } else {
      can = cv(200, 120); c = can.getContext("2d");
      const snow = def.scenery === "pine";
      c.fillStyle = vgrad(c, 24, 120, [[0, snow ? "#aeb8c6" : "#8a8a96"], [1, snow ? "#6b7585" : "#4b4b57"]]);
      c.beginPath(); c.moveTo(8, 118); c.lineTo(40, 50); c.lineTo(86, 24); c.lineTo(140, 44); c.lineTo(188, 118); c.closePath(); c.fill();
      if (snow) { c.fillStyle = "#fff"; c.beginPath(); c.moveTo(40, 50); c.lineTo(86, 24); c.lineTo(140, 44); c.lineTo(110, 56); c.lineTo(80, 48); c.closePath(); c.fill(); }
    }
    sprites[key] = can;
    return can;
  }

  function layerCanvas(def, which) {
    const key = def.id + ":layer:" + which;
    if (sprites[key]) return sprites[key];
    const W = 2048; const H = 260;
    const can = cv(W, H); const c = can.getContext("2d");
    const r = rng(def.id.charCodeAt(1) * 31 + which * 7);
    const cols = which === 0 ? def.far : def.near;
    if (def.scenery === "tower") {
      let x = 0;
      while (x < W) {
        const w = 50 + r() * 90; const h = (which === 0 ? 60 : 40) + r() * (which === 0 ? 150 : 100);
        c.fillStyle = vgrad(c, H - h, H, [[0, cols[1]], [1, cols[0]]]);
        c.fillRect(x, H - h, w, h);
        if (which === 0) {
          for (let i = 0; i < 14; i += 1) { c.fillStyle = ["#ffd27a", "#7ae7ff", "#ff7ad9"][Math.floor(r() * 3)]; c.globalAlpha = 0.3 + r() * 0.5; c.fillRect(x + 6 + r() * (w - 14), H - h + 8 + r() * (h - 16), 4, 5); }
          c.globalAlpha = 1;
        }
        x += w + 2 + r() * 10;
      }
    } else {
      const amp = which === 0 ? 120 : 70;
      const hAt = (x) => { const t = (x / W) * Math.PI * 2; return 100 + Math.sin(t * 5 + which) * amp * 0.45 + Math.sin(t * 13 + which * 2) * amp * 0.3 + Math.sin(t * 29) * amp * 0.12; };
      c.fillStyle = vgrad(c, 0, H, [[0, cols[1]], [1, cols[0]]]);
      c.beginPath(); c.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) c.lineTo(x, H - hAt(x));
      c.lineTo(W, H); c.closePath(); c.fill();
      if (def.scenery === "pine" && which === 0) {
        c.fillStyle = "rgba(255,255,255,0.7)";
        for (let x = 0; x < W; x += 16) if (hAt(x) > 128) c.fillRect(x, H - hAt(x), 16, 14);
      }
    }
    sprites[key] = can;
    return can;
  }
  const starCache = {};
  function starsOf(def) {
    if (starCache[def.id]) return starCache[def.id];
    const r = rng(77); const arr = [];
    for (let i = 0; i < 90; i += 1) arr.push([r() * VW * 2, r() * VH * 0.4, 0.6 + r() * 1.4, r()]);
    starCache[def.id] = arr;
    return arr;
  }

  // ---------------------------------------------------------------- Çizim
  function poly(c, color, x1, y1, w1, x2, y2, w2) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x1 - w1, y1); c.lineTo(x2 - w2, y2); c.lineTo(x2 + w2, y2); c.lineTo(x1 + w1, y1);
    c.closePath(); c.fill();
  }
  function drawSky(c, def, sky, t) {
    const sg = c.createLinearGradient(0, 0, 0, VH * 0.62);
    sg.addColorStop(0, def.sky[0]); sg.addColorStop(0.55, def.sky[1]); sg.addColorStop(1, def.sky[2]);
    c.fillStyle = sg; c.fillRect(0, 0, VW, VH);
    if (def.night) {
      starsOf(def).forEach(([sx, sy, sr, tw]) => {
        const x = (((sx - sky * 0.05) % (VW * 2)) + VW * 2) % (VW * 2);
        if (x > VW) return;
        c.globalAlpha = 0.45 + 0.5 * Math.abs(Math.sin(t * (0.8 + tw) + tw * 9));
        c.fillStyle = "#fff"; c.fillRect(x, sy, sr, sr);
      });
      c.globalAlpha = 1;
    }
    const sx = (((VW * 0.7 - sky * 0.12) % VW) + VW) % VW; const sy = VH * 0.2;
    const glow = c.createRadialGradient(sx, sy, 8, sx, sy, 190);
    glow.addColorStop(0, def.sun); glow.addColorStop(0.18, def.sun); glow.addColorStop(0.19, "rgba(255,255,255,0.18)"); glow.addColorStop(1, "rgba(255,255,255,0)");
    c.globalAlpha = def.night ? 0.8 : 0.9;
    c.fillStyle = glow; c.beginPath(); c.arc(sx, sy, 190, 0, Math.PI * 2); c.fill();
    c.globalAlpha = 1;
    if (!def.night) {
      c.fillStyle = "rgba(255,255,255,0.55)";
      for (let i = 0; i < 6; i += 1) {
        const cx = ((((i * 260 + 80) - sky * 0.08 - t * 4) % (VW + 300)) + VW + 300) % (VW + 300) - 150;
        const cy = 50 + (i % 3) * 38;
        c.beginPath(); c.ellipse(cx, cy, 70, 14, 0, 0, 7); c.ellipse(cx + 38, cy - 10, 44, 13, 0, 0, 7); c.ellipse(cx - 40, cy - 6, 40, 11, 0, 0, 7); c.fill();
      }
    }
    [[0, 0.22, 0.44], [1, 0.45, 0.46]].forEach(([which, par, base]) => {
      const lay = layerCanvas(def, which);
      const off = ((((sky * par) % 2048) + 2048) % 2048);
      const y = VH * base - lay.height + 120;
      c.drawImage(lay, -off, y);
      c.drawImage(lay, 2048 - off, y);
    });
    const haze = c.createLinearGradient(0, VH * 0.4, 0, VH * 0.56);
    haze.addColorStop(0, "rgba(255,255,255,0)"); haze.addColorStop(1, def.fog);
    c.fillStyle = haze; c.fillRect(0, VH * 0.4, VW, VH * 0.17);
  }

  function drawSprite(c, can, x, y, w) {
    const h = w * (can.height / can.width);
    c.drawImage(can, x - w / 2, y - h, w, h);
    return h;
  }
  function glowDot(c, x, y, r, color, alpha) {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    c.globalAlpha = alpha; c.fillStyle = g;
    c.globalCompositeOperation = "lighter";
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.globalCompositeOperation = "source-over"; c.globalAlpha = 1;
  }

  function drawCarAt(c, x, y, w, color, dark, accent, opts) {
    if (w < 3) return;
    const o = opts || {};
    const spr = carSprite(color, dark, accent);
    const h = w * (spr.height / spr.width);
    c.fillStyle = "rgba(0,0,0,0.38)";
    c.beginPath(); c.ellipse(x, y - h * 0.02, w * 0.56, Math.max(2, h * 0.09), 0, 0, Math.PI * 2); c.fill();
    c.save();
    c.translate(x, y);
    const yaw = o.yaw || 0;
    if (yaw) {
      // dönüşte arabanın yan yüzü görünür: koyu yan panel + hafif kayma / daralma
      const side = yaw > 0 ? -1 : 1;
      const k = Math.min(1, Math.abs(yaw));
      c.fillStyle = shade(color, -105);
      c.beginPath();
      c.moveTo(side * w * 0.5, -h * 0.62); c.lineTo(side * (w * 0.5 + k * w * 0.09), -h * 0.55);
      c.lineTo(side * (w * 0.5 + k * w * 0.09), -h * 0.16); c.lineTo(side * w * 0.5, -h * 0.1); c.closePath(); c.fill();
      c.fillStyle = "#050507";
      c.fillRect(side > 0 ? w * 0.5 + k * w * 0.02 : -w * 0.5 - k * w * 0.09, -h * 0.34, k * w * 0.11, h * 0.34);
      c.transform(1 - k * 0.05, 0, yaw * 0.22, 1, 0, 0);
      c.rotate(yaw * 0.045);
    }
    if (o.tilt) c.transform(1, 0, o.tilt * 0.06, 1, 0, 0);
    c.drawImage(spr, -w / 2, -h, w, h);
    c.restore();
    if (o.glow !== false && w > 22) {
      const a = o.brake ? 0.95 : 0.55;
      glowDot(c, x - w * 0.27, y - h * 0.4, w * (o.brake ? 0.22 : 0.15), "#ff3030", a);
      glowDot(c, x + w * 0.27, y - h * 0.4, w * (o.brake ? 0.22 : 0.15), "#ff3030", a);
    }
    if (o.nitro) {
      const fl = 0.7 + Math.random() * 0.5;
      [x - w * 0.35, x + w * 0.35].forEach((px) => {
        const gr = c.createLinearGradient(0, y - h * 0.1, 0, y + h * 0.6 * fl);
        gr.addColorStop(0, "rgba(255,255,255,0.95)"); gr.addColorStop(0.3, "rgba(96,165,250,0.85)"); gr.addColorStop(1, "rgba(37,99,235,0)");
        c.fillStyle = gr; c.beginPath(); c.moveTo(px - w * 0.05, y - h * 0.1); c.lineTo(px + w * 0.05, y - h * 0.1); c.lineTo(px, y + h * 0.6 * fl); c.closePath(); c.fill();
      });
    }
  }

  const fmtTime = (t) => {
    const s = Math.max(0, t);
    const m = Math.floor(s / 60);
    return m + ":" + (s - m * 60).toFixed(2).padStart(5, "0");
  };

  function drawRoad(c, g) {
    const track = trackOf(g);
    const def = track.def;
    drawSky(c, def, g.sky || 0, g.t || 0);
    const segs = track.segs;
    const len = segs.length;
    const pos = ((g.position % track.length) + track.length) % track.length;
    const baseIdx = Math.floor(pos / SEG) % len;
    const basePct = (pos % SEG) / SEG;
    const baseSeg = segs[baseIdx];
    const playerY = baseSeg.y0 + (baseSeg.y1 - baseSeg.y0) * basePct;
    const speedPct = (g.speed || 0) / MAX_SPEED;
    const boost = g.boosting ? 1 : 0;
    const fov = 100 + speedPct * 8 + boost * 14;
    const depth = 1 / Math.tan((fov / 2) * Math.PI / 180);
    const shake = g.shake || 0;
    const shx = shake ? (Math.random() - 0.5) * shake * 10 : 0;
    const shy = shake ? (Math.random() - 0.5) * shake * 10 : (speedPct > 0.6 ? Math.sin((g.t || 0) * 55) * 0.6 : 0);
    let x = 0;
    let dx = -baseSeg.curve * basePct;
    let maxY = VH;
    const camLag = g.camX === undefined ? g.playerX : g.camX;
    const camX = camLag * ROAD_W;
    const roll = clamp((g.steer || 0) * speedPct * 0.03 + (g.yaw || 0) * speedPct * 0.02, -0.05, 0.05);
    c.save();
    c.translate(VW / 2, VH / 2); c.rotate(roll); c.scale(1.045, 1.045); c.translate(-VW / 2, -VH / 2);
    const cars = {};
    (g.ai || []).forEach((a) => {
      const idx = Math.floor((((a.z % track.length) + track.length) % track.length) / SEG) % len;
      (cars[idx] = cars[idx] || []).push(a);
    });
    for (let n = 0; n < DRAW_DIST; n += 1) {
      const idx = (baseIdx + n) % len;
      const seg = segs[idx];
      const looped = idx < baseIdx;
      const camZ = pos - (looped ? track.length : 0);
      const proj = (wx, wy, wz) => {
        const cx = wx - camX;
        const cy = wy - (playerY + CAM_H);
        const cz = wz - camZ;
        const scale = depth / cz;
        return { x: Math.round(VW / 2 + scale * cx * VW / 2 + shx), y: Math.round(VH / 2 - scale * cy * VH / 2 + shy), w: Math.round(scale * ROAD_W * VW / 2), scale };
      };
      const z1 = idx * SEG;
      const p1 = proj(x, seg.y0, z1);
      const p2 = proj(x + dx, seg.y1, z1 + SEG);
      x += dx;
      dx += seg.curve;
      seg.p1 = p1; seg.p2 = p2; seg.clip = maxY;
      seg.visible = !(p1.scale <= 0 || p2.scale <= 0 || p2.y >= p1.y || p2.y >= maxY || (z1 - camZ) <= depth);
      if (!seg.visible) continue;
      const dark = seg.color;
      p2.y -= 1;
      c.fillStyle = def.grass[dark];
      c.fillRect(0, p2.y, VW, p1.y - p2.y);
      const rb1 = p1.w / 6; const rb2 = p2.w / 6;
      poly(c, def.rumble[dark], p1.x, p1.y, p1.w + rb1 * 1.4, p2.x, p2.y, p2.w + rb2 * 1.4);
      poly(c, def.road[dark], p1.x, p1.y, p1.w, p2.x, p2.y, p2.w);
      [-0.52, 0.52].forEach((lane) => poly(c, "rgba(0,0,0,0.13)", p1.x + p1.w * lane, p1.y, p1.w * 0.17, p2.x + p2.w * lane, p2.y, p2.w * 0.17));
      poly(c, "rgba(255,255,255,0.035)", p1.x, p1.y, p1.w * 0.5, p2.x, p2.y, p2.w * 0.5);
      if (idx < 2) {
        for (let col = 0; col < 10; col += 1) {
          const a0 = -1 + col * 0.2; const a1 = a0 + 0.2;
          c.fillStyle = (col + idx) % 2 ? "#f5f5f5" : "#0b0b0b";
          c.beginPath();
          c.moveTo(p1.x + p1.w * a0, p1.y); c.lineTo(p2.x + p2.w * a0, p2.y); c.lineTo(p2.x + p2.w * a1, p2.y); c.lineTo(p1.x + p1.w * a1, p1.y);
          c.closePath(); c.fill();
        }
      }
      if (!dark) {
        const lw1 = p1.w / 36, lw2 = p2.w / 36;
        for (let lane = 1; lane < LANES; lane += 1) {
          const lx1 = p1.x - p1.w + (p1.w * 2 * lane) / LANES;
          const lx2 = p2.x - p2.w + (p2.w * 2 * lane) / LANES;
          poly(c, def.lane, lx1, p1.y, lw1, lx2, p2.y, lw2);
        }
      }
      if (seg.pads) {
        const col = seg.pads === 1 ? "rgba(250,204,21,0.9)" : "rgba(249,115,22,0.9)";
        poly(c, col, p1.x + p1.w * seg.padO, p1.y, p1.w * 0.28, p2.x + p2.w * seg.padO, p2.y, p2.w * 0.28);
      }
      const fog = clamp((n / DRAW_DIST) ** 2 * 1.15, 0, 0.92);
      if (fog > 0.02) {
        c.globalAlpha = fog; c.fillStyle = def.fog;
        c.fillRect(0, p2.y, VW, p1.y - p2.y);
        c.globalAlpha = 1;
      }
      maxY = p1.y;
    }
    for (let n = DRAW_DIST - 1; n > 0; n -= 1) {
      const idx = (baseIdx + n) % len;
      const seg = segs[idx];
      if (!seg.visible) continue;
      const { p1 } = seg;
      const fog = clamp((n / DRAW_DIST) ** 2 * 1.15, 0, 0.92);
      const clipped = seg.clip < p1.y;
      const withClip = (fn) => {
        if (!clipped) { fn(); return; }
        c.save(); c.beginPath(); c.rect(0, 0, VW, seg.clip); c.clip(); fn(); c.restore();
      };
      seg.sprites.forEach((sp) => {
        const sx = p1.x + p1.scale * sp.o * ROAD_W * VW / 2;
        const sw = p1.w * 0.38 * sp.s * (sp.k === "lamp" ? 0.5 : sp.k === "small" ? 0.9 : sp.k.startsWith("sign") ? 0.9 : 1);
        if (sw < 2) return;
        withClip(() => {
          c.globalAlpha = 1 - fog * 0.88;
          const spr = sceneryCanvas(def, sp.k, sp.v);
          const h = drawSprite(c, spr, sx, p1.y, sw);
          if (sp.k === "lamp" && def.night && sw > 6) glowDot(c, sx + (sp.v ? -sw * 0.36 : sw * 0.36), p1.y - h * 0.93, sw * 1.6, "#ffe9a8", 0.85);
          c.globalAlpha = 1;
        });
      });
      if (seg.cones && !seg.cones.hit) {
        const cx = p1.x + p1.scale * seg.cones.o * ROAD_W * VW / 2;
        const cw = p1.w * 0.07;
        if (cw > 1.5) withClip(() => {
          c.globalAlpha = 1 - fog * 0.85;
          c.fillStyle = "#f97316"; c.beginPath(); c.moveTo(cx, p1.y - cw * 2.4); c.lineTo(cx + cw * 0.9, p1.y); c.lineTo(cx - cw * 0.9, p1.y); c.closePath(); c.fill();
          c.fillStyle = "#fff"; c.fillRect(cx - cw * 0.5, p1.y - cw * 1.4, cw, cw * 0.4);
          c.fillStyle = "#1f2937"; c.fillRect(cx - cw * 1.1, p1.y - cw * 0.18, cw * 2.2, cw * 0.18);
          c.globalAlpha = 1;
        });
      }
      if (idx === 5) {
        const aw = p1.w * 1.18; const top = p1.y - p1.w * 0.82;
        if (aw > 8) withClip(() => {
          c.globalAlpha = 1 - fog * 0.85;
          c.fillStyle = "#14141c"; c.fillRect(p1.x - aw - p1.w * 0.05, top, p1.w * 0.1, p1.y - top); c.fillRect(p1.x + aw - p1.w * 0.05, top, p1.w * 0.1, p1.y - top);
          c.fillStyle = vgrad(c, top - p1.w * 0.14, top + p1.w * 0.1, [[0, "#1a1a26"], [1, "#0a0a10"]]);
          c.fillRect(p1.x - aw - p1.w * 0.05, top - p1.w * 0.14, aw * 2 + p1.w * 0.1, p1.w * 0.24);
          c.fillStyle = "#fb7185"; c.shadowColor = "#fb7185"; c.shadowBlur = 12;
          c.fillRect(p1.x - aw, top + p1.w * 0.08, aw * 2, Math.max(2, p1.w * 0.02)); c.shadowBlur = 0;
          if (p1.w > 40) { c.fillStyle = "#fff"; c.font = "900 " + Math.round(p1.w * 0.15) + "px Inter, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("BCD RACING · START / FINISH", p1.x, top - p1.w * 0.02); }
          c.globalAlpha = 1;
        });
      }
      (cars[idx] || []).forEach((a) => {
        const along = ((((a.z % track.length) + track.length) % track.length) - idx * SEG) / SEG;
        const ax = (seg.p1.x + (seg.p2.x - seg.p1.x) * along) + p1.scale * a.x * ROAD_W * VW / 2;
        const ay = seg.p1.y + (seg.p2.y - seg.p1.y) * along;
        const aw = p1.w * 0.44;
        withClip(() => {
          c.globalAlpha = 1 - fog * 0.8;
          drawCarAt(c, ax, ay, aw, a.c, a.d || shade(a.c, -90), "#ffffff", { brake: false, glow: def.night ? true : aw > 40, yaw: clamp(seg.curve * 0.09 - (a.x - (g.playerX || 0)) * 0.02, -0.9, 0.9) });
          if (aw > 50) { c.fillStyle = "rgba(255,255,255,0.85)"; c.font = "700 " + Math.round(Math.min(18, aw * 0.14)) + "px Inter, sans-serif"; c.textAlign = "center"; c.textBaseline = "alphabetic"; c.fillText(a.n || "", ax, ay - aw * 0.66); }
          c.globalAlpha = 1;
        });
      });
    }
    const car = CARS[g.carIdx] || CARS[0];
    const bob = (speedPct > 0 ? Math.sin((g.t || 0) * 42) * 1.3 : 0) * speedPct;
    const slope = (baseSeg.y1 - baseSeg.y0) / SEG;
    const steer = g.steer || 0;
    const carDx = clamp(((g.playerX - camLag) * ROAD_W * (depth / PLAYER_Z) * VW) / 2, -150, 150);
    const px = VW / 2 + carDx + shx;
    const py = VH - 34 + bob - clamp(slope * 40, -10, 10) + shy;
    if (g.fx) g.fx.forEach((p) => {
      c.globalAlpha = clamp(p.life / p.max, 0, 1) * p.a;
      if (p.t === "spark") { c.strokeStyle = "#ffd27a"; c.lineWidth = 2.5; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05); c.stroke(); }
      else { c.fillStyle = p.col; c.beginPath(); c.arc(p.x, p.y, p.r, 0, 7); c.fill(); }
    });
    c.globalAlpha = 1;
    drawCarAt(c, px, py, 214, car.color, car.dark, car.accent, { brake: g.braking, nitro: g.boosting, tilt: steer, yaw: g.yaw || 0 });
    c.restore();
    effects(c, g, def, speedPct, boost);
  }

  function effects(c, g, def, speedPct, boost) {
    const t = g.t || 0;
    if (speedPct > 0.55 || boost) {
      const n = boost ? 26 : 14;
      c.strokeStyle = boost ? "rgba(170,215,255,0.5)" : "rgba(255,255,255,0.16)";
      c.lineWidth = boost ? 2.2 : 1.5;
      for (let i = 0; i < n; i += 1) {
        const a = (i / n) * Math.PI * 2 + ((i * 7.3) % 1);
        const ph = ((t * (boost ? 2.4 : 1.4) + i * 0.173) % 1);
        const r0 = 180 + ph * 340; const r1 = r0 + 60 + ph * 120;
        c.beginPath(); c.moveTo(VW / 2 + Math.cos(a) * r0 * 1.5, VH * 0.45 + Math.sin(a) * r0 * 0.8); c.lineTo(VW / 2 + Math.cos(a) * r1 * 1.5, VH * 0.45 + Math.sin(a) * r1 * 0.8); c.stroke();
      }
    }
    if (def.weather === "rain") {
      c.strokeStyle = "rgba(190,210,255,0.35)"; c.lineWidth = 1.2;
      for (let i = 0; i < 70; i += 1) {
        const x = ((i * 137.5 + t * 90) % (VW + 40)); const y = ((i * 71.3 + t * 900) % (VH + 40));
        c.beginPath(); c.moveTo(x, y); c.lineTo(x - 6, y + 22); c.stroke();
      }
    } else if (def.weather === "snow") {
      c.fillStyle = "rgba(255,255,255,0.8)";
      for (let i = 0; i < 80; i += 1) {
        const x = ((i * 97.3 + Math.sin(t * 0.7 + i) * 24) % VW + VW) % VW; const y = ((i * 53.7 + t * (50 + (i % 5) * 14)) % (VH + 10));
        c.beginPath(); c.arc(x, y, 1.2 + (i % 3) * 0.7, 0, 7); c.fill();
      }
    }
    const vg = c.createRadialGradient(VW / 2, VH / 2, VH * 0.5, VW / 2, VH / 2, VW * 0.72);
    vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, def.night ? "rgba(0,0,10,0.62)" : "rgba(0,0,0,0.34)");
    c.fillStyle = vg; c.fillRect(0, 0, VW, VH);
    if (boost) { c.fillStyle = "rgba(60,130,255,0.1)"; c.fillRect(0, 0, VW, VH); }
    if ((g.flash || 0) > 0) { c.fillStyle = "rgba(255,255,255," + Math.min(0.5, g.flash) + ")"; c.fillRect(0, 0, VW, VH); }
  }

  // ---------------------------------------------------------------- HUD
  function bar(c, x, y, w, h, value, color) {
    c.fillStyle = "rgba(255,255,255,0.12)"; c.fillRect(x, y, w, h);
    c.fillStyle = color; c.fillRect(x, y, w * clamp(value, 0, 1), h);
  }
  function chip(c, x, y, w, h, fill) { c.fillStyle = fill || "rgba(8,10,20,0.62)"; rr(c, x, y, w, h, 10); c.fill(); c.strokeStyle = "rgba(255,255,255,0.1)"; c.lineWidth = 1; c.stroke(); }

  function standings(g) {
    const rows = (g.ai || []).map((a) => ({ n: a.n, c: a.c, d: a.dist, me: false }));
    const car = CARS[g.carIdx] || CARS[0];
    rows.push({ n: "SEN", c: car.color, d: g.dist + PLAYER_Z, me: true });
    rows.sort((a, b) => b.d - a.d);
    return rows;
  }

  function drawMiniMap(c, g, x, y, w, h) {
    const track = trackOf(g);
    const m = track.map;
    const pad = 10;
    const sc = Math.min((w - pad * 2) / (m.maxX - m.minX || 1), (h - pad * 2) / (m.maxY - m.minY || 1));
    const ox = x + (w - (m.maxX - m.minX) * sc) / 2 - m.minX * sc;
    const oy = y + (h - (m.maxY - m.minY) * sc) / 2 - m.minY * sc;
    chip(c, x, y, w, h);
    const path = () => { c.beginPath(); m.pts.forEach(([px, py], i) => (i ? c.lineTo(ox + px * sc, oy + py * sc) : c.moveTo(ox + px * sc, oy + py * sc))); c.closePath(); };
    c.lineJoin = "round"; c.lineCap = "round";
    path(); c.strokeStyle = "rgba(0,0,0,0.6)"; c.lineWidth = 8; c.stroke();
    path(); c.strokeStyle = "rgba(255,255,255,0.85)"; c.lineWidth = 4; c.stroke();
    const at = (z) => { const i = Math.floor((((z % track.length) + track.length) % track.length) / SEG) % m.all.length; const p = m.all[i]; return [ox + p[0] * sc, oy + p[1] * sc]; };
    (g.ai || []).forEach((a) => { const [px, py] = at(a.z); c.fillStyle = a.c; c.beginPath(); c.arc(px, py, 3.4, 0, 7); c.fill(); });
    const car = CARS[g.carIdx] || CARS[0];
    const [mx, my] = at(g.position);
    c.fillStyle = "#fff"; c.beginPath(); c.arc(mx, my, 6.5, 0, 7); c.fill();
    c.fillStyle = car.color; c.beginPath(); c.arc(mx, my, 4.5, 0, 7); c.fill();
    const [sx, sy] = at(0);
    c.fillStyle = "#fb7185"; c.fillRect(sx - 1.5, sy - 5, 3, 10);
  }

  function drawGauge(c, g, env, cx, cy, r) {
    const kmh = Math.round(((g.speed || 0) / MAX_SPEED) * 280);
    chip(c, cx - r - 12, cy - r - 12, r * 2 + 24, r * 2 + 24, "rgba(6,8,16,0.7)");
    const a0 = Math.PI * 0.78; const a1 = Math.PI * 2.22;
    c.lineCap = "round";
    c.strokeStyle = "rgba(255,255,255,0.12)"; c.lineWidth = 9;
    c.beginPath(); c.arc(cx, cy, r - 6, a0, a1); c.stroke();
    const frac = clamp(kmh / 320, 0, 1);
    const grad = c.createLinearGradient(cx - r, cy, cx + r, cy);
    grad.addColorStop(0, "#22d3ee"); grad.addColorStop(0.6, "#fde68a"); grad.addColorStop(1, "#ef4444");
    c.strokeStyle = g.boosting ? "#60a5fa" : grad; c.lineWidth = 9;
    c.beginPath(); c.arc(cx, cy, r - 6, a0, a0 + (a1 - a0) * frac); c.stroke();
    c.lineCap = "butt"; c.strokeStyle = "rgba(255,255,255,0.35)"; c.lineWidth = 2;
    for (let i = 0; i <= 8; i += 1) { const a = a0 + ((a1 - a0) * i) / 8; c.beginPath(); c.moveTo(cx + Math.cos(a) * (r - 22), cy + Math.sin(a) * (r - 22)); c.lineTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14)); c.stroke(); }
    env.text(String(kmh), cx, cy - 4, 40, "#fff", "center", 900);
    env.text("km/sa", cx, cy + 22, 14, "#9aa0ad", "center", 700);
    const gear = (g.speed || 0) < 200 ? "N" : String(clamp(Math.ceil(((g.speed || 0) / MAX_SPEED) * 6), 1, 6));
    chip(c, cx - 18, cy + 34, 36, 26, "rgba(0,0,0,0.5)");
    env.text(gear, cx, cy + 48, 20, "#fde68a", "center", 900);
  }

  function drawHud(c, g, env) {
    const total = (g.ai || []).length + 1;
    chip(c, 14, 14, 128, 74);
    env.text(String(g.place), 50, 52, 54, g.place === 1 ? "#facc15" : "#fff", "center", 900);
    env.text("/" + total, 84, 66, 20, "#9aa0ad", "left", 800);
    env.text("SIRA", 90, 34, 13, "#9aa0ad", "left", 800);
    chip(c, 14, 94, 128, 40);
    env.text("TUR", 26, 114, 13, "#9aa0ad", "left", 800);
    env.text(Math.min(g.lap, g.laps) + " / " + g.laps, 130, 114, 22, "#fff", "right", 900);
    chip(c, VW / 2 - 110, 12, 220, 56);
    env.text(fmtTime(g.time), VW / 2, 36, 32, "#fff", "center", 900);
    env.text(g.bestLap ? "EN İYİ TUR " + fmtTime(g.bestLap) : TRACKS[g.mapIdx].name.toUpperCase(), VW / 2, 58, 13, g.bestLap ? "#fde68a" : "#9aa0ad", "center", 700);
    const rows = standings(g);
    chip(c, VW - 196, 14, 182, 30 + rows.length * 24);
    env.text("SIRALAMA", VW - 184, 28, 12, "#9aa0ad", "left", 800);
    const lead = rows[0].d;
    rows.forEach((row, i) => {
      const y = 50 + i * 24;
      if (row.me) { c.fillStyle = "rgba(255,255,255,0.14)"; c.fillRect(VW - 192, y - 12, 174, 22); }
      env.text(String(i + 1), VW - 180, y, 14, "#9aa0ad", "left", 800);
      c.fillStyle = row.c; c.fillRect(VW - 160, y - 6, 8, 12);
      env.text(row.n, VW - 146, y, 14, row.me ? "#fff" : "#d5d8e0", "left", row.me ? 900 : 600);
      if (i > 0) env.text("+" + ((lead - row.d) / (MAX_SPEED * 0.8)).toFixed(1) + "s", VW - 24, y, 12, "#8b8f9a", "right", 700);
    });
    drawMiniMap(c, g, 14, 142, 150, 112);
    const lts = g.lapTimes || [];
    if (lts.length) {
      const shown = lts.slice(-4);
      chip(c, 14, 262, 150, 14 + shown.length * 20);
      shown.forEach((lt, i) => env.text("T" + (lts.length - shown.length + i + 1) + "  " + fmtTime(lt), 26, 278 + i * 20, 14, lt === g.bestLap ? "#fde68a" : "#d5d8e0", "left", 700));
    }
    drawGauge(c, g, env, VW - 100, VH - 100, 74);
    chip(c, 14, VH - 52, 250, 36);
    env.text("NİTRO", 26, VH - 33, 13, "#9aa0ad", "left", 800);
    bar(c, 76, VH - 42, 176, 16, g.nitro, g.boosting ? "#60a5fa" : "#22d3ee");
    if (g.slip) env.text("SLIPSTREAM", VW / 2, VH - 150, 16, "#7dd3fc", "center", 800);
    if (g.phase === "count") {
      const n = Math.ceil(g.count);
      const pulse = 1 + (g.count % 1) * 0.35;
      env.text(n > 0 ? String(n) : "BAŞLA!", VW / 2, VH * 0.34, Math.round(150 * pulse), n > 0 ? "#fff" : "#4ade80", "center", 900);
    }
    if (g.msg && g.msgT > 0) env.text(g.msg, VW / 2, 116, 36, "#fde68a", "center", 900);
  }

  function drawDone(c, g, env) {
    c.fillStyle = "rgba(4,5,12,0.92)"; c.fillRect(0, 0, VW, VH);
    env.text(g.place === 1 ? "🏆 BİRİNCİSİN!" : g.place + ". SIRADA BİTİRDİN", VW / 2, 56, 46, g.place === 1 ? "#facc15" : "#fff", "center", 900);
    const fin = g.final || [];
    fin.forEach((r, i) => {
      const y = 112 + i * 52;
      c.fillStyle = r.me ? "rgba(251,113,133,0.22)" : "rgba(255,255,255,0.05)";
      rr(c, 250, y - 22, 524, 44, 8); c.fill();
      if (r.me) { c.strokeStyle = "#fb7185"; c.lineWidth = 2; c.stroke(); }
      env.text(String(i + 1), 276, y, 26, i === 0 ? "#facc15" : "#9aa0ad", "center", 900);
      c.fillStyle = r.c; rr(c, 306, y - 11, 36, 22, 5); c.fill();
      env.text(r.n, 356, y, 22, "#fff", "left", r.me ? 900 : 600);
      env.text(i === 0 ? fmtTime(r.t) : "+" + (r.t - fin[0].t).toFixed(2) + " s", 748, y, 22, "#d5d8e0", "right", 700);
    });
    env.text("Süre " + fmtTime(g.time) + (g.bestLap ? "  ·  En iyi tur " + fmtTime(g.bestLap) : ""), VW / 2, 446, 22, env.CYAN, "center", 700);
    env.text("Puan " + g.score, VW / 2, 488, 30, env.GOLD, "center", 900);
    env.text("Enter: tekrar yarış   ·   M: ana seçim", VW / 2, 530, 18, "#8b8f9a", "center", 600);
  }

  // ---------------------------------------------------------------- Menü
  function drawSelect(c, g, env) {
    const t = g.t || 0;
    const bg = c.createLinearGradient(0, 0, VW, VH);
    bg.addColorStop(0, "#12061f"); bg.addColorStop(1, "#05060d");
    c.fillStyle = bg; c.fillRect(0, 0, VW, VH);
    c.strokeStyle = "rgba(251,113,133,0.08)"; c.lineWidth = 1;
    for (let i = -10; i < 30; i += 1) { c.beginPath(); c.moveTo(i * 64 + ((t * 20) % 64), 0); c.lineTo(i * 64 + 280 + ((t * 20) % 64), VH); c.stroke(); }
    c.save(); c.transform(1, 0, -0.2, 1, 0, 0);
    env.text("BCD RACING", 100, 46, 52, "#fb7185", "left", 900);
    c.restore();
    env.text("Pist, araba ve zorluğu seç · Enter ile başla", 40, 84, 16, "#8b8f9a", "left", 600);
    const t0 = TRACKS[g.mapIdx];
    const car = CARS[g.carIdx];
    const rows = [
      ["PİST", t0.name, g.mapIdx, TRACKS.length], ["ARABA", car.name, g.carIdx, CARS.length],
      ["TUR", LAP_OPTIONS[g.lapIdx] + " tur", g.lapIdx, LAP_OPTIONS.length], ["ZORLUK", DIFFS[g.diffIdx].n, g.diffIdx, DIFFS.length],
    ];
    rows.forEach(([label, value, idx, cnt], i) => {
      const y = 118 + i * 74;
      const on = g.row === i;
      c.fillStyle = on ? "rgba(251,113,133,0.18)" : "rgba(255,255,255,0.05)";
      rr(c, 40, y, 390, 62, 12); c.fill();
      c.strokeStyle = on ? "#fb7185" : "rgba(255,255,255,0.1)"; c.lineWidth = on ? 3 : 1; c.stroke();
      env.text(label, 58, y + 20, 13, on ? "#fb7185" : "#6b7080", "left", 800);
      env.text(value, 58, y + 44, 24, on ? "#fff" : "#c7c9d1", "left", 800);
      env.text("◀", 366, y + 31, 20, on ? "#fff" : "#4b5060", "center", 900);
      env.text("▶", 408, y + 31, 20, on ? "#fff" : "#4b5060", "center", 900);
      for (let d = 0; d < cnt; d += 1) { c.fillStyle = d === idx ? "#fb7185" : "rgba(255,255,255,0.18)"; c.fillRect(300 + d * 12, y + 14, 8, 4); }
    });
    const pw = 540; const ph = Math.round((540 * VH) / VW);
    c.save();
    c.translate(460, 110);
    c.beginPath(); c.rect(0, 0, pw, ph); c.clip();
    c.scale(pw / VW, ph / VH);
    const prev = { mapIdx: g.mapIdx, carIdx: g.carIdx, position: (t * 5200) % trackOf(g).length, playerX: Math.sin(t * 0.6) * 0.35, speed: MAX_SPEED * 0.8, steer: Math.cos(t * 0.6) * 0.5, sky: t * 30, t, ai: [], boosting: false, braking: false };
    drawRoad(c, prev);
    c.restore();
    c.strokeStyle = "rgba(255,255,255,0.25)"; c.lineWidth = 2; rr(c, 460, 110, pw, ph, 6); c.stroke();
    env.text(t0.level.toUpperCase(), 460 + pw - 12, 124, 13, t0.level === "Zor" ? "#f87171" : t0.level === "Orta" ? "#fde68a" : "#4ade80", "right", 900);
    drawCarAt(c, 240, 540, 150, car.color, car.dark, car.accent, { glow: true });
    env.text(car.note, 640, 424, 15, "#8b8f9a", "left", 600);
    [["Hız", car.top / 1.07], ["Ivme", car.acc / 1.15], ["Tutuş", car.hnd / 1.3]].forEach(([label, v], i) => {
      env.text(label, 640, 452 + i * 28, 15, "#c7c9d1", "left", 700);
      bar(c, 704, 444 + i * 28, 180, 14, v, car.color);
    });
    env.text("REKOR", 902, 440, 12, "#6b7080", "left", 800);
    env.text(g.bests && g.bests[t0.id] ? fmtTime(g.bests[t0.id]) : "—", 902, 462, 18, env.GOLD, "left", 900);
    env.text("↑↓ satır · ←→ değiştir · Enter: Başla · Shift/Boşluk: Nitro", 40, 540, 14, "#6b7080", "left", 600);
  }

  function draw(g, env) {
    const c = env.c();
    if (g.phase === "select") drawSelect(c, g, env);
    else {
      drawRoad(c, g);
      drawHud(c, g, env);
      if (g.phase === "done") drawDone(c, g, env);
    }
    env.panel(env.R, "rgba(251,113,133,0.14)");
    env.text("BCD RACING", env.R.x + 70, 70, 46, "#fb7185", "left", 900);
    const car = CARS[g.carIdx] || CARS[0];
    env.text(car.name, env.R.x + 70, 112, 22, car.color, "left", 800);
    if (g.phase !== "select") env.stats([["Sıra", g.place + " / " + ((g.ai || []).length + 1)], ["Tur", Math.min(g.lap, g.laps) + " / " + g.laps], ["Süre", fmtTime(g.time)], ["En iyi tur", g.bestLap ? fmtTime(g.bestLap) : "—", env.CYAN]], 180);
    env.help(["← → direksiyon · ↑ gaz · ↓ fren", "Shift / Boşluk nitro · ESC kapat"]);
  }

  // ---------------------------------------------------------------- Motor sesi (Web Audio)
  let aCtx = null; let osc1 = null; let osc2 = null; let engGain = null; let filt = null; let lastTickAt = 0;
  function muted() { try { return localStorage.getItem("bcd-minigame-mute") === "1"; } catch (error) { return false; } }
  function engineOn() {
    try {
      if (!aCtx) aCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (aCtx.state === "suspended") aCtx.resume();
      if (osc1) return true;
      osc1 = aCtx.createOscillator(); osc2 = aCtx.createOscillator();
      osc1.type = "sawtooth"; osc2.type = "square";
      filt = aCtx.createBiquadFilter(); filt.type = "lowpass"; filt.frequency.value = 500;
      engGain = aCtx.createGain(); engGain.gain.value = 0;
      osc1.connect(filt); osc2.connect(filt); filt.connect(engGain).connect(aCtx.destination);
      osc1.start(); osc2.start();
      return true;
    } catch (error) { return false; }
  }
  function engineSet(speedPct, boost) {
    if (!osc1 || !aCtx) return;
    const now = aCtx.currentTime;
    const gear = Math.min(5, Math.floor(speedPct * 6));
    const inGear = (speedPct * 6) - gear;
    const f = 48 + gear * 8 + inGear * 70 + (boost ? 18 : 0);
    osc1.frequency.setTargetAtTime(f, now, 0.04);
    osc2.frequency.setTargetAtTime(f * 1.5, now, 0.04);
    filt.frequency.setTargetAtTime(380 + speedPct * 900, now, 0.05);
    engGain.gain.setTargetAtTime(muted() ? 0 : 0.035 + speedPct * 0.03, now, 0.06);
  }
  function engineOff() {
    if (!osc1) return;
    try { osc1.stop(); osc2.stop(); osc1.disconnect(); osc2.disconnect(); filt.disconnect(); engGain.disconnect(); } catch (error) { /* kapalı */ }
    osc1 = null; osc2 = null; filt = null; engGain = null;
  }
  window.setInterval(() => { if (osc1 && performance.now() - lastTickAt > 400) engineOff(); }, 250);

  // ---------------------------------------------------------------- Oyun mantığı
  function make(env) {
    const bests = {};
    TRACKS.forEach((t) => {
      try { bests[t.id] = Number(localStorage.getItem("bcd-racing-time-" + t.id) || 0) || 0; } catch (error) { bests[t.id] = 0; }
    });
    const g = {
      phase: "select", row: 0, mapIdx: 0, carIdx: 0, lapIdx: 1, diffIdx: 1, bests,
      laps: 3, lap: 1, position: 0, playerX: 0, speed: 0, steer: 0, sky: 0, nitro: 1, boosting: false, braking: false,
      time: 0, bestLap: 0, count: 3, place: 6, ai: [], t: 0, msg: "", msgT: 0, score: 0, over: false, doneT: 0,
      dist: 0, lapTimes: [], final: null, slip: false, shake: 0, flash: 0, fx: [], camX: 0, yaw: 0,
    };
    let track = null;
    let car = CARS[0];
    let acc = 0;
    let steerVel = 0;
    let lapTotal = 0;
    let bump = 0;
    let boostT = 0;
    let total = 0;
    const held = (...k) => k.some((key) => env.held.has(key));

    function begin() {
      track = buildTrack(TRACKS[g.mapIdx]);
      car = CARS[g.carIdx];
      g.laps = LAP_OPTIONS[g.lapIdx];
      total = g.laps * track.length;
      g.lap = 1; g.position = 0; g.dist = 0; g.playerX = 0; g.camX = 0; g.yaw = 0; g.speed = 0; g.nitro = 1; g.time = 0; g.bestLap = 0; g.sky = 0; g.score = 0;
      g.lapTimes = []; g.final = null; g.fx = []; g.shake = 0; g.flash = 0; g.slip = false; g.over = false;
      lapTotal = 0; steerVel = 0; bump = 0; boostT = 0;
      track.segs.forEach((sg) => { if (sg.cones) sg.cones.hit = false; });
      g.phase = "count"; g.count = 3.99; g.msg = ""; g.msgT = 0; g.place = 6;
      const lanes = [-0.75, -0.45, -0.15, 0.2, 0.5];
      const rnd = rng(g.mapIdx * 131 + g.carIdx * 17 + 5);
      const k = DIFFS[g.diffIdx].k;
      g.ai = RIVALS.map((rv, i) => ({
        x: lanes[i], tx: lanes[i], c: rv.c, d: rv.d, n: rv.n, z: PLAYER_Z + 600 + (i + 1) * 520 + (i % 2 ? 260 : 0), dist: 0,
        speed: 0, top: MAX_SPEED * track.def.ai * k * (0.88 + rnd() * 0.12), wob: rnd() * 6, fin: 0, slow: 0,
      }));
      g.ai.forEach((a) => { a.dist = a.z; });
    }
    g.update = (dtMs) => {
      lastTickAt = performance.now();
      acc += Math.min(dtMs, 100) / 1000;
      while (acc >= STEP) { acc -= STEP; tick(STEP); }
      if (g.phase !== "select" && g.phase !== "done" && engineOn()) engineSet(g.speed / MAX_SPEED, g.boosting);
      else if (g.phase === "done" || g.phase === "select") engineOff();
    };

    const fxAdd = (p) => { if (g.fx.length < 80) g.fx.push(p); };
    const sparks = (n, y) => { for (let i = 0; i < n; i += 1) fxAdd({ t: "spark", x: VW / 2 + (Math.random() - 0.5) * 150, y, vx: (Math.random() - 0.5) * 560, vy: -220 - Math.random() * 320, r: 2, life: 0.5, max: 0.5, a: 1 }); };
    function ranking() {
      const mine = g.dist + PLAYER_Z;
      return 1 + g.ai.filter((a) => a.dist > mine).length;
    }

    function finishRace() {
      g.phase = "done";
      const end = total + PLAYER_Z;
      const rows = g.ai.map((a) => ({ n: a.n, c: a.c, me: false, t: a.fin || g.time + Math.max(0, end - a.dist) / Math.max(a.speed, 3500) }));
      rows.push({ n: "SEN", c: car.color, me: true, t: g.time });
      rows.sort((a, b) => a.t - b.t);
      g.final = rows;
      g.place = rows.findIndex((r) => r.me) + 1;
      const k = DIFFS[g.diffIdx].k;
      g.score = Math.round(((7 - g.place) * 400 + Math.max(0, (g.laps * 70 - g.time) * 8)) * (0.9 + (k - 0.93) * 1.2));
      try {
        const key = "bcd-racing-time-" + track.def.id;
        const prev = Number(localStorage.getItem(key) || 0) || 0;
        if (g.laps === 3 && (!prev || g.time < prev)) { localStorage.setItem(key, String(g.time)); g.bests[track.def.id] = g.time; }
      } catch (error) { /* depolama kapalı */ }
      env.sfx(g.place === 1 ? "win" : "coin");
      g.doneT = 5;
    }

    function tick(dt) {
      g.t += dt;
      if (g.msgT > 0) g.msgT -= dt;
      if (g.flash > 0) g.flash -= dt * 2.5;
      if (g.shake > 0) g.shake = Math.max(0, g.shake - dt * 2.5);
      g.fx = g.fx.filter((p) => { p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; if (p.t === "smoke") { p.r += dt * 28; p.vy -= dt * 20; } else p.vy += 700 * dt; return p.life > 0; });
      if (g.phase === "select") return;
      if (g.phase === "count") {
        const before = Math.ceil(g.count);
        g.count -= dt;
        const after = Math.ceil(g.count);
        if (after !== before) env.sfx(after > 0 ? "blip" : "power");
        if (g.count <= -0.6) g.phase = "race";
        return;
      }
      const len = track.length;
      const segIdx = Math.floor((((g.position % len) + len) % len) / SEG) % track.segs.length;
      const seg = track.segs[segIdx];
      const racing = g.phase === "race";
      const limit = MAX_SPEED * car.top;
      const speedPct = g.speed / MAX_SPEED;
      const turn = dt * 2 * speedPct * car.hnd;
      const want = racing ? (held("arrowleft", "a") ? -1 : 0) + (held("arrowright", "d") ? 1 : 0) : 0;
      steerVel += (want - steerVel) * Math.min(1, dt * (want ? 7 : 11));
      g.playerX += steerVel * turn;
      g.steer += (steerVel - g.steer) * 0.3;
      g.playerX -= turn * speedPct * seg.curve * CENTRIFUGAL;
      g.camX += (g.playerX - g.camX) * Math.min(1, dt * 4.2);
      g.yaw += (clamp(steerVel * 0.75 + seg.curve * speedPct * 0.09, -1, 1) - g.yaw) * Math.min(1, dt * 7);
      g.braking = racing && held("arrowdown", "s") && g.speed > 400;
      g.boosting = racing && held("shift", " ") && g.nitro > 0.02;
      if (boostT > 0) boostT -= dt;
      if (g.boosting) g.nitro = Math.max(0, g.nitro - dt * 0.33);
      else g.nitro = Math.min(1, g.nitro + dt * 0.05);
      const pDist0 = g.dist + PLAYER_Z;
      g.slip = g.ai.some((a) => { const d = a.dist - pDist0; return d > 80 && d < 1500 && Math.abs(a.x - g.playerX) < 0.3; });
      const cap = limit * (g.boosting || boostT > 0 ? 1.3 : g.slip ? 1.04 : 1);
      const accel = (limit / 5) * car.acc * (g.slip ? 1.25 : 1);
      if (racing && held("arrowup", "w")) g.speed += accel * (g.boosting || boostT > 0 ? 2.4 : 1) * dt;
      else if (g.braking) g.speed -= MAX_SPEED * 1.1 * dt;
      else g.speed -= (MAX_SPEED / 5) * dt;
      const off = Math.abs(g.playerX) > 1.02;
      if (off && g.speed > MAX_SPEED / 4) {
        g.speed -= (MAX_SPEED / 2) * dt;
        if (Math.random() < 0.6) fxAdd({ t: "smoke", x: VW / 2 + (Math.random() - 0.5) * 180, y: VH - 24, vx: (Math.random() - 0.5) * 60, vy: -30 - Math.random() * 40, r: 6, life: 0.7, max: 0.7, a: 0.55, col: track.def.grass[0] });
        g.shake = Math.max(g.shake, 0.18);
      }
      if ((Math.abs(steerVel) > 0.85 && speedPct > 0.72 && Math.abs(seg.curve) > 2) || (g.braking && speedPct > 0.5)) {
        if (Math.random() < 0.7) [VW / 2 - 78, VW / 2 + 78].forEach((px) => fxAdd({ t: "smoke", x: px, y: VH - 18, vx: (Math.random() - 0.5) * 40, vy: -20, r: 7, life: 0.6, max: 0.6, a: 0.5, col: "#d1d5db" }));
      }
      if (seg.pads && Math.abs(g.playerX - seg.padO) < 0.3 && boostT <= 0.2) {
        boostT = 1.5; g.speed = Math.min(cap * 1.1, g.speed + 2600); g.flash = 0.35; g.msg = "HIZ BÖLGESİ!"; g.msgT = 0.9; env.sfx("power");
      }
      if (seg.cones && !seg.cones.hit && Math.abs(g.playerX - seg.cones.o) < 0.16 && g.speed > 1500) {
        seg.cones.hit = true; g.speed *= 0.72; g.shake = 0.6; env.sfx("hit"); sparks(12, VH - 50);
      }
      if (Math.abs(g.playerX) > 1.25) {
        for (const sp of seg.sprites) {
          if (sp.k === "small") continue;
          if (Math.abs(g.playerX - sp.o) < 0.35 && g.speed > MAX_SPEED / 5) {
            g.speed = MAX_SPEED / 8; g.shake = 0.9; g.flash = 0.3; env.sfx("hit"); sparks(16, VH - 70);
            break;
          }
        }
      }
      g.playerX = clamp(g.playerX, -2.4, 2.4);
      g.speed = clamp(g.speed, 0, cap);
      const advance = g.speed * dt;
      g.position += advance;
      g.dist += advance;
      g.sky += seg.curve * speedPct * dt * 600;
      if (g.position >= len) {
        g.position -= len;
        if (racing) {
          const lt = g.time - lapTotal;
          lapTotal = g.time;
          g.lapTimes.push(lt);
          if (!g.bestLap || lt < g.bestLap) g.bestLap = lt;
          if (g.lap >= g.laps) finishRace();
          else { g.lap += 1; g.msg = g.lap === g.laps ? "SON TUR!" : g.lap + ". TUR"; g.msgT = 1.8; env.sfx("coin"); }
        }
      }
      if (racing) g.time += dt;
      const pDist = g.dist + PLAYER_Z;
      g.ai.forEach((a) => {
        const gap = a.dist - pDist;
        let v = a.top;
        if (g.phase === "done") v *= 0.6;
        else if (gap > 2800) v *= 0.92;
        else if (gap < -2200) v *= 1.08;
        if (a.slow > 0) { a.slow -= dt; v *= 0.7; }
        else if (g.phase === "race" && Math.random() < dt * 0.012) a.slow = 0.9;
        a.speed += (v - a.speed) * Math.min(1, dt * 0.9);
        a.dist += a.speed * dt;
        a.z = a.dist % len;
        if (!a.fin && a.dist >= total + PLAYER_Z) a.fin = g.time;
        a.tx += (clamp(a.tx, -0.85, 0.85) - a.tx) * 0.1;
        if (gap > -500 && gap < 900 && Math.abs(a.x - g.playerX) < 0.32) a.tx = a.x + (a.x >= g.playerX ? 0.45 : -0.45);
        a.tx = clamp(a.tx, -0.85, 0.85);
        a.x += (a.tx - a.x) * Math.min(1, dt * 1.6) + Math.sin(g.t * 0.8 + a.wob) * 0.0016;
        if (Math.abs(gap) < 330 && Math.abs(a.x - g.playerX) < 0.26 && g.speed > a.speed * 0.9) {
          g.speed = a.speed * 0.82;
          if (bump <= 0) { bump = 0.4; g.shake = 0.7; env.sfx("hit"); sparks(10, VH - 60); }
        }
      });
      if (bump > 0) bump -= dt;
      if (g.phase === "race") g.place = ranking();
      if (g.phase === "done") {
        g.doneT -= dt;
        if (g.doneT <= 0) env.finish();
      }
    }

    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (g.phase === "select") {
        if (k === "arrowup" || k === "w") g.row = (g.row + 3) % 4;
        else if (k === "arrowdown" || k === "s") g.row = (g.row + 1) % 4;
        else if (k === "arrowleft" || k === "a" || k === "arrowright" || k === "d") {
          const d = k === "arrowleft" || k === "a" ? -1 : 1;
          if (g.row === 0) g.mapIdx = (g.mapIdx + TRACKS.length + d) % TRACKS.length;
          else if (g.row === 1) g.carIdx = (g.carIdx + CARS.length + d) % CARS.length;
          else if (g.row === 2) g.lapIdx = (g.lapIdx + LAP_OPTIONS.length + d) % LAP_OPTIONS.length;
          else g.diffIdx = (g.diffIdx + DIFFS.length + d) % DIFFS.length;
        } else if (k === "enter") { begin(); env.sfx("power"); return true; }
        else return false;
        env.sfx("blip");
        return true;
      }
      return ["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d", "shift", " "].includes(k);
    };
    return g;
  }

  M.register({
    id: "racing", name: "BCD Racing", icon: "🏎️", color: "#fb7185",
    desc: "Araba yarışı: 4 pist, 4 araba, rakipler, nitro, hız bölgeleri ve tur rekoru.",
    controls: ["← → direksiyon · ↑ gaz · ↓ fren", "Shift / Boşluk nitro · Enter yarışı başlat"],
    fields: ["phase", "row", "mapIdx", "carIdx", "lapIdx", "diffIdx", "bests", "laps", "lap", "position", "playerX", "speed", "steer", "sky", "nitro", "boosting", "braking", "time", "bestLap", "count", "place", "ai", "t", "msg", "msgT", "dist", "lapTimes", "final", "slip", "shake", "flash", "camX", "yaw"],
    make, draw,
  });
  window.__racing = { TRACKS, CARS, buildTrack, SEG };
})();
