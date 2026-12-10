// Yılbaşı teması (Ayarlar > Temalar > Yılbaşı): 3D odalara prosedürel çam ağacı, hediye kutuları ve kar.
// Hepsi kod ile üretilir (model/doku dosyası yok); geometri ve malzemeler paylaşılır, temizlikte dispose edilir.
import * as THREE from "three";

const RED = 0xdc2626;
const GOLD = 0xf59e0b;
const EMERALD = 0x059669;
const GIFT_STYLES = [
  { box: RED, ribbon: GOLD },
  { box: GOLD, ribbon: RED },
  { box: EMERALD, ribbon: GOLD },
  { box: 0xf8fafc, ribbon: RED },
  { box: 0x1d4ed8, ribbon: GOLD },
];

const shared = { geometries: new Set(), materials: new Map() };

function geo(geometry) {
  shared.geometries.add(geometry);
  return geometry;
}

function mat(color, options = {}) {
  const key = color + ":" + (options.emissive || 0) + ":" + (options.emissiveIntensity || 0) + ":" + (options.metalness || 0);
  if (!shared.materials.has(key)) {
    shared.materials.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...options }));
  }
  return shared.materials.get(key);
}

const BOX = geo(new THREE.BoxGeometry(1, 1, 1));
const BALL = geo(new THREE.SphereGeometry(1, 10, 8));

function mesh(geometry, material, x, y, z, sx, sy, sz) {
  const node = new THREE.Mesh(geometry, material);
  node.position.set(x, y, z);
  node.scale.set(sx, sy, sz);
  node.castShadow = false;
  node.receiveShadow = false;
  return node;
}

/** Tek hediye kutusu: gövde + iki kurdele şeridi + fiyonk. Orijin = taban merkezi. */
export function makeGift(w, h, d, style) {
  const group = new THREE.Group();
  const body = mat(style.box, { roughness: 0.4 });
  const ribbon = mat(style.ribbon, { roughness: 0.3, metalness: 0.25 });
  group.add(mesh(BOX, body, 0, h / 2, 0, w, h, d));
  group.add(mesh(BOX, ribbon, 0, h / 2, 0, w * 1.02, h * 1.01, d * 0.16));
  group.add(mesh(BOX, ribbon, 0, h / 2, 0, w * 0.16, h * 1.01, d * 1.02));
  const loop = Math.min(w, d) * 0.2;
  const top = h + loop * 0.35;
  [-1, 1].forEach((side) => {
    const wing = mesh(BALL, ribbon, side * loop * 0.9, top, 0, loop * 0.95, loop * 0.55, loop * 0.5);
    wing.rotation.z = side * 0.45;
    group.add(wing);
  });
  group.add(mesh(BALL, ribbon, 0, top, 0, loop * 0.5, loop * 0.5, loop * 0.5));
  return group;
}

/** Birkaç farklı boyutta hediye kutusundan küme. `seed` küme düzenini sabitler. Dönüş: { group, radius }. */
export function makeGiftCluster(seed = 0, count = 4) {
  const group = new THREE.Group();
  const sizes = [[0.5, 0.42, 0.5], [0.38, 0.3, 0.38], [0.58, 0.5, 0.42], [0.3, 0.26, 0.3], [0.44, 0.36, 0.34]];
  const spots = [[0, 0], [0.55, 0.12], [-0.42, 0.36], [0.2, -0.5], [-0.35, -0.38]];
  const n = Math.max(1, Math.min(count, sizes.length));
  for (let i = 0; i < n; i += 1) {
    const [w, h, d] = sizes[(i + seed) % sizes.length];
    const gift = makeGift(w, h, d, GIFT_STYLES[(i + seed * 2) % GIFT_STYLES.length]);
    gift.position.set(spots[i][0], 0, spots[i][1]);
    gift.rotation.y = ((i * 0.7 + seed) % 1.2) - 0.6;
    group.add(gift);
  }
  return { group, radius: 0.85 };
}

function starGeometry() {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 ? 0.07 : 0.17;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  shape.closePath();
  return geo(new THREE.ExtrudeGeometry(shape, { depth: 0.05, bevelEnabled: false }));
}

/**
 * Süslü çam ağacı: gövde, katmanlı yeşil koniler, parlayan renkli toplar, tepede altın yıldız, dibinde hediyeler.
 * Dönüş: { group, radius, update(time) } — update, topları yavaşça "yakıp söndürür".
 */
