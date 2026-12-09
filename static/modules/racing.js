// BCD Racing: Oyun Odası konsolundaki TV'de oynanan sözde-3B (OutRun tarzı) araba yarışı.
// Saf canvas 2D, harici kütüphane yok. minigames.js motoruna register() ile bağlanır; çizim yalnızca oyun
// durumuna (g) bağlıdır: izleyiciler aynı çizimi yayın verisiyle yapar. Süreler s, mesafe birimi: segment = 200.
(function () {
  "use strict";
  const M = window.bcdMiniGames;
  if (!M || !M.register) return;
  const VW = 1024;
  const VH = 560;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const SEG = 200; // segment uzunluğu
  const ROAD_W = 2000; // yol yarı genişliği (dünya birimi)
  const RUMBLE = 3;
  const LANES = 3;
  const CAM_H = 1000;
  const FOV = 100;
  const CAM_DEPTH = 1 / Math.tan(((FOV / 2) * Math.PI) / 180);
  const PLAYER_Z = CAM_H * CAM_DEPTH;
  const DRAW_DIST = 110;
  const MAX_SPEED = SEG * 60; // 12000 birim/sn
  const STEP = 1 / 60;
  const CENTRIFUGAL = 0.32;

  // ---------------------------------------------------------------- Pistler
  const E = { in: (a, b, p) => a + (b - a) * Math.pow(p, 2), out: (a, b, p) => a + (b - a) * (1 - Math.pow(1 - p, 2)), both: (a, b, p) => a + (b - a) * (-Math.cos(p * Math.PI) / 2 + 0.5) };
  // Bölüm: [giriş, süre, çıkış, viraj, tepe]
  const S = 25;
  const TRACKS = [
    {
      id: "neon", name: "Neon Şehir", desc: "Gece yarısı, neon tabelalar, geniş virajlar.", level: "Kolay",
      sky: ["#0a0420", "#4a1170"], sun: "#ff4fd8", far: "#1a0b33", near: "#2b1050",
      grass: ["#10061c", "#160827"], road: ["#2a2540", "#312b4a"], rumble: ["#ff2fb3", "#22d3ee"], lane: "#e9d5ff", fog: "#1a0b33",
      scenery: "tower", ai: 0.94, laps: 3,
      build: [[S, S, S, 0, 0], [S, 50, S, 2, 0], [S, S, S, 0, 20], [S, 40, S, -3, -20], [S, S, S, 0, 0], [30, 60, 30, 4, 0], [S, 30, S, -2, 25], [S, 40, S, 0, -25], [S, 50, S, -4, 0], [S, S, S, 3, 0], [S, 70, S, 0, 0], [S, S, S, -3, 0]],
    },
    {
      id: "desert", name: "Çöl Yolu", desc: "Gün batımı, kumul tepeleri ve sert kıvrımlar.", level: "Orta",
      sky: ["#ff8f3a", "#ffe6b0"], sun: "#fff3c4", far: "#c9763a", near: "#a85a2b",
      grass: ["#dba55c", "#d09952"], road: ["#6a6a6a", "#767676"], rumble: ["#ffffff", "#d33a2c"], lane: "#fff", fog: "#f4c27e",
      scenery: "cactus", ai: 0.97, laps: 3,
      build: [[S, S, S, 0, 0], [S, 40, S, 0, 40], [S, S, S, 4, -40], [S, 30, S, -5, 20], [S, 40, S, 0, 60], [S, 30, S, 3, -60], [S, S, S, -3, 0], [S, 40, S, 6, 30], [S, 30, S, -6, -30], [S, 50, S, 0, 40], [S, 30, S, 4, -40], [S, S, S, -2, 0], [S, 40, S, 0, 20], [S, 30, S, 5, -20]],
    },
    {
      id: "coast", name: "Sahil Yolu", desc: "Palmiyeler, deniz kenarı, uzun hızlı düzlükler.", level: "Orta",
      sky: ["#2f93ff", "#c8ecff"], sun: "#fff6c8", far: "#4aa3c9", near: "#2d8a78",
      grass: ["#2fb56c", "#29a863"], road: ["#585a64", "#62646e"], rumble: ["#ffffff", "#2563eb"], lane: "#fff", fog: "#bfe6ff",
      scenery: "palm", ai: 1.0, laps: 3,
      build: [[S, 80, S, 0, 0], [S, 40, S, 3, 20], [S, S, S, 0, -20], [S, 40, S, -4, 40], [S, 60, S, 0, -40], [S, 40, S, 5, 0], [S, S, S, -2, 25], [S, 70, S, 0, -25], [S, 30, S, -5, 0], [S, S, S, 2, 0], [S, 90, S, 0, 0], [S, 30, S, 4, 30], [S, 40, S, -3, -30]],
    },
    {
      id: "snow", name: "Karlı Dağ", desc: "Dar virajlar, dik inişler. Uzmanlar için.", level: "Zor",
      sky: ["#6f9ecb", "#eef5fc"], sun: "#ffffff", far: "#a9c4de", near: "#7f9db8",
      grass: ["#eef4fa", "#dde9f3"], road: ["#4a4e57", "#545862"], rumble: ["#d9232d", "#ffffff"], lane: "#fff", fog: "#dbe8f4",
      scenery: "pine", ai: 1.03, laps: 3,
      build: [[S, S, S, 0, 0], [S, 30, S, 5, 40], [S, 30, S, -6, 60], [S, S, S, 0, -60], [S, 30, S, 6, -40], [S, 40, S, -4, 40], [S, 30, S, 7, 0], [S, 30, S, -7, 30], [S, 40, S, 0, -50], [S, 30, S, 5, 50], [S, S, S, -5, -50], [S, 40, S, 4, 0], [S, 30, S, -6, 30], [S, 30, S, 0, -30]],
    },
  ];
  const CARS = [
    { id: "red", name: "Kırmızı Şimşek", color: "#ef4444", dark: "#7f1d1d", top: 1.0, acc: 1.0, hnd: 0.95, note: "Dengeli" },
    { id: "blue", name: "Mavi Fırtına", color: "#3b82f6", dark: "#1e3a8a", top: 0.95, acc: 1.15, hnd: 1.1, note: "Hızlı kalkış" },
    { id: "gold", name: "Altın Kaplan", color: "#facc15", dark: "#854d0e", top: 1.07, acc: 0.85, hnd: 0.8, note: "Yüksek hız" },
    { id: "violet", name: "Mor Hayalet", color: "#a855f7", dark: "#581c87", top: 0.92, acc: 1.0, hnd: 1.3, note: "Keskin yol tutuşu" },
  ];
  const AI_COLORS = ["#10b981", "#f97316", "#e5e7eb", "#ec4899", "#22d3ee", "#84cc16"];
  const LAP_OPTIONS = [1, 3, 5];

  // ---------------------------------------------------------------- Pist üretimi (önbellekli)
  const built = {};
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }
  function buildTrack(def) {
    if (built[def.id]) return built[def.id];
    const segs = [];
    let lastY = 0;
    const add = (curve, y) => {
      const n = segs.length;
      segs.push({ index: n, curve, y0: lastY, y1: y, sprites: [], color: Math.floor(n / RUMBLE) % 2 });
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
    const rand = rng(def.id.length * 7919 + def.id.charCodeAt(0));
    for (let n = 6; n < segs.length; n += 3 + Math.floor(rand() * 5)) {
      const side = rand() < 0.5 ? -1 : 1;
      segs[n].sprites.push({ o: side * (1.35 + rand() * 1.6), s: 0.55 + rand() * 0.7, v: Math.floor(rand() * 3) });
      if (rand() < 0.35) segs[n].sprites.push({ o: -side * (1.4 + rand() * 1.8), s: 0.5 + rand() * 0.6, v: Math.floor(rand() * 3) });
    }
    const track = { def, segs, length: segs.length * SEG };
    built[def.id] = track;
    return track;
  }
  const trackOf = (g) => buildTrack(TRACKS[g.mapIdx] || TRACKS[0]);

  // ---------------------------------------------------------------- Çizim
  function shade(hex, amount) {
    const n = parseInt(hex.slice(1), 16);
    const f = (v) => clamp(Math.round(v + amount), 0, 255);
    return "rgb(" + f(n >> 16) + "," + f((n >> 8) & 255) + "," + f(n & 255) + ")";
  }

  function poly(c, color, x1, y1, w1, x2, y2, w2) {
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x1 - w1, y1); c.lineTo(x2 - w2, y2); c.lineTo(x2 + w2, y2); c.lineTo(x1 + w1, y1);
    c.closePath();
    c.fill();
  }

  function drawSky(c, def, sky) {
    const grad = c.createLinearGradient(0, 0, 0, VH * 0.62);
    grad.addColorStop(0, def.sky[0]);
    grad.addColorStop(1, def.sky[1]);
    c.fillStyle = grad;
    c.fillRect(0, 0, VW, VH);
    c.fillStyle = def.sun;
    c.globalAlpha = 0.92;
    c.beginPath();
    c.arc(((VW * 0.72 - sky * 0.15) % VW + VW) % VW, VH * 0.22, 46, 0, Math.PI * 2);
    c.fill();
    c.globalAlpha = 1;
    [[def.far, 0.28, 0.5, 90, 1], [def.near, 0.5, 0.36, 60, 2]].forEach(([color, par, base, amp, k]) => {
      const off = (((sky * par) % VW) + VW) % VW;
      c.fillStyle = color;
      c.beginPath();
      c.moveTo(0, VH);
      for (let x = 0; x <= VW; x += 32) {
        const wx = x + off;
        const h = Math.sin(wx * 0.011 * k) * amp * 0.5 + Math.sin(wx * 0.027 * k + 1.3) * amp * 0.35;
        c.lineTo(x, VH * base + 40 - h);
      }
      c.lineTo(VW, VH);
      c.closePath();
      c.fill();
    });
  }

  function drawScenery(c, def, x, y, w, v) {
    // x: orta, y: taban, w: genişlik (px)
    if (w < 3) return;
    const kind = def.scenery;
    if (kind === "tower") {
      const h = w * (2.2 + v * 0.8);
      c.fillStyle = v === 1 ? "#1d1038" : "#150b2c";
      c.fillRect(x - w / 2, y - h, w, h);
      c.fillStyle = [def.rumble[0], def.rumble[1], "#fde68a"][v];
      for (let r = 0; r < 7; r += 1) for (let k = 0; k < 3; k += 1) if ((r + k + v) % 2 === 0) c.fillRect(x - w / 2 + w * (0.12 + k * 0.3), y - h + h * (0.08 + r * 0.13), w * 0.18, h * 0.06);
      c.fillStyle = def.rumble[v % 2];
      c.fillRect(x - w / 2, y - h, w, Math.max(2, w * 0.05));
    } else if (kind === "cactus") {
      const h = w * 1.7;
      c.fillStyle = "#3f8f3a";
      c.fillRect(x - w * 0.11, y - h, w * 0.22, h);
      c.fillRect(x - w * 0.46, y - h * 0.65, w * 0.16, h * 0.32);
      c.fillRect(x - w * 0.46, y - h * 0.4, w * 0.4, w * 0.14);
      c.fillRect(x + w * 0.3, y - h * 0.8, w * 0.16, h * 0.3);
      c.fillRect(x + w * 0.06, y - h * 0.5, w * 0.4, w * 0.14);
      if (v === 2) { c.fillStyle = "#8a5a35"; c.beginPath(); c.arc(x + w * 0.6, y - w * 0.18, w * 0.2, Math.PI, 0); c.fill(); }
    } else if (kind === "palm") {
      const h = w * 2.1;
      c.strokeStyle = "#7a5230"; c.lineWidth = Math.max(2, w * 0.1);
      c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + w * 0.12, y - h * 0.5, x + w * 0.04, y - h); c.stroke();
      c.fillStyle = "#1f9d55";
      for (let k = -2; k <= 2; k += 1) {
        c.beginPath();
        c.moveTo(x + w * 0.04, y - h);
        c.quadraticCurveTo(x + k * w * 0.42, y - h - w * 0.5, x + k * w * 0.62, y - h + w * 0.2);
        c.quadraticCurveTo(x + k * w * 0.3, y - h - w * 0.15, x + w * 0.04, y - h);
        c.fill();
      }
    } else {
      const h = w * (1.9 + v * 0.3);
      c.fillStyle = "#6b4426"; c.fillRect(x - w * 0.06, y - h * 0.15, w * 0.12, h * 0.15);
      for (let k = 0; k < 3; k += 1) {
        c.fillStyle = k % 2 ? "#1f6b45" : "#236f4a";
        c.beginPath();
        c.moveTo(x, y - h + k * h * 0.2);
        c.lineTo(x + w * (0.3 + k * 0.12), y - h * 0.15 - (2 - k) * h * 0.2);
        c.lineTo(x - w * (0.3 + k * 0.12), y - h * 0.15 - (2 - k) * h * 0.2);
        c.closePath();
        c.fill();
      }
      c.fillStyle = "rgba(255,255,255,0.8)";
      c.beginPath(); c.moveTo(x, y - h); c.lineTo(x + w * 0.16, y - h * 0.74); c.lineTo(x - w * 0.16, y - h * 0.74); c.closePath(); c.fill();
    }
  }

  // Arkadan görünen araba: x orta, y taban, w genişlik
  function drawCar(c, x, y, w, color, dark, opts) {
    if (w < 4) return;
    const h = w * 0.58;
    const o = opts || {};
    c.fillStyle = "rgba(0,0,0,0.35)";
    c.beginPath(); c.ellipse(x, y, w * 0.58, w * 0.1, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#111";
    c.fillRect(x - w * 0.5, y - h * 0.34, w * 0.15, h * 0.34);
    c.fillRect(x + w * 0.35, y - h * 0.34, w * 0.15, h * 0.34);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x - w * 0.5, y - h * 0.3); c.lineTo(x - w * 0.46, y - h * 0.62); c.lineTo(x + w * 0.46, y - h * 0.62); c.lineTo(x + w * 0.5, y - h * 0.3); c.closePath(); c.fill();
    c.fillStyle = dark;
    c.fillRect(x - w * 0.5, y - h * 0.34, w, h * 0.1);
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(x - w * 0.34, y - h * 0.62); c.lineTo(x - w * 0.24, y - h * 0.95); c.lineTo(x + w * 0.24, y - h * 0.95); c.lineTo(x + w * 0.34, y - h * 0.62); c.closePath(); c.fill();
    c.fillStyle = "#0b1020";
    c.beginPath();
    c.moveTo(x - w * 0.28, y - h * 0.66); c.lineTo(x - w * 0.21, y - h * 0.9); c.lineTo(x + w * 0.21, y - h * 0.9); c.lineTo(x + w * 0.28, y - h * 0.66); c.closePath(); c.fill();
    c.fillStyle = o.brake ? "#ff2b2b" : "#b91c1c";
    c.fillRect(x - w * 0.46, y - h * 0.56, w * 0.2, h * 0.12);
    c.fillRect(x + w * 0.26, y - h * 0.56, w * 0.2, h * 0.12);
    if (o.nitro) {
      c.fillStyle = "#60a5fa";
      c.beginPath(); c.moveTo(x - w * 0.12, y - h * 0.2); c.lineTo(x, y + h * (0.1 + Math.random() * 0.25)); c.lineTo(x + w * 0.12, y - h * 0.2); c.fill();
    }
  }

  const fmtTime = (t) => {
    const s = Math.max(0, t);
    const m = Math.floor(s / 60);
    return m + ":" + (s - m * 60).toFixed(2).padStart(5, "0");
  };

  function placeNames(n) { return n + "."; }

  function drawRoad(g, env) {
    const c = env.c();
    const track = trackOf(g);
    const def = track.def;
    drawSky(c, def, g.sky || 0);
    const segs = track.segs;
    const len = segs.length;
    const pos = ((g.position % track.length) + track.length) % track.length;
    const baseIdx = Math.floor(pos / SEG) % len;
    const basePct = (pos % SEG) / SEG;
    const baseSeg = segs[baseIdx];
    const playerY = baseSeg.y0 + (baseSeg.y1 - baseSeg.y0) * basePct;
    let x = 0;
    let dx = -baseSeg.curve * basePct;
    let maxY = VH;
    const camX = g.playerX * ROAD_W;
    const cars = {};
    (g.ai || []).forEach((a) => {
      const idx = Math.floor((((a.z % track.length) + track.length) % track.length) / SEG) % len;
      (cars[idx] = cars[idx] || []).push(a);
    });
    const drawn = [];
    for (let n = 0; n < DRAW_DIST; n += 1) {
      const idx = (baseIdx + n) % len;
      const seg = segs[idx];
      const looped = idx < baseIdx;
      const camZ = pos - (looped ? track.length : 0);
      const proj = (wx, wy, wz) => {
        const cx = wx - camX;
        const cy = wy - (playerY + CAM_H);
        const cz = wz - camZ;
        const scale = CAM_DEPTH / cz;
        return { x: Math.round(VW / 2 + scale * cx * VW / 2), y: Math.round(VH / 2 - scale * cy * VH / 2), w: Math.round(scale * ROAD_W * VW / 2), scale };
      };
      const z1 = idx * SEG;
      const z2 = z1 + SEG;
      const p1 = proj(x, seg.y0, z1);
      const p2 = proj(x + dx, seg.y1, z2);
      x += dx;
      dx += seg.curve;
      seg.p1 = p1; seg.p2 = p2; seg.clip = maxY;
      seg.visible = !(p1.scale <= 0 || p2.scale <= 0 || p2.y >= p1.y || p2.y >= maxY || (z1 - camZ) <= CAM_DEPTH);
      if (!seg.visible) continue;
      const dark = seg.color;
      c.fillStyle = def.grass[dark];
      c.fillRect(0, p2.y, VW, p1.y - p2.y);
      const rw1 = p1.w * 1.16 / 1; const rw2 = p2.w * 1.16;
      const rumbleW1 = p1.w / Math.max(6, 2 * LANES), rumbleW2 = p2.w / Math.max(6, 2 * LANES);
      poly(c, def.rumble[dark], p1.x, p1.y, p1.w + rumbleW1 * 1.5, p2.x, p2.y, p2.w + rumbleW2 * 1.5);
      poly(c, def.road[dark], p1.x, p1.y, p1.w, p2.x, p2.y, p2.w);
      if (idx < RUMBLE * 2) poly(c, "#f5f5f5", p1.x, p1.y, p1.w, p2.x, p2.y, p2.w);
      if (!dark) {
        const lw1 = p1.w / 32, lw2 = p2.w / 32;
        for (let lane = 1; lane < LANES; lane += 1) {
          const lx1 = p1.x - p1.w + (p1.w * 2 * lane) / LANES;
          const lx2 = p2.x - p2.w + (p2.w * 2 * lane) / LANES;
          poly(c, def.lane, lx1, p1.y, lw1, lx2, p2.y, lw2);
        }
      }
      // sis: uzak segmentleri gökyüzü rengine karıştır
      const fog = clamp((n / DRAW_DIST) ** 2 * 1.1, 0, 0.9);
      if (fog > 0.02) {
        c.globalAlpha = fog;
        c.fillStyle = def.fog;
        c.fillRect(0, p2.y, VW, p1.y - p2.y + 1);
        c.globalAlpha = 1;
      }
      maxY = p1.y;
      void rw1; void rw2;
    }
    // arkadan öne: dekor ve rakipler
    for (let n = DRAW_DIST - 1; n > 0; n -= 1) {
      const idx = (baseIdx + n) % len;
      const seg = segs[idx];
      if (!seg.visible) continue;
      const { p1 } = seg;
      const fog = clamp((n / DRAW_DIST) ** 2 * 1.1, 0, 0.9);
      const clipped = seg.clip < p1.y;
      const withClip = (fn) => {
        if (!clipped) { fn(); return; }
        c.save(); c.beginPath(); c.rect(0, 0, VW, seg.clip); c.clip(); fn(); c.restore();
      };
      seg.sprites.forEach((sp) => {
        const sx = p1.x + p1.scale * sp.o * ROAD_W * VW / 2;
        const sw = p1.w * 0.36 * sp.s;
        withClip(() => {
          c.globalAlpha = 1 - fog * 0.85;
          drawScenery(c, def, sx, p1.y, sw, sp.v);
          c.globalAlpha = 1;
        });
      });
      (cars[idx] || []).forEach((a) => {
        const along = ((((a.z % track.length) + track.length) % track.length) - idx * SEG) / SEG;
        const ax = (seg.p1.x + (seg.p2.x - seg.p1.x) * along) + p1.scale * a.x * ROAD_W * VW / 2;
        const ay = seg.p1.y + (seg.p2.y - seg.p1.y) * along;
        const aw = p1.w * 0.42;
        withClip(() => {
          c.globalAlpha = 1 - fog * 0.8;
          drawCar(c, ax, ay, aw, a.c, shade(a.c, -80), { brake: false });
          c.globalAlpha = 1;
        });
        drawn.push(a);
      });
    }
    // oyuncu
    const car = CARS[g.carIdx] || CARS[0];
    const bob = (g.speed > 0 ? Math.sin((g.t || 0) * 40) * 1.2 : 0) * (g.speed / MAX_SPEED);
    const slope = (baseSeg.y1 - baseSeg.y0) / SEG;
    const px = VW / 2 + (g.steer || 0) * 6;
    drawCar(c, px, VH - 38 + bob - clamp(slope * 40, -10, 10), 188, car.color, car.dark, { brake: g.braking, nitro: g.boosting });
    // yan hız çizgileri
    if (g.boosting) {
      c.strokeStyle = "rgba(180,220,255,0.35)"; c.lineWidth = 2;
      for (let i = 0; i < 14; i += 1) {
        const a = (i / 14) * Math.PI * 2 + (g.t || 0) * 3;
        c.beginPath(); c.moveTo(VW / 2 + Math.cos(a) * 280, VH / 2 + Math.sin(a) * 160); c.lineTo(VW / 2 + Math.cos(a) * 520, VH / 2 + Math.sin(a) * 300); c.stroke();
      }
    }
  }

  function bar(c, x, y, w, h, value, color) {
    c.fillStyle = "rgba(255,255,255,0.12)"; c.fillRect(x, y, w, h);
    c.fillStyle = color; c.fillRect(x, y, w * clamp(value, 0, 1), h);
  }

  function drawSelect(g, env) {
    const c = env.c();
    env.panel(env.L, "rgba(236,72,153,0.16)");
    env.text("BCD RACING", 70, 52, 46, "#fb7185", "left", 900);
    env.text("Pist, araba ve tur sayısını seç", 70, 92, 20, "#8b8f9a", "left", 500);
    // Pist kartları
    env.text("PİST", 70, 132, 18, "#6b7080", "left", 800);
    TRACKS.forEach((t, i) => {
      const x = 70 + i * 232;
      const on = i === g.mapIdx;
      const grad = c.createLinearGradient(x, 150, x, 270);
      grad.addColorStop(0, t.sky[0]); grad.addColorStop(0.62, t.sky[1]); grad.addColorStop(0.62, t.grass[0]); grad.addColorStop(1, t.grass[1]);
      c.fillStyle = grad; c.fillRect(x, 150, 212, 120);
      c.fillStyle = t.road[0];
      c.beginPath(); c.moveTo(x + 106, 192); c.lineTo(x + 140, 270); c.lineTo(x + 72, 270); c.closePath(); c.fill();
      c.strokeStyle = on ? (g.row === 0 ? "#fb7185" : "#fff") : "rgba(255,255,255,0.15)";
      c.lineWidth = on ? 4 : 1; c.strokeRect(x, 150, 212, 120);
      env.text(t.name, x + 106, 292, 21, on ? "#fff" : "#9aa0ad", "center", 800);
    });
    // Araba kartları
    env.text("ARABA", 70, 332, 18, "#6b7080", "left", 800);
    CARS.forEach((car, i) => {
      const x = 70 + i * 232;
      const on = i === g.carIdx;
      c.fillStyle = on ? "rgba(255,255,255,0.08)" : "rgba(255,255,255,0.03)";
      c.fillRect(x, 350, 212, 92);
      c.strokeStyle = on ? (g.row === 1 ? "#fb7185" : "#fff") : "rgba(255,255,255,0.15)";
      c.lineWidth = on ? 4 : 1; c.strokeRect(x, 350, 212, 92);
      drawCar(c, x + 106, 424, 92, car.color, car.dark);
      env.text(car.name, x + 106, 458, 17, on ? "#fff" : "#9aa0ad", "center", 800);
    });
    // Tur sayısı
    env.text("TUR", 70, 492, 18, "#6b7080", "left", 800);
    LAP_OPTIONS.forEach((n, i) => {
      const x = 140 + i * 90;
      const on = i === g.lapIdx;
      c.fillStyle = on ? (g.row === 2 ? "#fb7185" : "#fff") : "rgba(255,255,255,0.08)";
      c.fillRect(x, 474, 72, 38);
      env.text(String(n), x + 36, 494, 24, on ? "#111" : "#9aa0ad", "center", 900);
    });
    env.text("↑↓ satır · ←→ değiştir · Enter: Yarışı Başlat", 70, 538, 18, "#8b8f9a", "left", 600);
    // Sağ panel: seçili pist + araba özellikleri
    const t = TRACKS[g.mapIdx];
    const car = CARS[g.carIdx];
    env.panel(env.R, "rgba(251,113,133,0.14)");
    env.text(t.name.toUpperCase(), env.R.x + 70, 70, 40, "#fb7185", "left", 900);
    env.text(t.desc, env.R.x + 70, 112, 20, "#c7c9d1", "left", 500);
    env.text("Zorluk: " + t.level + " · " + LAP_OPTIONS[g.lapIdx] + " tur", env.R.x + 70, 146, 22, env.CYAN, "left", 700);
    env.text("Rekor (en iyi süre)", env.R.x + 70, 196, 20, "#8b8f9a", "left", 600);
    env.text(g.bests && g.bests[t.id] ? fmtTime(g.bests[t.id]) : "—", env.R.x + 70, 236, 40, env.GOLD, "left", 900);
    env.text(car.name, env.R.x + 70, 300, 30, car.color, "left", 900);
    env.text(car.note, env.R.x + 70, 332, 20, "#8b8f9a", "left", 600);
    [["Hız", car.top / 1.07], ["Ivmelenme", car.acc / 1.15], ["Yol tutuş", car.hnd / 1.3]].forEach(([label, v], i) => {
      env.text(label, env.R.x + 70, 380 + i * 42, 20, "#c7c9d1", "left", 600);
      bar(c, env.R.x + 230, 368 + i * 42, 300, 22, v, car.color);
    });
    env.text("Shift / Boşluk: Nitro · N: ses · ESC: kapat", env.R.x + 70, 530, 18, "#6b7080", "left", 500);
  }

  function drawHud(g, env) {
    const c = env.c();
    // üst şerit
    c.fillStyle = "rgba(0,0,0,0.5)"; c.fillRect(0, 0, VW, 44);
    env.text("SIRA", 18, 22, 15, "#9aa0ad", "left", 700);
    env.text(g.place + "/" + (g.ai.length + 1), 76, 22, 26, "#fde68a", "left", 900);
    env.text("TUR", 190, 22, 15, "#9aa0ad", "left", 700);
    env.text(Math.min(g.lap, g.laps) + "/" + g.laps, 236, 22, 26, "#fff", "left", 900);
    env.text("SÜRE", 330, 22, 15, "#9aa0ad", "left", 700);
    env.text(fmtTime(g.time), 388, 22, 26, "#fff", "left", 900);
    env.text(TRACKS[g.mapIdx].name, VW - 18, 22, 20, "#c7c9d1", "right", 700);
    // hız göstergesi
    const kmh = Math.round((g.speed / MAX_SPEED) * 280);
    c.fillStyle = "rgba(0,0,0,0.5)"; c.fillRect(VW - 210, VH - 92, 192, 74);
    env.text(String(kmh), VW - 126, VH - 58, 44, "#fff", "center", 900);
    env.text("km/sa", VW - 56, VH - 50, 17, "#9aa0ad", "center", 700);
    // nitro
    c.fillStyle = "rgba(0,0,0,0.5)"; c.fillRect(18, VH - 56, 220, 38);
    env.text("NİTRO", 28, VH - 37, 14, "#9aa0ad", "left", 800);
    bar(c, 92, VH - 46, 136, 18, g.nitro, g.boosting ? "#60a5fa" : "#22d3ee");
    if (g.phase === "count") {
      const n = Math.ceil(g.count);
      env.text(n > 0 ? String(n) : "BAŞLA!", VW / 2, VH * 0.34, 150, n > 0 ? "#fff" : "#4ade80", "center", 900);
    }
    if (g.msg && g.msgT > 0) env.text(g.msg, VW / 2, 90, 34, "#fde68a", "center", 900);
    if (g.phase === "done") {
      c.fillStyle = "rgba(4,5,9,0.65)"; c.fillRect(0, 150, VW, 230);
      env.text(g.place === 1 ? "BİRİNCİSİN! 🏆" : g.place + ". SIRA", VW / 2, 215, 70, g.place === 1 ? "#facc15" : "#fff", "center", 900);
      env.text("Süre " + fmtTime(g.time) + (g.bestLap ? " · En iyi tur " + fmtTime(g.bestLap) : ""), VW / 2, 290, 30, env.CYAN, "center", 700);
      env.text("Puan: " + g.score, VW / 2, 340, 30, env.GOLD, "center", 800);
    }
  }

  function drawPanel(g, env) {
    const c = env.c();
    env.panel(env.R, "rgba(251,113,133,0.14)");
    env.text("BCD RACING", env.R.x + 70, 70, 46, "#fb7185", "left", 900);
    const car = CARS[g.carIdx] || CARS[0];
    env.text(car.name, env.R.x + 70, 112, 22, car.color, "left", 800);
    env.stats([["Sıra", g.place + " / " + (g.ai.length + 1)], ["Tur", Math.min(g.lap, g.laps) + " / " + g.laps], ["Süre", fmtTime(g.time)], ["En iyi tur", g.bestLap ? fmtTime(g.bestLap) : "—", env.CYAN]], 180);
    // ilerleme çubuğu: oyuncu ve rakipler
    const x0 = env.R.x + 70;
    const wBar = env.R.w - 140;
    const y = 440;
    c.fillStyle = "rgba(255,255,255,0.14)"; c.fillRect(x0, y, wBar, 8);
    const track = trackOf(g);
    const prog = (z) => (((z % track.length) + track.length) % track.length) / track.length;
    (g.ai || []).forEach((a) => { c.fillStyle = a.c; c.beginPath(); c.arc(x0 + prog(a.z) * wBar, y + 4, 7, 0, Math.PI * 2); c.fill(); });
    c.fillStyle = car.color; c.strokeStyle = "#fff"; c.lineWidth = 2;
    c.beginPath(); c.arc(x0 + prog(g.position) * wBar, y + 4, 10, 0, Math.PI * 2); c.fill(); c.stroke();
    env.help(["← → direksiyon · ↑ gaz · ↓ fren", "Shift / Boşluk nitro · ESC kapat"]);
  }

  function draw(g, env) {
    if (g.phase === "select") { drawSelect(g, env); return; }
    drawRoad(g, env);
    drawHud(g, env);
    drawPanel(g, env);
  }

  // ---------------------------------------------------------------- Oyun mantığı
  function make(env) {
    const bests = {};
    TRACKS.forEach((t) => {
      try { bests[t.id] = Number(localStorage.getItem("bcd-racing-time-" + t.id) || 0) || 0; } catch (error) { bests[t.id] = 0; }
    });
    const g = {
      phase: "select", row: 0, mapIdx: 0, carIdx: 0, lapIdx: 1, bests,
      laps: 3, lap: 1, position: 0, playerX: 0, speed: 0, steer: 0, sky: 0, nitro: 1, boosting: false, braking: false,
      time: 0, lapTime: 0, bestLap: 0, count: 3, place: 1, ai: [], t: 0, msg: "", msgT: 0, score: 0, over: false, doneT: 0,
      dist: 0, offT: 0, bumpT: 0,
    };
    let track = null;
    let car = CARS[0];
    let lastTick = 0;
    let acc = 0;
    const held = (...k) => k.some((key) => env.held.has(key));

    function begin() {
      track = buildTrack(TRACKS[g.mapIdx]);
      car = CARS[g.carIdx];
      g.laps = LAP_OPTIONS[g.lapIdx];
      g.lap = 1; g.lapTotal = 0; g.position = 0; g.dist = 0; g.playerX = 0; g.speed = 0; g.nitro = 1; g.time = 0; g.lapTime = 0; g.bestLap = 0; g.sky = 0; g.score = 0;
      g.phase = "count"; g.count = 3.99; g.msg = ""; g.msgT = 0; g.place = 6;
      const lanes = [-0.75, -0.45, -0.15, 0.2, 0.5];
      const rnd = rng(g.mapIdx * 131 + g.carIdx * 17 + 5);
      g.ai = lanes.map((x, i) => ({
        x, tx: x, c: AI_COLORS[i % AI_COLORS.length], z: PLAYER_Z + 600 + (i + 1) * 520 + (i % 2 ? 260 : 0), dist: 0,
        speed: 0, top: MAX_SPEED * track.def.ai * (0.9 + rnd() * 0.14), wob: rnd() * 6,
      }));
      g.ai.forEach((a) => { a.dist = a.z; });
      lastTick = 0;
    }
    g.update = (dtMs) => {
      acc += Math.min(dtMs, 100) / 1000;
      while (acc >= STEP) { acc -= STEP; tick(STEP); }
    };

    function ranking() {
      const all = g.ai.map((a) => a.dist).concat([g.dist + PLAYER_Z]);
      const mine = g.dist + PLAYER_Z;
      return 1 + all.slice(0, -1).filter((d) => d > mine).length;
    }

    function tick(dt) {
      g.t += dt;
      if (g.msgT > 0) g.msgT -= dt;
      if (g.phase === "select") return;
      if (g.phase === "count") {
        const before = Math.ceil(g.count);
        g.count -= dt;
        const after = Math.ceil(g.count);
        if (after !== before) env.sfx(after > 0 ? "blip" : "power");
        if (g.count <= -0.6) { g.phase = "race"; }
        return;
      }
      const len = track.length;
      const seg = track.segs[Math.floor(((g.position % len) + len) % len / SEG) % track.segs.length];
      const racing = g.phase === "race";
      const limit = MAX_SPEED * car.top;
      const accel = (limit / 5) * car.acc;
      const speedPct = g.speed / MAX_SPEED;
      const turn = dt * 2 * speedPct * car.hnd;
      let steer = 0;
      if (racing) {
        if (held("arrowleft", "a")) { g.playerX -= turn; steer = -1; }
        if (held("arrowright", "d")) { g.playerX += turn; steer = 1; }
      }
      g.steer += (steer - g.steer) * 0.25;
      g.playerX -= turn * speedPct * seg.curve * CENTRIFUGAL;
      g.braking = racing && held("arrowdown", "s");
      const wantNitro = racing && held("shift", " ") && g.nitro > 0.02;
      g.boosting = wantNitro;
      if (g.boosting) g.nitro = Math.max(0, g.nitro - dt * 0.33);
      else g.nitro = Math.min(1, g.nitro + dt * 0.05);
      const cap = limit * (g.boosting ? 1.28 : 1);
      if (racing && held("arrowup", "w")) g.speed += accel * (g.boosting ? 2.2 : 1) * dt;
      else if (g.braking) g.speed -= MAX_SPEED * dt;
      else g.speed -= (MAX_SPEED / 5) * dt;
      if ((g.playerX < -1 || g.playerX > 1) && g.speed > MAX_SPEED / 4) {
        g.speed -= (MAX_SPEED / 2) * dt;
        g.offT += dt;
      }
      // dekora çarpma: yolun kenarında, o segmentte dekor varsa sert yavaşlar
      if (Math.abs(g.playerX) > 1.25) {
        for (const sp of seg.sprites) {
          if (Math.abs(g.playerX - sp.o) < 0.35 && g.speed > MAX_SPEED / 5) {
            g.speed = MAX_SPEED / 8; g.bumpT = 0.4; env.sfx("hit");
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
          const lt = g.time - (g.lapTotal || 0);
          g.lapTotal = g.time;
          if (!g.bestLap || lt < g.bestLap) g.bestLap = lt;
          if (g.lap >= g.laps) {
            g.phase = "done"; g.doneT = 3.2; g.place = ranking();
            const pts = (7 - g.place) * 400 + Math.max(0, Math.round((g.laps * 70 - g.time) * 8));
            g.score = pts;
            try {
              const key = "bcd-racing-time-" + track.def.id;
              const prev = Number(localStorage.getItem(key) || 0) || 0;
              if (g.laps === 3 && (!prev || g.time < prev)) { localStorage.setItem(key, String(g.time)); g.bests[track.def.id] = g.time; }
            } catch (error) { /* depolama kapalı */ }
            env.sfx(g.place === 1 ? "win" : "coin");
          } else {
            g.lap += 1; g.msg = g.lap === g.laps ? "SON TUR!" : g.lap + ". TUR"; g.msgT = 1.8; env.sfx("coin");
          }
        }
      }
      if (racing) g.time += dt;
      // rakipler
      const pDist = g.dist + PLAYER_Z;
      g.ai.forEach((a) => {
        const gap = a.dist - pDist;
        let v = a.top;
        if (g.phase === "done") v *= 0.6;
        else if (gap > 2600) v *= 0.93;
        else if (gap < -2200) v *= 1.07;
        a.speed += (v - a.speed) * Math.min(1, dt * 0.9);
        if (g.phase === "count") a.speed = 0;
        a.dist += a.speed * dt;
        a.z = a.dist % len;
        // oyuncuyu savuştur
        a.tx += (clamp(a.tx, -0.85, 0.85) - a.tx) * 0.1;
        if (gap > -500 && gap < 900 && Math.abs(a.x - g.playerX) < 0.32) a.tx = a.x + (a.x >= g.playerX ? 0.45 : -0.45);
        a.tx = clamp(a.tx, -0.85, 0.85);
        a.x += (a.tx - a.x) * Math.min(1, dt * 1.6) + Math.sin(g.t * 0.8 + a.wob) * 0.0016;
        // çarpışma
        if (Math.abs(gap) < 330 && Math.abs(a.x - g.playerX) < 0.26 && g.speed > a.speed * 0.9) {
          g.speed = a.speed * 0.82;
          if (g.bumpT <= 0) { g.bumpT = 0.35; env.sfx("hit"); }
        }
      });
      if (g.bumpT > 0) g.bumpT -= dt;
      if (g.phase === "race" || g.phase === "done") g.place = ranking();
      if (g.phase === "done") {
        g.doneT -= dt;
        if (g.doneT <= 0) env.finish();
      }
    }

    g.key = (event) => {
      const k = event.key.toLowerCase();
      if (g.phase === "select") {
        if (k === "arrowup" || k === "w") g.row = (g.row + 2) % 3;
        else if (k === "arrowdown" || k === "s") g.row = (g.row + 1) % 3;
        else if (k === "arrowleft" || k === "a" || k === "arrowright" || k === "d") {
          const d = k === "arrowleft" || k === "a" ? -1 : 1;
          if (g.row === 0) g.mapIdx = (g.mapIdx + TRACKS.length + d) % TRACKS.length;
          else if (g.row === 1) g.carIdx = (g.carIdx + CARS.length + d) % CARS.length;
          else g.lapIdx = (g.lapIdx + LAP_OPTIONS.length + d) % LAP_OPTIONS.length;
        } else if (k === "enter") { begin(); env.sfx("power"); return true; }
        else return false;
        env.sfx("blip");
        return true;
      }
      return ["arrowup", "arrowdown", "arrowleft", "arrowright", "w", "a", "s", "d", "shift", " "].includes(k);
    };
    void lastTick;
    return g;
  }

  M.register({
    id: "racing", name: "BCD Racing", icon: "🏎️", color: "#fb7185",
    desc: "Araba yarışı: 4 pist, 4 araba, rakipler, nitro ve tur rekoru.",
    controls: ["← → direksiyon · ↑ gaz · ↓ fren", "Shift / Boşluk nitro · Enter yarışı başlat"],
    fields: ["phase", "row", "mapIdx", "carIdx", "lapIdx", "bests", "laps", "lap", "position", "playerX", "speed", "steer", "sky", "nitro", "boosting", "braking", "time", "bestLap", "count", "place", "ai", "t", "msg", "msgT", "dist"],
    make, draw,
  });
  window.__racing = { TRACKS, CARS, buildTrack, SEG };
})();
