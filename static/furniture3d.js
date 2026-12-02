// Ofis / Oyun Odası mobilya modelleri (düşük poligon, paylaşımlı geometri + materyal).
// office.js yardımcılarını (standard, addMesh, createRoundedBox, ...) ctx ile alır; döngüsel import yok.
// Yerel eksenler: nesne +z'ye bakar (oturan kişi +z yönünü görür), y yukarı.
import * as THREE from "three";

export function createFurniture(ctx) {
  const { standard, addMesh, createRoundedBox, canvasTexture, fabricTexture } = ctx;
  const geoCache = new Map();
  const matCache = new Map();
  const texCache = new Map();
  const box = (w, h, d) => {
    const key = `b${w}|${h}|${d}`;
    if (!geoCache.has(key)) geoCache.set(key, new THREE.BoxGeometry(w, h, d));
    return geoCache.get(key);
  };
  const cyl = (rt, rb, h, seg = 12) => {
    const key = `c${rt}|${rb}|${h}|${seg}`;
    if (!geoCache.has(key)) geoCache.set(key, new THREE.CylinderGeometry(rt, rb, h, seg));
    return geoCache.get(key);
  };
  const rbox = (w, h, d, r = 0.03, b = 2) => {
    const key = `r${w}|${h}|${d}|${r}|${b}`;
    if (!geoCache.has(key)) geoCache.set(key, createRoundedBox(w, h, d, r, b));
    return geoCache.get(key);
  };
  const mat = (key, make) => {
    if (!matCache.has(key)) matCache.set(key, make());
    return matCache.get(key);
  };
  const tex = (key, make) => {
    if (!texCache.has(key)) texCache.set(key, make());
    return texCache.get(key);
  };
  const chrome = () => mat("chrome", () => standard(0xd5d9de, { metalness: 0.92, roughness: 0.16 }));
  const gunmetal = () => mat("gunmetal", () => standard(0x4a4d53, { metalness: 0.65, roughness: 0.35 }));
  const black = () => mat("black", () => standard(0x15161a, { roughness: 0.55, metalness: 0.2 }));
  const place = (parent, g, x, y, z) => { g.position.set(x, y, z); parent.add(g); return g; };

  // ---------- Modern 3+2+1 koltuk takımı ----------
  function sofaFabric() {
    return mat("sofaFabric", () => new THREE.MeshStandardMaterial({
      map: fabricTexture("#a9afbd", "#ffffff22"), roughness: 0.85, metalness: 0.0,
    }));
  }

  /** n kişilik koltuk; döner: { group, seats: [oturma noktası grupları] }. +z'ye bakar. */
  function makeModernSofa(parent, x, z, yaw, n) {
    const fabric = sofaFabric();
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    group.rotation.y = yaw;
    const seatW = 0.74;
    const arm = 0.17;
    const inner = n * seatW;
    const W = inner + arm * 2;
    const D = 0.92;
    // gövde + ince krom ayaklar
    addMesh(group, rbox(inner + 0.04, 0.2, D - 0.06, 0.03), fabric, 0, 0.23, 0.0, false);
    [-1, 1].forEach((sx) => [-1, 1].forEach((sz) => {
      addMesh(group, cyl(0.032, 0.036, 0.1, 10), chrome(), sx * (W / 2 - 0.1), 0.05, sz * (D / 2 - 0.1), false);
    }));
    // kalın düz kolçaklar
    [-1, 1].forEach((side) => addMesh(group, rbox(arm, 0.5, D, 0.025), fabric, side * (W / 2 - arm / 2), 0.35, 0));
    // arka sırt çerçevesi (geniş, düz) + ayrı sırt minderleri
    addMesh(group, rbox(inner + 0.04, 0.56, 0.14, 0.03), fabric, 0, 0.58, -D / 2 + 0.07);
    const seats = [];
    for (let i = 0; i < n; i += 1) {
      const cx = (i - (n - 1) / 2) * seatW;
      addMesh(group, rbox(seatW - 0.03, 0.15, 0.7, 0.04), fabric, cx, 0.4, 0.07, false); // oturma minderi
      const back = addMesh(group, rbox(seatW - 0.05, 0.46, 0.15, 0.04), fabric, cx, 0.7, -0.2, false); // sırt minderi
      back.rotation.x = -0.14;
      const spot = new THREE.Group();
      spot.position.set(cx, 0, 0.05);
      group.add(spot);
      seats.push(spot);
    }
    parent.add(group);
    return { group, seats, width: W, depth: D };
  }

  // ---------- Orta sehpa (antrasit + ahşap, üstünde dergi / tablet / fincan) ----------
  function makeCoffeeTable(parent, x, z, yaw = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    const wood = mat("ctWood", () => standard(0x6b4a30, { roughness: 0.5 }));
    const anth = mat("ctAnth", () => standard(0x2b2d31, { roughness: 0.6, metalness: 0.2 }));
    addMesh(g, rbox(1.3, 0.05, 0.7, 0.025), anth, 0, 0.42, 0);
    addMesh(g, rbox(1.12, 0.03, 0.52, 0.02), wood, 0, 0.375, 0, false); // alt raf
    [-1, 1].forEach((sx) => [-1, 1].forEach((sz) => addMesh(g, box(0.05, 0.4, 0.05), anth, sx * 0.6, 0.2, sz * 0.3, false)));
    // dergiler
    const magA = mat("magA", () => standard(0x8b2635, { roughness: 0.6 }));
    const magB = mat("magB", () => standard(0xe6e1d6, { roughness: 0.6 }));
    addMesh(g, box(0.3, 0.012, 0.22), magA, -0.3, 0.452, 0.08, false).rotation.y = 0.3;
    addMesh(g, box(0.28, 0.012, 0.2), magB, -0.29, 0.464, 0.09, false).rotation.y = -0.1;
    // tablet
    addMesh(g, rbox(0.24, 0.012, 0.17, 0.01, 1), black(), 0.2, 0.452, 0.12, false).rotation.y = 0.4;
    // kahve fincanı + tabak
    const cup = mat("cup", () => standard(0xf5efe6, { roughness: 0.35 }));
    addMesh(g, cyl(0.07, 0.07, 0.008, 16), cup, 0.4, 0.449, -0.12, false);
    addMesh(g, cyl(0.045, 0.036, 0.075, 14), cup, 0.4, 0.49, -0.12, false);
    addMesh(g, cyl(0.036, 0.036, 0.004, 14), mat("coffee", () => standard(0x3b2314, { roughness: 0.3 })), 0.4, 0.526, -0.12, false);
    parent.add(g);
    return g;
  }

  // ---------- Kenar çerçeveli salon halısı ----------
  function makeFramedRug(parent, x, z, w, d) {
    const map = tex("framedRug", () => canvasTexture(512, 384, (c, W, H) => {
      c.fillStyle = "#2d3340"; c.fillRect(0, 0, W, H);
      c.fillStyle = "#c8ccd4"; c.fillRect(14, 14, W - 28, H - 28);
      c.fillStyle = "#3a4152"; c.fillRect(30, 30, W - 60, H - 60);
      c.fillStyle = "#4a5266"; c.fillRect(46, 46, W - 92, H - 92);
      c.strokeStyle = "rgba(255,255,255,0.08)"; c.lineWidth = 2;
      for (let i = 0; i < 40; i += 1) { c.beginPath(); c.moveTo(0, i * 10); c.lineTo(W, i * 10 + 30); c.stroke(); }
    }));
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map, roughness: 0.95 }));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(x, 0.012, z);
    rug.receiveShadow = true;
    parent.add(rug);
    return rug;
  }

  // ---------- Çalışma masası: sol keson (3 çekmece) + sağ U-ayak, antrasit ----------
  // Çalışan +z'ye bakar; masa onun önünde (z ≈ 0.62). Döner: { lamp, screens }.
  function makeAnthraciteDesk(parent, accent, makeDeskLamp) {
    const surface = 0.77;
    const top = mat("deskTop", () => standard(0x2b2d31, { roughness: 0.82, metalness: 0.05 }));
    const cz = 0.62;
    addMesh(parent, rbox(1.4, 0.06, 0.7, 0.012, 1), top, 0, surface - 0.03, cz);
    // sol (çalışanın solu = +x) keson + ara metal bağlantı
    const kx = 0.46;
    addMesh(parent, box(0.44, 0.62, 0.56), top, kx, 0.31, cz);
    addMesh(parent, box(0.1, 0.09, 0.14), gunmetal(), kx, 0.665, cz, false);
    [0.2, 0.2 + 0.2, 0.2 + 0.4].forEach((fy, i) => {
      const h = i === 2 ? 0.26 : 0.17;
      const y = i === 0 ? 0.52 : i === 1 ? 0.345 : 0.15;
      addMesh(parent, box(0.4, h - 0.012, 0.012), mat("drawer", () => standard(0x33363b, { roughness: 0.7 })), kx, y, cz - 0.285, false);
      addMesh(parent, box(0.14, 0.014, 0.02), chrome(), kx, y + (i === 2 ? 0.07 : 0.03), cz - 0.3, false);
    });
    // sağ U-profil metal ayak (iki dikey + zemin ayağı)
    const ux = -0.64;
    [cz - 0.28, cz + 0.28].forEach((uz) => addMesh(parent, box(0.04, surface - 0.06, 0.04), gunmetal(), ux, (surface - 0.06) / 2, uz, false));
    addMesh(parent, box(0.04, 0.04, 0.6), gunmetal(), ux, 0.02, cz, false);
    addMesh(parent, box(0.04, 0.04, 0.6), gunmetal(), ux, surface - 0.08, cz, false);
    // çift monitör
    const screens = [];
    const frame = mat("monFrame", () => standard(0x101114, { roughness: 0.5, metalness: 0.3 }));
    addMesh(parent, box(0.22, 0.012, 0.14), frame, 0, surface + 0.006, cz + 0.22, false);
    addMesh(parent, cyl(0.016, 0.016, 0.2, 8), frame, 0, surface + 0.1, cz + 0.24, false);
    [-1, 1].forEach((side) => {
      const mon = new THREE.Group();
      mon.position.set(side * 0.27, surface + 0.33, cz + 0.24);
      mon.rotation.y = side * 0.14;
      addMesh(mon, box(0.5, 0.31, 0.03), frame, 0, 0, 0, false);
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.47, 0.28),
        standard(0x101828, { emissive: accent, emissiveIntensity: 0.45, roughness: 0.3 }),
      );
      screen.position.z = -0.017;
      screen.rotation.y = Math.PI;
      mon.add(screen);
      parent.add(mon);
      screens.push(screen);
    });
    // klavye + mouse + aksesuarlar
    const kb = mat("kb", () => standard(0x23252a, { roughness: 0.6 }));
    addMesh(parent, rbox(0.42, 0.018, 0.13, 0.008, 1), kb, 0, surface + 0.009, cz - 0.1, false);
    addMesh(parent, rbox(0.06, 0.02, 0.1, 0.012, 1), kb, 0.3, surface + 0.01, cz - 0.1, false);
    addMesh(parent, cyl(0.035, 0.03, 0.09, 10), mat("mug", () => standard(0xe8e4dc, { roughness: 0.4 })), 0.5, surface + 0.045, cz + 0.15, false);
    addMesh(parent, box(0.14, 0.014, 0.19), mat("notepad", () => standard(0xf1ecd8, { roughness: 0.8 })), 0.46, surface + 0.007, cz - 0.02, false).rotation.y = 0.25;
    addMesh(parent, cyl(0.03, 0.025, 0.05, 8), mat("potTiny", () => standard(0xc47a45, { roughness: 0.7 })), -0.62, surface + 0.025, cz + 0.28, false);
    addMesh(parent, new THREE.SphereGeometry(0.04, 8, 6), mat("succ", () => standard(0x3e8f55, { roughness: 0.7 })), -0.62, surface + 0.075, cz + 0.28, false);
    return { lamp: makeDeskLamp(parent, -0.52, surface, cz + 0.12, accent), screens };
  }

  // ---------- Ergonomik fileli çalışma sandalyesi ----------
  function meshTexture() {
    return tex("meshTex", () => {
      const t = canvasTexture(64, 64, (c, W, H) => {
        c.fillStyle = "#1e2024"; c.fillRect(0, 0, W, H);
        c.strokeStyle = "rgba(255,255,255,0.14)"; c.lineWidth = 1;
        for (let i = -H; i < W + H; i += 5) { c.beginPath(); c.moveTo(i, 0); c.lineTo(i + H, H); c.stroke(); c.beginPath(); c.moveTo(i + H, 0); c.lineTo(i, H); c.stroke(); }
      });
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(3, 3);
      return t;
    });
  }

  function makeErgoChair(parent, x, z, yaw) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    const meshMat = mat("ergoMesh", () => new THREE.MeshStandardMaterial({ map: meshTexture(), color: 0x1e2024, roughness: 0.9, transparent: true, opacity: 0.9 }));
    const seatMat = mat("ergoSeat", () => new THREE.MeshStandardMaterial({ map: fabricTexture("#2a2d33", "#ffffff10"), roughness: 0.85 }));
    // 5 kollu parlak krom yıldız ayak + tekerlekler
    for (let leg = 0; leg < 5; leg += 1) {
      const a = (leg / 5) * Math.PI * 2;
      const spoke = addMesh(g, box(0.05, 0.03, 0.3), chrome(), Math.sin(a) * 0.15, 0.09, Math.cos(a) * 0.15, false);
      spoke.rotation.y = a;
      addMesh(g, cyl(0.022, 0.022, 0.05, 8), black(), Math.sin(a) * 0.29, 0.04, Math.cos(a) * 0.29, false);
      addMesh(g, cyl(0.03, 0.03, 0.03, 10), black(), Math.sin(a) * 0.29, 0.02, Math.cos(a) * 0.29, false).rotation.z = Math.PI / 2;
    }
    // siyah amortisör gövdesi + krom piston
    addMesh(g, cyl(0.04, 0.045, 0.2, 12), black(), 0, 0.2, 0, false);
    addMesh(g, cyl(0.026, 0.026, 0.12, 10), chrome(), 0, 0.32, 0, false);
    addMesh(g, rbox(0.3, 0.05, 0.28, 0.02, 1), black(), 0, 0.395, 0, false); // mekanizma
    // oturak
    addMesh(g, rbox(0.52, 0.09, 0.5, 0.045), seatMat, 0, 0.45, 0.01);
    // bel destekli kavisli file sırtlık (merkez + iki kanat) + çerçeve
    addMesh(g, rbox(0.34, 0.5, 0.025, 0.012, 1), meshMat, 0, 0.8, -0.235, false);
    [-1, 1].forEach((s) => {
      const wing = addMesh(g, rbox(0.1, 0.5, 0.025, 0.012, 1), meshMat, s * 0.2, 0.8, -0.215, false);
      wing.rotation.y = -s * 0.5;
    });
    addMesh(g, rbox(0.38, 0.1, 0.07, 0.03, 1), black(), 0, 0.63, -0.2, false); // bel desteği
    [-1, 1].forEach((s) => addMesh(g, box(0.025, 0.56, 0.03), black(), s * 0.245, 0.78, -0.225, false));
    addMesh(g, box(0.5, 0.025, 0.03), black(), 0, 1.06, -0.235, false);
    addMesh(g, box(0.03, 0.34, 0.04), black(), 0, 0.58, -0.22, false); // sırt omurgası
    // ayrı ayarlanabilir file başlık
    [-0.07, 0.07].forEach((hx) => addMesh(g, box(0.02, 0.14, 0.02), chrome(), hx, 1.12, -0.245, false));
    addMesh(g, rbox(0.3, 0.12, 0.04, 0.02, 1), meshMat, 0, 1.2, -0.245, false);
    // T-tipi kolçaklar
    [-1, 1].forEach((s) => {
      addMesh(g, box(0.03, 0.2, 0.03), black(), s * 0.28, 0.55, 0.0, false);
      addMesh(g, rbox(0.075, 0.03, 0.28, 0.012, 1), black(), s * 0.28, 0.66, 0.02, false);
      addMesh(g, box(0.05, 0.025, 0.05), black(), s * 0.265, 0.48, 0.0, false);
    });
    parent.add(g);
    return g;
  }

  // ---------- Dekor: Monstera / Ficus, raf ünitesi, su sebili, kahve standı, akustik panel, LED ----------
  function makeMonstera(parent, x, z, scale = 1) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.scale.setScalar(scale);
    addMesh(g, cyl(0.3, 0.24, 0.55, 16), mat("bigPot", () => standard(0xd8d2c6, { roughness: 0.55 })), 0, 0.275, 0);
    addMesh(g, cyl(0.28, 0.28, 0.02, 16), mat("soil", () => standard(0x2a1c12, { roughness: 1 })), 0, 0.55, 0, false);
    const stem = mat("stem", () => standard(0x4f6b3a, { roughness: 0.7 }));
    const leafM = mat("monsteraLeaf", () => standard(0x2a7a46, { roughness: 0.6, side: THREE.DoubleSide }));
    const leafG = geoCache.get("leaf") || (geoCache.set("leaf", new THREE.SphereGeometry(0.2, 10, 8)), geoCache.get("leaf"));
    for (let i = 0; i < 11; i += 1) {
      const a = i * 2.4;
      const r = 0.12 + (i % 4) * 0.1;
      const h = 0.85 + (i % 5) * 0.2;
      addMesh(g, cyl(0.012, 0.016, h - 0.5, 5), stem, Math.cos(a) * r * 0.5, 0.5 + (h - 0.5) / 2, Math.sin(a) * r * 0.5, false);
      const leaf = addMesh(g, leafG, leafM, Math.cos(a) * r, h, Math.sin(a) * r, false);
      leaf.scale.set(1.5, 0.12, 1.1);
      leaf.rotation.set(0.35 * Math.cos(a), a, 0.35 * Math.sin(a));
    }
    parent.add(g);
    return g;
  }

  function makeShelfUnit(parent, x, z, yaw) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw; // +z odaya bakar
    const wood = mat("shelfWood", () => standard(0x4a3220, { roughness: 0.55 }));
    addMesh(g, box(1.6, 2.1, 0.03), wood, 0, 1.05, -0.17);
    [-0.79, 0.79].forEach((sx) => addMesh(g, box(0.03, 2.1, 0.36), wood, sx, 1.05, 0, false));
    const cols = [0xc9b79a, 0x3d5a80, 0x8b2635, 0x6b705c, 0xe0d8c8];
    [0.03, 0.5, 0.97, 1.44, 1.91].forEach((y, row) => {
      addMesh(g, box(1.57, 0.03, 0.34), wood, 0, y, 0, false);
      if (row === 4) return;
      let cx = -0.7;
      for (let i = 0; cx < 0.7; i += 1) {
        const kind = (i + row) % 5;
        if (kind === 0) { // dosya kutusu
          addMesh(g, box(0.1, 0.3, 0.26), mat("fileBox" + (row % 3), () => standard(cols[row % 3], { roughness: 0.7 })), cx, y + 0.17, 0.02, false);
          cx += 0.13;
        } else if (kind === 1) { // kutu
          addMesh(g, box(0.22, 0.16, 0.24), mat("carton", () => standard(0xb08d62, { roughness: 0.8 })), cx + 0.05, y + 0.1, 0.02, false);
          cx += 0.27;
        } else if (kind === 2 && row % 2 === 0) { // ödül kupası
          addMesh(g, cyl(0.05, 0.03, 0.12, 10), mat("gold", () => standard(0xd4af37, { metalness: 0.8, roughness: 0.3 })), cx, y + 0.09, 0.02, false);
          addMesh(g, cyl(0.04, 0.04, 0.03, 10), mat("goldBase", () => standard(0x3a2a14, { roughness: 0.5 })), cx, y + 0.03, 0.02, false);
          cx += 0.14;
        } else { // kitap
          addMesh(g, box(0.045, 0.26 + (i % 3) * 0.03, 0.22), mat("book" + (i % 5), () => standard(cols[(i + row) % 5], { roughness: 0.7 })), cx, y + 0.15, 0.02, false);
          cx += 0.055;
        }
      }
    });
    parent.add(g);
    return g;
  }

  function makeWaterDispenser(parent, x, z, yaw = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    addMesh(g, rbox(0.34, 0.95, 0.34, 0.03), mat("dispBody", () => standard(0xe8ecef, { roughness: 0.4 })), 0, 0.475, 0);
    addMesh(g, box(0.2, 0.05, 0.02), mat("dispTapB", () => standard(0x2b6cb0, { emissive: 0x2b6cb0, emissiveIntensity: 0.4 })), -0.07, 0.8, 0.175, false);
    addMesh(g, box(0.2, 0.05, 0.02), mat("dispTapR", () => standard(0xc0392b, { emissive: 0xc0392b, emissiveIntensity: 0.4 })), 0.07, 0.72, 0.175, false);
    addMesh(g, cyl(0.15, 0.15, 0.42, 16), mat("jug", () => new THREE.MeshStandardMaterial({ color: 0x8fc8ee, transparent: true, opacity: 0.55, roughness: 0.1 })), 0, 1.16, 0, false);
    addMesh(g, cyl(0.06, 0.15, 0.08, 16), mat("jugNeck", () => new THREE.MeshStandardMaterial({ color: 0x8fc8ee, transparent: true, opacity: 0.55, roughness: 0.1 })), 0, 1.41, 0, false);
    parent.add(g);
    return g;
  }

  function makeCoffeeStand(parent, x, z, yaw = 0) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    const wood = mat("standWood", () => standard(0x3a2516, { roughness: 0.5 }));
    addMesh(g, rbox(0.9, 0.9, 0.45, 0.03), wood, 0, 0.45, 0);
    addMesh(g, rbox(0.96, 0.04, 0.5, 0.02), mat("standTop", () => standard(0x1d1a18, { roughness: 0.25, metalness: 0.2 })), 0, 0.92, 0, false);
    addMesh(g, rbox(0.3, 0.32, 0.28, 0.03), mat("espresso", () => standard(0xb8bcc2, { metalness: 0.75, roughness: 0.3 })), -0.2, 1.1, 0, false);
    addMesh(g, box(0.08, 0.03, 0.08), black(), -0.2, 0.98, 0.1, false);
    const cup = mat("standCup", () => standard(0xf5efe6, { roughness: 0.35 }));
    [0.05, 0.17, 0.29].forEach((cx) => addMesh(g, cyl(0.035, 0.03, 0.07, 10), cup, cx, 0.975, 0.04, false));
    addMesh(g, cyl(0.07, 0.08, 0.16, 12), mat("kettle", () => standard(0xc0392b, { roughness: 0.35, metalness: 0.4 })), 0.3, 1.02, -0.08, false);
    parent.add(g);
    return g;
  }

  function makeAcousticPanel(parent, x, y, z, yaw, w = 2.4, h = 1.6) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = yaw; // +z odaya bakar
    addMesh(g, box(w, h, 0.03), mat("acBack", () => standard(0x2a2622, { roughness: 1 })), 0, 0, 0, false);
    const slat = mat("slat", () => standard(0x9a6b3f, { roughness: 0.6 }));
    const n = Math.floor(w / 0.09);
    for (let i = 0; i < n; i += 1) addMesh(g, box(0.05, h, 0.04), slat, (i - (n - 1) / 2) * 0.09, 0, 0.035, false);
    parent.add(g);
    return g;
  }

  function makeLinearLed(parent, x, z, len, yaw = 0, ceilingY = 5.2, dropY = 4.35) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    addMesh(g, box(len, 0.06, 0.1), black(), 0, dropY, 0, false);
    addMesh(g, box(len - 0.06, 0.02, 0.07), mat("ledBar", () => standard(0xfff0d0, { emissive: 0xffe6b0, emissiveIntensity: 1.8, roughness: 0.3 })), 0, dropY - 0.035, 0, false);
    [-1, 1].forEach((s) => addMesh(g, cyl(0.004, 0.004, ceilingY - dropY, 4), gunmetal(), s * (len / 2 - 0.2), (ceilingY + dropY) / 2, 0, false));
    parent.add(g);
    return g;
  }

  // ---------- Oyun Odası: okey sandalyesi (deri/kadife, ahşap ayak, kollu, ergonomik sırt) ----------
  function makeOkeyChair(parent, x, z, yaw, cushionHex = "#3a1c26") {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = yaw;
    const key = "okeyChair" + cushionHex;
    const upholstery = mat(key, () => new THREE.MeshStandardMaterial({ map: fabricTexture(cushionHex, "#ffffff0d"), roughness: 0.55, metalness: 0.05 }));
    const wood = mat("okeyWood", () => standard(0x4a2c18, { roughness: 0.45 }));
    addMesh(g, rbox(0.56, 0.12, 0.54, 0.06, 3), upholstery, 0, 0.48, 0.02);
    // ergonomik kavisli sırt (alt bel dolgusu + üst gövde, hafif geriye eğik)
    const lumbar = addMesh(g, rbox(0.5, 0.2, 0.1, 0.05, 2), upholstery, 0, 0.66, -0.23);
    lumbar.rotation.x = -0.1;
    const back = addMesh(g, rbox(0.54, 0.4, 0.1, 0.06, 2), upholstery, 0, 0.94, -0.28);
    back.rotation.x = -0.17;
    addMesh(g, rbox(0.46, 0.07, 0.1, 0.04, 2), wood, 0, 1.17, -0.31, false); // ahşap üst çıta
    // kollar: ahşap dikme + deri dolgu
    [-1, 1].forEach((s) => {
      addMesh(g, box(0.035, 0.22, 0.035), wood, s * 0.29, 0.57, 0.12, false);
      addMesh(g, box(0.035, 0.28, 0.035), wood, s * 0.29, 0.6, -0.2, false);
      addMesh(g, rbox(0.08, 0.045, 0.4, 0.02, 1), upholstery, s * 0.29, 0.7, -0.04, false);
    });
    // konik ahşap ayaklar
    [[-0.24, -0.22], [0.24, -0.22], [-0.24, 0.24], [0.24, 0.24]].forEach(([lx, lz]) => {
      addMesh(g, cyl(0.026, 0.04, 0.44, 10), wood, lx, 0.22, lz, false);
    });
    parent.add(g);
    return g;
  }

  // ---------- Oyun Odası: okey masası detayları ----------
  /** Çerçevenin dört kenarına ıstaka yuvası, köşelere çay bardağı altlığı; yan sehpalar. Döner: yan sehpa konumları. */
  function decorateOkeyTable(group) {
    const wood = mat("trayWood", () => standard(0x6b4226, { roughness: 0.42 }));
    const dark = mat("trayDark", () => standard(0x2b170c, { roughness: 0.5 }));
    // ıstaka yuvaları: çerçeve üzerinde, oyun yüzeyinin dış kenarında (rack + masa yüzeyi ölçümü etkilenmez)
    [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((yaw) => {
      const tray = new THREE.Group();
      tray.rotation.y = yaw;
      addMesh(tray, box(0.92, 0.03, 0.12), wood, 0, 0.83, 1.085, false);
      addMesh(tray, box(0.92, 0.03, 0.02), dark, 0, 0.855, 1.14, false);
      addMesh(tray, box(0.92, 0.02, 0.02), dark, 0, 0.85, 1.03, false);
      group.add(tray);
    });
    // çay bardağı altlıkları + ince belli bardaklar
    const coaster = mat("coaster", () => standard(0x1a0f08, { roughness: 0.6 }));
    const tea = mat("teaGlass", () => new THREE.MeshStandardMaterial({ color: 0xc2410c, transparent: true, opacity: 0.75, roughness: 0.15 }));
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz], i) => {
      addMesh(group, cyl(0.06, 0.06, 0.01, 16), coaster, sx * 1.07, 0.82, sz * 1.07, false);
      if (i % 2 === 0) addMesh(group, cyl(0.036, 0.028, 0.09, 10), tea, sx * 1.07, 0.87, sz * 1.07, false);
    });
    // ahşap kenar şeridi (masif görünüm)
    addMesh(group, rbox(2.45, 0.05, 2.45, 0.08, 2), dark, 0, 0.69, 0, false);
    return [[1.75, 1.75], [-1.75, -1.75]];
  }

  function makeSideTable(parent, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    addMesh(g, cyl(0.2, 0.2, 0.025, 20), gunmetal(), 0, 0.62, 0, false);
    addMesh(g, cyl(0.02, 0.02, 0.6, 8), gunmetal(), 0, 0.31, 0, false);
    addMesh(g, cyl(0.17, 0.2, 0.02, 20), gunmetal(), 0, 0.01, 0, false);
    // metal küllük + çay
    addMesh(g, cyl(0.07, 0.06, 0.03, 14), chrome(), -0.06, 0.65, 0.04, false);
    addMesh(g, cyl(0.035, 0.028, 0.09, 10), mat("teaGlass", () => new THREE.MeshStandardMaterial({ color: 0xc2410c, transparent: true, opacity: 0.75, roughness: 0.15 })), 0.08, 0.7, -0.04, false);
    parent.add(g);
    return g;
  }

  // ---------- Oyun Odası dekoru: neon tabela, dart tahtası ----------
  function neonSign(parent, text, color, x, y, z, yaw, w = 2.4, h = 0.7) {
    const map = canvasTexture(512, Math.round(512 * h / w), (c, W, H) => {
      c.clearRect(0, 0, W, H);
      c.font = `700 ${Math.round(H * 0.5)}px Georgia, serif`;
      c.textAlign = "center"; c.textBaseline = "middle";
      c.shadowColor = color; c.shadowBlur = 18;
      c.strokeStyle = color; c.lineWidth = 6;
      c.strokeText(text, W / 2, H / 2);
      c.fillStyle = "#ffffff"; c.fillText(text, W / 2, H / 2);
    });
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({ map, transparent: true, emissive: new THREE.Color(color), emissiveMap: map, emissiveIntensity: 1.3, depthWrite: false }),
    );
    sign.position.set(x, y, z);
    sign.rotation.y = yaw;
    parent.add(sign);
    return sign;
  }

  function makeDartboard(parent, x, y, z, yaw) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = yaw;
    addMesh(g, rbox(0.62, 0.8, 0.07, 0.03, 1), mat("dartCab", () => standard(0x2a170d, { roughness: 0.5 })), 0, 0, 0);
    const map = tex("dart", () => canvasTexture(256, 256, (c, W, H) => {
      const cx = W / 2;
      const cols = ["#161616", "#f1e7c8"];
      for (let i = 0; i < 20; i += 1) {
        c.beginPath(); c.moveTo(cx, cx); c.arc(cx, cx, cx - 2, (i * Math.PI) / 10 - Math.PI / 20 - Math.PI / 2, ((i + 1) * Math.PI) / 10 - Math.PI / 20 - Math.PI / 2); c.closePath();
        c.fillStyle = cols[i % 2]; c.fill();
      }
      [[0.92, "#c0392b", "#1e8449"], [0.55, null, null]].forEach(([r, a, b]) => {
        if (!a) return;
        c.lineWidth = 9;
        for (let i = 0; i < 20; i += 1) {
          c.beginPath(); c.arc(cx, cx, cx * r, (i * Math.PI) / 10 - Math.PI / 20 - Math.PI / 2, ((i + 1) * Math.PI) / 10 - Math.PI / 20 - Math.PI / 2);
          c.strokeStyle = i % 2 ? a : b; c.stroke();
        }
      });
      c.fillStyle = "#1e8449"; c.beginPath(); c.arc(cx, cx, 16, 0, 7); c.fill();
      c.fillStyle = "#c0392b"; c.beginPath(); c.arc(cx, cx, 7, 0, 7); c.fill();
    }));
    const face = new THREE.Mesh(new THREE.CircleGeometry(0.27, 28), new THREE.MeshStandardMaterial({ map, roughness: 0.8 }));
    face.position.z = 0.04;
    g.add(face);
    parent.add(g);
    return g;
  }

  return {
    makeModernSofa, makeCoffeeTable, makeFramedRug, makeAnthraciteDesk, makeErgoChair,
    makeMonstera, makeShelfUnit, makeWaterDispenser, makeCoffeeStand, makeAcousticPanel, makeLinearLed,
    makeOkeyChair, decorateOkeyTable, makeSideTable, neonSign, makeDartboard, place,
  };
}