export function makeTree({ lights = true } = {}) {
  const group = new THREE.Group();
  group.add(mesh(geo(new THREE.CylinderGeometry(0.14, 0.2, 0.5, 10)), mat(0x5b3a1e), 0, 0.25, 0, 1, 1, 1));
  const tiers = [
    { y: 0.45, r: 1.0, h: 1.0, color: 0x14532d },
    { y: 1.15, r: 0.8, h: 0.9, color: 0x166534 },
    { y: 1.8, r: 0.6, h: 0.85, color: 0x15803d },
    { y: 2.4, r: 0.4, h: 0.75, color: 0x16a34a },
  ];
  const baubles = [];
  const palette = [RED, GOLD, 0x38bdf8, 0xf8fafc, 0xa855f7];
  tiers.forEach((tier, index) => {
    group.add(mesh(geo(new THREE.ConeGeometry(1, 1, 18)), mat(tier.color, { roughness: 0.85 }), 0, tier.y + tier.h / 2, 0, tier.r, tier.h, tier.r));
    const count = 4 + index;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + index * 0.9;
      const along = 0.3 + ((i * 0.37 + index * 0.21) % 0.45); // koninin yüzeyinde yukarıdan aşağı konum
      const rr = tier.r * (1 - along) * 0.98;
      const y = tier.y + tier.h * along;
      const color = palette[(i + index) % palette.length];
      const material = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.9, roughness: 0.25, metalness: 0.4 });
      const ball = mesh(BALL, material, Math.cos(angle) * rr, y, Math.sin(angle) * rr, 0.075, 0.075, 0.075);
      group.add(ball);
      baubles.push({ material, phase: i * 1.7 + index });
    }
  });
  const starMaterial = new THREE.MeshStandardMaterial({ color: GOLD, emissive: GOLD, emissiveIntensity: 1.4, roughness: 0.3, metalness: 0.5 });
  const star = new THREE.Mesh(starGeometry(), starMaterial);
  star.position.set(0, 3.2, -0.025);
  group.add(star);
  if (lights) {
    const glow = new THREE.PointLight(0xffc266, 0.9, 6.5, 1.8);
    glow.position.set(0, 1.9, 0.4);
    group.add(glow);
  }
  const gifts = makeGiftCluster(1, 4);
  gifts.group.position.set(0.15, 0, 1.25);
  group.add(gifts.group);
  group.userData.starMaterial = starMaterial;
  return {
    group,
    radius: 1.15,
    update(time) {
      baubles.forEach((entry) => { entry.material.emissiveIntensity = 0.55 + 0.45 * Math.sin(time * 2.1 + entry.phase); });
      starMaterial.emissiveIntensity = 1.2 + 0.35 * Math.sin(time * 1.6);
      star.rotation.y = Math.sin(time * 0.8) * 0.5;
    },
  };
}

function flakeTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.45, "rgba(255,255,255,0.7)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/**
 * Oda hacminde yavaşça süzülen THREE.Points kar taneleri.
 * bounds = { minX, maxX, minZ, maxZ, height }; setCount(n) yoğunluğu (Düşük grafik kalitesinde) değiştirir.
 */
export function makeSnow(bounds, count) {
  const MAX = 360;
  const positions = new Float32Array(MAX * 3);
  const speeds = new Float32Array(MAX);
  const sway = new Float32Array(MAX);
  const w = bounds.maxX - bounds.minX;
  const d = bounds.maxZ - bounds.minZ;
  for (let i = 0; i < MAX; i += 1) {
    positions[i * 3] = bounds.minX + Math.random() * w;
    positions[i * 3 + 1] = Math.random() * bounds.height;
    positions[i * 3 + 2] = bounds.minZ + Math.random() * d;
    speeds[i] = 0.25 + Math.random() * 0.35;
    sway[i] = Math.random() * Math.PI * 2;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const texture = flakeTexture();
  const material = new THREE.PointsMaterial({ map: texture, color: 0xffffff, size: 0.11, transparent: true, opacity: 0.85, depthWrite: false, sizeAttenuation: true });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;
  geometry.setDrawRange(0, Math.min(MAX, count));
  return {
    points,
    setCount(next) { geometry.setDrawRange(0, Math.max(0, Math.min(MAX, next))); },
    update(dt, time) {
      const shown = geometry.drawRange.count;
      for (let i = 0; i < shown; i += 1) {
        let y = positions[i * 3 + 1] - speeds[i] * dt;
        if (y < 0) {
          y = bounds.height;
          positions[i * 3] = bounds.minX + Math.random() * w;
          positions[i * 3 + 2] = bounds.minZ + Math.random() * d;
        }
        positions[i * 3 + 1] = y;
        positions[i * 3] += Math.sin(time * 0.6 + sway[i]) * 0.12 * dt;
      }
      geometry.attributes.position.needsUpdate = true;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}

/** Paylaşılan geometri ve malzemeleri bırakır (tema kapanınca). Ağaç topları kendi malzemesini taşır. */
export function disposeShared(root) {
  if (root) {
    root.traverse((node) => {
      if (node.isMesh && node.material && !shared.materials.has(materialKey(node.material))) {
        [].concat(node.material).forEach((material) => material.dispose());
      }
      if (node.isLight && node.dispose) node.dispose();
    });
  }
  shared.geometries.forEach((geometry) => geometry.dispose());
  shared.geometries.clear();
  shared.materials.forEach((material) => material.dispose());
  shared.materials.clear();
}

function materialKey(material) {
  for (const [key, value] of shared.materials) if (value === material) return key;
  return "";
}
