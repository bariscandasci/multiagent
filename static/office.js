import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";

// Sahne içi etiketler: uzakta ve ekran kenarında yumuşakça gizlenir (yarı kesik etiket kalmaz).
const LABEL_FADE_NEAR = 13;
const LABEL_FADE_FAR = 20;
const LABEL_EDGE_SOFT = 0.78;
const LABEL_EDGE_HARD = 0.96;
function applyLabelFade(el, ndcX, ndcY, distance) {
  const dist = clamp01((LABEL_FADE_FAR - distance) / (LABEL_FADE_FAR - LABEL_FADE_NEAR));
  const edge = Math.max(Math.abs(ndcX), Math.abs(ndcY));
  const inside = clamp01((LABEL_EDGE_HARD - edge) / (LABEL_EDGE_HARD - LABEL_EDGE_SOFT));
  const opacity = Math.min(dist, inside);
  el.style.opacity = opacity.toFixed(2);
  el.style.visibility = opacity < 0.03 ? "hidden" : "";
}
function clamp01(value) { return value < 0 ? 0 : value > 1 ? 1 : value; }
const _hudVec = new THREE.Vector3();
class HudLabel extends CSS2DObject {
  constructor(element) {
    super(element);
    this.onAfterRender = (_renderer, _scene, cam) => {
      if (!cam || !this.element || this.element.style.display === "none") return;
      const world = this.getWorldPosition(_hudVec);
      const distance = world.distanceTo(cam.position);
      world.project(cam);
      applyLabelFade(this.element, world.x, world.y, distance);
    };
  }
}
import { CSS3DObject, CSS3DRenderer } from "three/addons/renderers/CSS3DRenderer.js";
import { buildCoffeeCorner, preloadCoffeeModels } from "/static/modules/coffee_corner.js?v=20261202-1";
import { buildLoungeSofa, preloadSofaModel } from "/static/modules/sofa.js?v=20261202-1";
import { buildBeanbags, createPadProp, preloadBeanbagModels, LOUNGE_HIP } from "/static/modules/beanbag.js?v=20261209-2";
import { makeGiftCluster, makeTree, makeSnow, disposeShared } from "/static/modules/newyear3d.js?v=20261210-1";
import { createParts, hairMaterials } from "/static/modules/avatar_parts.js?v=20261211-2";
import { buildArcadeRow, nearestArcade, preloadArcadeModel, ARCADE_SCREEN } from "/static/modules/arcade.js?v=20261202-1";
import { createOkey101Rack } from "/okey101_3d.js?v=20261203-2";
import { createPisti3D, createTavla3D } from "/table3d_games.js?v=20261129-1";

const HOME = {
  position: new THREE.Vector3(1.2, 3.2, 6.4),
  target: new THREE.Vector3(-1.4, 1.35, 0.2),
};

// ---- Ofis yerleşim planı ----
// Oda 22 x 18 m (x: -11..11, z: -9..9). Varsayılan bakışta sol = -x, sağ = +x, ön = +z.
// Orta koridor boştur. Dört ajan istasyonu yan duvarların önünde simetriktir; ajan duvara sırtını
// verir, masası odanın ortasına bakar (yaw: ajanın baktığı yön, hafif içe açılı).
// Sunum ekranı sol duvarda (z -4..3.6) olduğu için sol istasyonlar ekranın ön ve arkasında kalır.
const STATION_X = 9.1;
const STATION_Z = 5.8;
const STATION_TILT = 0.3;
function stationAt(x, z, yaw, rug, cloth) {
  const face = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  return {
    at: new THREE.Vector3(x, 0, z),
    yaw,
    rug,
    cloth,
    look: new THREE.Vector3(x, 1.05, z),
    camera: new THREE.Vector3(x + face.x * 3.4, 2.6, z + face.z * 3.4),
  };
}
const STATIONS = {
  // İstasyon 1 — Sol Ön: Yazılım Mimarı
  rnd: stationAt(-STATION_X, STATION_Z, Math.PI / 2 + STATION_TILT, 0x3a3158, 0xc4b5fd),
  // İstasyon 2 — Sol Arka: Sistem Yönetici
  supervisor: stationAt(-STATION_X, -STATION_Z, Math.PI / 2 - STATION_TILT, 0x2f3566, 0xa5b4fc),
  // İstasyon 3 — Sağ Ön: Muhasebeci
  finance: stationAt(STATION_X, STATION_Z, -Math.PI / 2 - STATION_TILT, 0x3e4a30, 0x86efac),
  // İstasyon 4 — Sağ Arka: Satış & CRM
  market: stationAt(STATION_X, -STATION_Z, -Math.PI / 2 + STATION_TILT, 0x1c4d56, 0x7dd3fc),
};
// Toplantı köşesi: arka duvardaki ComWit panosunun önünde U-şekilli koltuk grubu.
// Açık ucu panoya bakar; koltuk sırtları alçak olduğu için panoyu kapatmaz.
const MEETING = { x: 0.2, z: -6.3 };
// Ayaklı lambaderler yalnız dört köşede; yanlarında saksı bitkisi.
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

let booting = null;
let renderer;
let labels;
let scene;
let camera;
let controls;
let orb;
let screenTexture;
let screenCanvas;
let screenMesh;
let css3d;
let youtubeObject;
let youtubeFrame;
let wallPlayer = null;
let pipPlayer = null;
let wallMount = null;
let isRemoteSync = false;
let roomScreen = null;
let ytApiPromise = null;
let playerToken = 0;
let controlTimer = 0;
let shareStream = null;
let shareVideo = null;
let shareTexture = null;
let screenMode = "board";
const trackedLabels = [];
const labelPoint = new THREE.Vector3();
const remotes = new Map();
let pendingPeers = [];
// Ajanlar kapalı toplulukların ofisinde masalar boş kalır.
let agentsOn = window.officeAgentsEnabled !== false;
let founderLabel = null;
let applyingRemote = false;
let mediaOwner = false;
let queuedMedia = null;
let currentVideoId = "";
let currentVideoStart = 0;
let currentWebUrl = "";
let lastWallAt = 0;
let hlsPlayer = null;
let hlsApiPromise = null;
let wallBrowserOn = false;
let wallBrowserUrl = "";
let lastWallBrowserBounds = "";
let wallPopoutOn = false;
let wallPopoutUnsub = null;
let poseStamp = 0;
const REMOTE_COLORS = [0x2563eb, 0x0f766e, 0xb45309, 0x7c3aed, 0xbe123c];
const SHARE_GUIDE = "Ekran paylaşımı için localhost veya Tailscale HTTPS/Serve adresi gerekir; YouTube ve birçok web linki duvarda doğrudan açılır.";
const FRAME_BLOCKED = /(?:^|\.)(?:netflix|disneyplus|primevideo|amazon|hulu|max|spotify|twitch|instagram|facebook|x|twitter|tiktok)\./i;
let lamps = {};
let people = {};
let glide = null;
let orbFlight = null;
let miniScreenDismissed = false;
const AUDIO_KEY = "bcd-room-audio";
const mediaBarState = { key: "" };
const audio = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(AUDIO_KEY) || "{}"); } catch (error) { saved = {}; }
  const volume = Number(saved.volume);
  return { volume: Number.isFinite(volume) ? Math.max(0, Math.min(100, volume)) : 80, muted: saved.muted === true, blocked: false };
})();

const screenFrustum = new THREE.Frustum();
const screenProj = new THREE.Matrix4();
const screenNormal = new THREE.Vector3();
const screenPoint = new THREE.Vector3();
const screenToCamera = new THREE.Vector3();
const screenQuat = new THREE.Quaternion();
let floor;
let founder;
let pendingLook = window.officeAppearance || null;
let ripple;
let travel = null;
let pose = "stand";
let followFounder = false;
let lastFrame = 0;
const obstacles = [];
const seats = [];
const SEAT_POSITIONS = [];
let ownSeatId = "";
const held = { f: false, b: false, l: false, r: false };
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const ROOM_WIDTH = 22;
const ROOM_DEPTH = 18;
const WALL_HEIGHT = 5.2;
const SCREEN_WIDTH = 7.6;
const SCREEN_HEIGHT = 4.25;
const SCREEN_FRAME_W = 7.95;
const SCREEN_FRAME_H = 4.55;
const SCREEN_Y = 2.85;
const SCREEN_X = -10.86;
const SCREEN_Z = -0.2;
const ROOM = { minX: -11, maxX: 11, minZ: -9, maxZ: 9 };
const SPAWN_POINTS = [
  [-3.2, 3.4], [0.2, 3.8], [3.6, 3.4], [-4.8, 0.6],
  [-1.6, 0.8], [2.0, 0.8], [5.2, 0.6], [-3.4, -2.4],
  [0.2, -2.8], [3.8, -2.4], [-5.2, 5.6], [5.6, 5.6],
];
let placedOnce = false;
let nameLabelHost = null;
let nameLabelWrap = null;

function canvasTexture(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function woodTexture() {
  return canvasTexture(512, 512, (ctx, width, height) => {
    ctx.fillStyle = "#7a4e2c";
    ctx.fillRect(0, 0, width, height);
    for (let row = 0; row < 8; row += 1) {
      const y = row * 64;
      ctx.fillStyle = row % 2 ? "#8d5b34" : "#623c22";
      ctx.fillRect(0, y, width, 60);
      ctx.strokeStyle = "rgba(28, 14, 6, 0.55)";
      ctx.strokeRect(0.5, y + 0.5, width - 1, 59);
      for (let line = 0; line < 5; line += 1) {
        ctx.strokeStyle = `rgba(40, 18, 8, ${0.15 + (line % 3) * 0.08})`;
        ctx.beginPath();
        ctx.moveTo(0, y + 10 + line * 10);
        ctx.bezierCurveTo(120, y + 6 + line * 11, 280, y + 18 + line * 8, 512, y + 8 + line * 10);
        ctx.stroke();
      }
    }
  });
}

function signTexture() {
  return canvasTexture(1024, 160, (ctx, width, height) => {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#1a120c";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#e8c99a";
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, width - 16, height - 16);
    ctx.fillStyle = "#f3ddb0";
    ctx.font = "700 64px Inter, Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("ComWit", width / 2, height / 2 + 2);
  });
}

function makeScreenCanvas() {
  screenCanvas = document.createElement("canvas");
  screenCanvas.width = 1920;
  screenCanvas.height = 1080;
  paintScreen();
  screenTexture = new THREE.CanvasTexture(screenCanvas);
  screenTexture.colorSpace = THREE.SRGBColorSpace;
  return screenTexture;
}

function paintScreen() {
  if (!screenCanvas) return;
  const ctx = screenCanvas.getContext("2d");
  const snapshot = window.officeSnapshot ? window.officeSnapshot() : { active: "Beklemede", count: 0 };
  const clock = new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0c1428";
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.strokeStyle = "#e8c99a";
  ctx.lineWidth = 18;
  ctx.strokeRect(28, 28, 1864, 1024);
  ctx.fillStyle = "#8ea0c8";
  ctx.font = "500 52px Inter, Segoe UI, sans-serif";
  ctx.fillText("ComWit", 96, 140);
  ctx.fillStyle = "#f6efe6";
  ctx.font = "700 168px JetBrains Mono, monospace";
  ctx.fillText(clock, 96, 360);
  ctx.fillStyle = "#c4b5fd";
  ctx.font = "600 58px Inter, Segoe UI, sans-serif";
  ctx.fillText("Aktif görev", 96, 520);
  ctx.fillStyle = "#fafafa";
  ctx.font = "600 76px Inter, Segoe UI, sans-serif";
  ctx.fillText(snapshot.active || "Beklemede", 96, 630);
  ctx.fillStyle = "#86efac";
  ctx.font = "600 58px Inter, Segoe UI, sans-serif";
  ctx.fillText("Çalışan ajan", 96, 800);
  ctx.fillStyle = "#fafafa";
  ctx.font = "700 96px JetBrains Mono, monospace";
  ctx.fillText(String(snapshot.count || 0), 96, 930);
  if (screenTexture) screenTexture.needsUpdate = true;
}

function standard(color, extra = {}) {
  return new THREE.MeshStandardMaterial(Object.assign({ color, roughness: 0.72, metalness: 0.05 }, extra));
}

function addMesh(parent, geometry, material, x, y, z, shadow = true) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// ---- Modern stilize avatar ----
// Kök grup ayak tabanındadır ve +z yönüne bakar. Gövde "figure" alt grubundadır: görünüm değişince yalnız
// figure yeniden kurulur, köke bağlı isim etiketi / konuşma işareti yerinde kalır.
// Eklemler pivot gruplarıdır (kalça → uyluk → diz → baldır/ayakkabı; gövde → omuz → dirsek → el;
// boyun → baş). Her pivotta uzuvla aynı çap ve malzemede küresel eklem vardır: bükülmede kopma görünmez.
// Döndürme kuralı: pivotun x ekseninde negatif açı uzvu ileri (+z) taşır.
const AVATAR = { hip: 0.92, hipJoint: 0.02, thigh: 0.42, shin: 0.4, ankle: 0.08, upper: 0.27, fore: 0.24, sitHip: 0.575 };
const AVATAR_LOOK = {
  skin: "#e8b896", hair: "#2b1d14", top: "#2563eb", pants: "#262a36", shoes: "#f1f1f1", accessory: "none", outfit: "hoodie",
  hat: "none", glasses: "none", hairStyle: "short", backpack: "none", cape: "none", faceMark: "none",
};
const AVATAR_TOPS = ["#2563eb", "#0f766e", "#b45309", "#7c3aed", "#be123c", "#334155"];
const AVATAR_MODEL_URL = "/static/models/character/adventurer.glb";

// Kişinin görünümü: kayıtlı karakter ya da kullanıcı adından türetilen (herkeste aynı) varsayılan.
function avatarLook(character, seed) {
  const base = Object.assign({}, AVATAR_LOOK);
  if (!character) {
    let hash = 0;
    String(seed || "").split("").forEach((char) => { hash = (hash * 31 + char.charCodeAt(0)) >>> 0; });
    base.top = AVATAR_TOPS[hash % AVATAR_TOPS.length];
    return base;
  }
  return Object.assign(base, character);
}
const lookKey = (look) => JSON.stringify(look || {});

function pivot(parent, x, y, z) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

// Pürüzsüz, sivrilen uzuv (LatheGeometry): üstte r1, altta r2 yarıçaplı yuvarlak uçlar ve aralarında
// kesintisiz geçiş. Üst uç pivotta (eklem merkezinde) durur; alt uzuv aynı çapla başladığı için omuz,
// dirsek, kalça ve dizde basamak ya da boşluk görünmez, bükülmede uzuvlar birbirinden kopmaz.
const limbCache = new Map();
function taperGeometry(r1, r2, length) {
  const key = [r1, r2, length].join("|");
  if (limbCache.has(key)) return limbCache.get(key);
  const points = [];
  const steps = 8;
  for (let i = 0; i <= steps; i += 1) {
    const a = (Math.PI / 2) * (i / steps);
    points.push(new THREE.Vector2(Math.sin(a) * r1, Math.cos(a) * r1));
  }
  for (let i = 0; i <= steps; i += 1) {
    const a = (Math.PI / 2) * (i / steps);
    points.push(new THREE.Vector2(Math.cos(a) * r2, -length - Math.sin(a) * r2));
  }
  // LatheGeometry profili aşağıdan yukarıya bekler; aksi halde yüzler ters döner (uzvun içi görünür).
  points.reverse();
  const geometry = new THREE.LatheGeometry(points, 22);
  geometry.computeVertexNormals();
  limbCache.set(key, geometry);
  return geometry;
}

function limb(parent, radius, length, material, bottomRadius = radius) {
  const mesh = new THREE.Mesh(taperGeometry(radius, bottomRadius, length), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function blob(parent, radius, material, x, y, z, sx = 1, sy = 1, sz = 1, segments = 24) {
  const mesh = addMesh(parent, new THREE.SphereGeometry(radius, segments, Math.max(12, segments - 6)), material, x, y, z);
  mesh.scale.set(sx, sy, sz);
  return mesh;
}

// Yumuşak profilden döndürülmüş gövde parçası (LatheGeometry): keskin kenar yok.
function lathe(parent, points, material, y, depthScale) {
  const profile = points.map(([r, h]) => new THREE.Vector2(r, h));
  const mesh = addMesh(parent, new THREE.LatheGeometry(profile, 36), material, 0, y, 0);
  mesh.scale.z = depthScale;
  return mesh;
}

// createRoundedBox tabanı yüksekliğin yarısından başlar; avatar parçaları için merkezli sürüm.
function centeredBox(w, h, d, radius, bevel) {
  return createRoundedBox(w, h, d, radius, bevel);
}

function shade(hex, amount) {
  const color = new THREE.Color(hex);
  const hsl = {};
  color.getHSL(hsl);
  color.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + amount)));
  return color;
}

function buildFigure(root, look, options = {}) {
  const old = root.userData.figure;
  if (old) {
    root.remove(old);
    const shared = new Set(limbCache.values());
    old.traverse((node) => {
      if (node.geometry && !shared.has(node.geometry) && !node.userData.sharedGeometry) node.geometry.dispose();
      if (node.material) [].concat(node.material).forEach((material) => material.dispose && material.dispose());
    });
  }
  const figure = new THREE.Group();
  figure.name = "avatar-figure";
  root.add(figure);
  root.userData.figure = figure;
  root.userData.look = look;
  root.userData.lookKey = lookKey(look);
  if (avatarModel.ready) {
    buildGlbFigure(root, figure, look);
    return;
  }
  const outfit = look.outfit;
  // Mat-saten PBR (roughness 0.55-0.75): kumaş daha mat, cilt ve ayakkabı biraz daha parlak.
  const mats = {
    skin: standard(look.skin, { roughness: 0.6, metalness: 0 }),
    hair: standard(look.hair, { roughness: 0.68, metalness: 0.02 }),
    top: standard(look.top, { roughness: 0.72, metalness: 0.02 }),
    trim: standard(shade(look.top, -0.12), { roughness: 0.74, metalness: 0.02 }),
    inner: standard(0xece8df, { roughness: 0.7 }),
    pants: standard(look.pants, { roughness: 0.75, metalness: 0.02 }),
    shoes: standard(look.shoes, { roughness: 0.58, metalness: 0.04 }),
    sole: standard(0xf6f5f2, { roughness: 0.62 }),
    dark: standard(0x1b1d22, { roughness: 0.55, metalness: 0.1 }),
    lip: standard(shade(look.skin, -0.18), { roughness: 0.6 }),
    accent: options.founder
      ? standard(0xe8c99a, { roughness: 0.4, metalness: 0.6, emissive: 0xe8c99a, emissiveIntensity: 0.18 })
      : standard(0xd9dee7, { roughness: 0.6 }),
  };
  const hips = pivot(figure, 0, AVATAR.hip, 0);
  // Pelvis: döndürülmüş profil, uyluklara yumuşak geçiş.
  lathe(hips, [[0.0, -0.11], [0.11, -0.1], [0.152, -0.055], [0.16, 0.0], [0.156, 0.05], [0.15, 0.085], [0.0, 0.09]], mats.pants, 0, 0.72);

  const thighs = [];
  const knees = [];
  const feet = [];
  [-1, 1].forEach((side) => {
    const thigh = pivot(hips, side * 0.09, -AVATAR.hipJoint, 0);
    limb(thigh, 0.078, AVATAR.thigh, mats.pants, 0.062);
    const knee = pivot(thigh, 0, -AVATAR.thigh, 0);
    // Alt uzvun üst ucu üsttekinin ucunun biraz içinde kalır: eklemde çizgi / top görünmez.
    limb(knee, 0.059, AVATAR.shin, mats.pants, 0.05);
    // Spor ayakkabı: yuvarlak gövde + beyaz taban; taban altı ayakta tam zemindedir.
    const foot = pivot(knee, 0, -AVATAR.shin, 0);
    const upper = blob(foot, 0.062, mats.shoes, 0, -0.03, 0.045, 0.95, 0.72, 1.75, 20);
    upper.castShadow = true;
    const sole = addMesh(foot, centeredBox(0.12, 0.028, 0.25, 0.012, 2), mats.sole, 0, -AVATAR.ankle + 0.014, 0.045);
    sole.castShadow = true;
    thighs.push(thigh);
    knees.push(knee);
    feet.push(foot);
  });

  const spine = pivot(hips, 0, 0.04, 0);
  // Üst kıyafet gövdesi: belden omuza yumuşak profil.
  const chest = lathe(spine, [
    [0.0, 0.0], [0.15, 0.0], [0.155, 0.07], [0.168, 0.2], [0.188, 0.34], [0.196, 0.42], [0.17, 0.485], [0.1, 0.525], [0.0, 0.535],
  ], mats.top, 0, 0.7);
  if (outfit === "hoodie") {
    const hood = addMesh(spine, new THREE.TorusGeometry(0.098, 0.048, 14, 30), mats.trim, 0, 0.5, -0.045);
    hood.rotation.x = Math.PI / 2.4;
    hood.scale.set(1, 1.15, 0.9);
    addMesh(spine, centeredBox(0.2, 0.1, 0.03, 0.02, 2), mats.trim, 0, 0.13, 0.112);
    [-1, 1].forEach((side) => addMesh(spine, new THREE.CapsuleGeometry(0.006, 0.08, 4, 8), mats.inner, side * 0.035, 0.41, 0.135, false));
  } else if (outfit === "jacket") {
    // Ceket: önde açık yaka ve iç tişört, iki yaka kanadı.
    const shirt = addMesh(spine, centeredBox(0.11, 0.36, 0.03, 0.02, 2), mats.inner, 0, 0.3, 0.12);
    shirt.rotation.x = -0.08;
    [-1, 1].forEach((side) => {
      const lapel = addMesh(spine, centeredBox(0.05, 0.2, 0.018, 0.01, 2), mats.trim, side * 0.07, 0.4, 0.13);
      lapel.rotation.set(-0.12, 0, side * 0.32);
    });
  } else if (outfit === "suit") {
    const shirt = addMesh(spine, centeredBox(0.1, 0.34, 0.028, 0.02, 2), mats.inner, 0, 0.3, 0.118);
    shirt.rotation.x = -0.06;
    [-1, 1].forEach((side) => {
      const lapel = addMesh(spine, centeredBox(0.055, 0.24, 0.016, 0.01, 2), mats.trim, side * 0.065, 0.38, 0.132);
      lapel.rotation.set(-0.1, 0, side * 0.38);
    });
    addMesh(spine, centeredBox(0.03, 0.18, 0.012, 0.004, 1), mats.accent, 0, 0.28, 0.14, false);
  } else if (outfit === "vest") {
    const shirt = addMesh(spine, centeredBox(0.16, 0.34, 0.04, 0.02, 2), mats.inner, 0, 0.28, 0.05);
    shirt.rotation.x = -0.04;
    [-1, 1].forEach((side) => {
      addMesh(spine, centeredBox(0.07, 0.28, 0.03, 0.015, 2), mats.trim, side * 0.07, 0.3, 0.1);
    });
  }
  if (look.cape && look.cape !== "none") {
    const capeMat = standard(shade(look.top, -0.18), { roughness: 0.85, metalness: 0.02, transparent: true, opacity: 0.92 });
    const capeLen = look.cape === "long" ? 0.55 : 0.34;
    const cape = addMesh(spine, centeredBox(0.28, capeLen, 0.02, 0.04, 2), capeMat, 0, 0.28 - capeLen * 0.35, -0.14);
    cape.rotation.x = 0.18;
  }
  if (look.backpack && look.backpack !== "none") {
    const packMat = standard(0x1b1d22, { roughness: 0.7, metalness: 0.08 });
    if (look.backpack === "pack") {
      addMesh(spine, centeredBox(0.16, 0.22, 0.1, 0.03, 2), packMat, 0, 0.28, -0.16);
      addMesh(spine, centeredBox(0.12, 0.08, 0.04, 0.02, 2), mats.trim, 0, 0.34, -0.2);
    } else {
      addMesh(spine, centeredBox(0.12, 0.16, 0.08, 0.03, 2), packMat, 0.12, 0.22, -0.08);
      addMesh(spine, new THREE.CapsuleGeometry(0.012, 0.28, 4, 8), packMat, 0.02, 0.34, 0.02, false).rotation.z = -0.7;
    }
  }
  const collar = addMesh(spine, new THREE.TorusGeometry(0.068, 0.016, 10, 28), mats.accent, 0, 0.53, 0, false);
  collar.rotation.x = Math.PI / 2;
  const neck = pivot(spine, 0, 0.53, 0);
  limb(neck, 0.05, 0.1, mats.skin, 0.052).position.y = 0.1;

  const head = pivot(spine, 0, 0.72, 0.005);
  blob(head, 0.14, mats.skin, 0, 0, 0, 1, 1.09, 1.0, 32);
  // Saç stilleri
  const hairStyle = look.hairStyle || "short";
  if (hairStyle === "long") {
    const cap = addMesh(head, new THREE.SphereGeometry(0.148, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.55), mats.hair, 0, 0.02, -0.006);
    cap.rotation.x = -0.28;
    blob(head, 0.13, mats.hair, 0, -0.04, -0.08, 1.15, 1.35, 0.9, 20);
    [-1, 1].forEach((side) => blob(head, 0.06, mats.hair, side * 0.11, -0.08, -0.02, 0.7, 1.5, 0.8, 14));
  } else if (hairStyle === "bun") {
    const cap = addMesh(head, new THREE.SphereGeometry(0.145, 28, 18, 0, Math.PI * 2, 0, Math.PI * 0.5), mats.hair, 0, 0.02, -0.004);
    cap.rotation.x = -0.22;
    blob(head, 0.055, mats.hair, 0, 0.18, -0.02, 1.1, 1, 1, 14);
  } else if (hairStyle === "fade") {
    const cap = addMesh(head, new THREE.SphereGeometry(0.142, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.42), mats.hair, 0, 0.04, -0.004);
    cap.rotation.x = -0.2;
    cap.scale.set(0.98, 0.9, 1);
  } else if (hairStyle === "spikes") {
    for (let i = 0; i < 7; i += 1) {
      const angle = -0.9 + (i / 6) * 1.8;
      const spike = addMesh(head, new THREE.ConeGeometry(0.03, 0.1, 8), mats.hair, Math.sin(angle) * 0.08, 0.14, Math.cos(angle) * 0.04 - 0.02, false);
      spike.rotation.z = -angle * 0.4;
      spike.rotation.x = -0.5;
    }
    blob(head, 0.12, mats.hair, 0, 0.02, -0.05, 1.05, 0.85, 0.9, 16);
  } else {
    const cap = addMesh(head, new THREE.SphereGeometry(0.148, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.52), mats.hair, 0, 0.02, -0.006);
    cap.rotation.x = -0.28;
    cap.scale.set(1.02, 1.08, 1.04);
    blob(head, 0.125, mats.hair, 0, -0.01, -0.06, 1.1, 1.0, 0.82, 20);
  }
  [-1, 1].forEach((side) => {
    blob(head, 0.028, mats.skin, side * 0.14, -0.008, 0, 0.5, 1, 0.8, 12);
    const eye = addMesh(head, new THREE.CapsuleGeometry(0.012, 0.012, 4, 8), mats.dark, side * 0.05, 0.012, 0.13, false);
    eye.scale.set(1, 1, 0.6);
    const brow = addMesh(head, centeredBox(0.048, 0.01, 0.012, 0.004, 1), mats.hair, side * 0.052, 0.058, 0.133, false);
    brow.rotation.z = side * -0.1;
  });
  blob(head, 0.017, mats.skin, 0, -0.016, 0.142, 1, 1.1, 1, 12);
  addMesh(head, centeredBox(0.042, 0.008, 0.008, 0.003, 1), mats.lip, 0, -0.058, 0.13, false);
  if (look.faceMark === "blush") {
    const blush = standard(0xf0a0a0, { roughness: 0.9, transparent: true, opacity: 0.45 });
    [-1, 1].forEach((side) => blob(head, 0.03, blush, side * 0.08, -0.03, 0.12, 1.2, 0.7, 0.5, 10));
  } else if (look.faceMark === "freckles") {
    const freckle = standard(0xb46b5e, { roughness: 0.9 });
    [[-0.06, -0.02], [-0.04, -0.04], [0.05, -0.02], [0.07, -0.045]].forEach(([x, y]) => {
      blob(head, 0.006, freckle, x, y, 0.138, 1, 1, 1, 6);
    });
  } else if (look.faceMark === "scar") {
    addMesh(head, centeredBox(0.004, 0.05, 0.004, 0.001, 1), standard(0xb46b5e, { roughness: 0.8 }), 0.07, 0.02, 0.135, false).rotation.z = -0.5;
  }
  if (look.accessory === "headphones" || look.accessory === "headphones-neon") {
    const neon = look.accessory === "headphones-neon";
    const band = neon
      ? standard(0x7c5cff, { roughness: 0.35, metalness: 0.35, emissive: 0x7c5cff, emissiveIntensity: 0.35 })
      : mats.dark;
    const accent = neon
      ? standard(0xa78bfa, { roughness: 0.3, metalness: 0.4, emissive: 0xa78bfa, emissiveIntensity: 0.4 })
      : mats.accent;
    addMesh(head, new THREE.TorusGeometry(0.158, 0.013, 10, 40, Math.PI), band, 0, 0.02, -0.005, false);
    [-1, 1].forEach((side) => {
      const cup = addMesh(head, new THREE.CylinderGeometry(0.048, 0.048, 0.036, 24), mats.dark, side * 0.158, 0.0, 0, false);
      cup.rotation.z = Math.PI / 2;
      const ring = addMesh(head, new THREE.TorusGeometry(0.04, 0.006, 8, 24), accent, side * 0.178, 0.0, 0, false);
      ring.rotation.y = Math.PI / 2;
    });
  }

  // Şapka / gözlük (Oda Karakteri).
  ["hat", "glasses"].forEach((kind) => {
    if (look[kind] && look[kind] !== "none") head.add(buildAccessory(kind, look[kind]));
  });

  const shoulders = [];
  const elbows = [];
  const sleeve = outfit === "tee" ? mats.skin : mats.top;
  [-1, 1].forEach((side) => {
    // Omuz pivotu gövdenin içine yakın: kol üstü gövdeye yumuşak oturur.
    const shoulder = pivot(spine, side * 0.19, 0.452, 0);
    limb(shoulder, 0.058, AVATAR.upper, mats.top, 0.049);
    const elbow = pivot(shoulder, 0, -AVATAR.upper, 0);
    limb(elbow, outfit === "tee" ? 0.044 : 0.0465, AVATAR.fore, sleeve, 0.041);
    // Uzun kollu kıyafette bilekte manşet; tişörtte kol dirsekte biter, ön kol çıplaktır.
    if (outfit !== "tee") addMesh(elbow, new THREE.CylinderGeometry(0.043, 0.045, 0.035, 18), mats.trim, 0, -AVATAR.fore + 0.03, 0, false);
    blob(elbow, 0.05, mats.skin, 0, -AVATAR.fore - 0.03, 0.006, 0.88, 1.12, 0.72, 16);
    shoulders.push(shoulder);
    elbows.push(elbow);
  });

  // Avatar kendi üstüne gölge almaz: üst üste binen eklem yüzeylerinde gölge lekesi (acne) oluşmaz.
  figure.traverse((node) => { if (node.isMesh) node.receiveShadow = false; });
  root.userData.avatar = { hips, spine, chest, head, neck, shoulders, elbows, thighs, knees, feet, chestScale: chest.scale.clone(), state: null };
  root.userData.arms = shoulders;
  root.userData.legs = thighs;
  root.userData.cloth = mats.top;
}

function makeAvatar(options = {}) {
  const root = new THREE.Group();
  root.userData.founderStyle = Boolean(options.founder);
  root.userData.seed = options.seed || "";
  buildFigure(root, options.look || avatarLook(null, options.seed), { founder: options.founder });
  return root;
}

// Görünüm değişince (ayarlardan ya da başka kullanıcının güncellemesinden) yalnız figure yeniden kurulur.
function restyleAvatar(root, look) {
  if (!root || root.userData.lookKey === lookKey(look)) return;
  const firstPerson = root.userData.firstPerson;
  buildFigure(root, look, { founder: root.userData.founderStyle });
  if (firstPerson) hideHead(root, true);
}

function hideHead(root, hidden) {
  const a = root && root.userData.avatar;
  if (!a) return;
  root.userData.firstPerson = hidden;
  if (a.glb) {
    if (a.head && a.head.scale) a.head.scale.setScalar(hidden ? 0.0001 : 1);
    if (a.headHolder) a.headHolder.visible = !hidden;
    return;
  }
  a.head.visible = !hidden;
  a.neck.visible = !hidden;
}

// ---- Rigged Draco GLB karakter (static/models/character/adventurer.glb) ----
// Model yüklenince bütün avatarlar ona geçer; yüklenemezse yukarıdaki prosedürel model kalır.
// Malzemeler: Skin, Hair, Eyebrows, Eye, Green/LightGreen (üst), Brown/Brown2 (pantolon), Black/Grey (ayakkabı).
const CHAR_HEIGHT = 1.75;
const FADE = 0.2;
const avatarModel = { ready: false, scene: null, clips: {}, scale: 1, clone: null, hipRest: 0.95, headY: CHAR_HEIGHT - 0.12 };
let avatarHeadOffset = 2.15; // isim etiketi: başın tepesi + 0.25 (model yüklenince güncellenir)

async function loadAvatarModel() {
  try {
    const [{ GLTFLoader }, { DRACOLoader }, { clone }] = await Promise.all([
      import("three/addons/loaders/GLTFLoader.js"),
      import("three/addons/loaders/DRACOLoader.js"),
      import("three/addons/utils/SkeletonUtils.js"),
    ]);
    const draco = new DRACOLoader();
    draco.setDecoderPath("/static/vendor/draco/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    const gltf = await loader.loadAsync(AVATAR_MODEL_URL);
    const doomed = [];
    gltf.scene.traverse((node) => { if (/^backpack/i.test(node.name)) doomed.push(node); });
    doomed.forEach((node) => node.parent && node.parent.remove(node)); // sırt çantası gizli
    gltf.scene.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const height = Math.max(0.5, box.max.y - box.min.y);
    avatarModel.scale = CHAR_HEIGHT / height;
    avatarModel.footY = -box.min.y * avatarModel.scale;
    gltf.scene.traverse((node) => {
      if (node.isBone && node.name === "Hips") avatarModel.hipRest = (node.getWorldPosition(new THREE.Vector3()).y) * avatarModel.scale + avatarModel.footY;
      if (node.isBone && node.name === "Head") avatarModel.headY = (node.getWorldPosition(new THREE.Vector3()).y) * avatarModel.scale + avatarModel.footY;
    });
    avatarModel.scene = gltf.scene;
    avatarModel.clips = {};
    (gltf.animations || []).forEach((clip) => { avatarModel.clips[clip.name.replace(/^.*\|/, "")] = clip; });
    avatarModel.clone = clone;
    avatarModel.ready = true;
    avatarHeadOffset = CHAR_HEIGHT + 0.25;
    allAvatarRoots().forEach((root) => {
      root.userData.lookKey = "";
      restyleAvatar(root, root.userData.look);
    });
    window.dispatchEvent(new CustomEvent("bcd:avatar-kit"));
  } catch (error) {
    avatarModel.ready = false;
  }
}

function glbPalette(look) {
  const hair = new THREE.Color(look.hair);
  return {
    Skin: new THREE.Color(look.skin),
    Hair: hair,
    Eyebrows: shade(look.hair, -0.04),
    Eye: new THREE.Color(look.eye || "#2c2018"),
    Green: new THREE.Color(look.top),
    LightGreen: shade(look.top, 0.08),
    Brown: new THREE.Color(look.pants),
    Brown2: shade(look.pants, -0.06),
    Black: new THREE.Color(look.shoes),
    Grey: shade(look.shoes, 0.08),
  };
}


// ---- GLB karakter süsleri: şapka, gözlük, kulaklık, saç stili, yüz işareti, kıyafet, sırt çantası, pelerin ----
// Modelde bu seçenekler yok; prosedürel parçalar GERÇEK model ölçüsüne ve iskelete göre kurulur:
//  1) Ölçü: model yüklenince bind pozunda Skin / Hair / Eye / Eyebrows köşelerinden kafa sınırları (üst, genişlik, ön, arka,
//     göz hizası) ve Head / Chest kemikleri okunur (headMetrics). Parçalar "referans kafa" ölçülerinde (metre) tasarlanır ve
//     bu ölçülere oranlanır; gövde parçalarının yüzeye oturduğu yer ışın atılarak (raycast) bulunur, yani taşma / boşluk olmaz.
//  2) İskelet: parçalar Head (kafa grubu) ve Chest (gövde grubu) kemiklerinin DÖNÜŞÜYLE birlikte hareket eder
//     (updateExtras: kemiğin bind pozuna göre dönüş farkı uygulanır). Yürürken, otururken, başı çevirirken, zıplarken
//     aksesuar kafanın / gövdenin içine gömülmez ve havada kalmaz.
// Referans kafa (metre; orijin göz hizasının 0,4 cm altı, kemiğin bind pozunda; +z yüz, +y yukarı): saç tepesi +0.166, yarı genişlik 0.1105,
// kaş +0.015, gözün ön yüzü +0.114, arka -0.128. Ölçüler Head kemiğine göre dilimlenerek alındı (animasyondan bağımsız).
const REF_HEAD = { top: 0.166, halfW: 0.1105, front: 0.114, back: -0.128, eye: 0.004 };
const EXTRA_V = new THREE.Vector3();
const EXTRA_Q = new THREE.Quaternion();
const EXTRA_Q2 = new THREE.Quaternion();
const EXTRA_RAY = new THREE.Raycaster();

// Kafa ölçüleri (figure uzayı, bind pozu). Model başına bir kez ölçülür ve önbelleğe alınır.
function headMetrics(a, figure) {
  if (avatarModel.metrics) return avatarModel.metrics;
  a.model.updateMatrixWorld(true);
  const headPos = a.bones.Head.getWorldPosition(new THREE.Vector3());
  figure.worldToLocal(headPos);
  const m = { hairTop: -9, halfW: 0, zBack: 9, zFront: -9, eyeY: 0, eyeFront: -9, eyeN: 0 };
  const v = new THREE.Vector3();
  a.model.traverse((node) => {
    if (!node.isMesh || !node.geometry || !node.material) return;
    const name = node.material.name;
    if (!/^(Skin|Hair|Eye|Eyebrows)$/.test(name)) return;
    if (node.skeleton) node.skeleton.update();
    const count = node.geometry.attributes.position.count;
    for (let i = 0; i < count; i += 1) {
      if (node.isSkinnedMesh) node.getVertexPosition(i, v); else v.fromBufferAttribute(node.geometry.attributes.position, i);
      node.localToWorld(v);
      figure.worldToLocal(v);
      if (v.y < headPos.y - 0.058) continue; // boyun ve omuzlar hariç, yalnız kafa
      if (name === "Hair") { m.hairTop = Math.max(m.hairTop, v.y); m.zBack = Math.min(m.zBack, v.z); m.zFront = Math.max(m.zFront, v.z); }
      if (name === "Skin" || name === "Hair") m.halfW = Math.max(m.halfW, Math.abs(v.x));
      if (name === "Skin") m.zFront = Math.max(m.zFront, v.z);
      if (name === "Eye") { m.eyeY += v.y; m.eyeN += 1; m.eyeFront = Math.max(m.eyeFront, v.z); }
    }
  });
  m.eyeY /= Math.max(1, m.eyeN);
  m.head = headPos.toArray();
  // Ölçüm başarısızsa (örn. farklı model) referans kafaya göre makul varsayılanlar.
  if (!(m.hairTop > headPos.y) || !(m.halfW > 0.05)) {
    avatarModel.metrics = { ok: false, origin: [0, headPos.y + 0.107, headPos.z - 0.012], scale: [1, 1, 1], head: m.head };
    return avatarModel.metrics;
  }
  const originY = m.eyeY - REF_HEAD.eye;
  const originZ = (m.zBack + m.zFront) / 2;
  avatarModel.metrics = {
    ok: true,
    origin: [0, originY, originZ],
    scale: [m.halfW / REF_HEAD.halfW, (m.hairTop - originY) / REF_HEAD.top, (m.zFront - m.zBack) / (0.131 - REF_HEAD.back)],
    head: m.head,
  };
  return avatarModel.metrics;
}

// Bind pozunda yüzey araması: (x, y) noktasından z ekseni boyunca bakıp ilk yüzeyin z'sini verir (figure uzayı).
function surfaceZ(a, figure, x, y, from, fallback) {
  if (!a.rayMeshes) {
    a.rayMeshes = [];
    a.model.traverse((node) => {
      if (node.isMesh && node.material && /^(Skin|Hair|Eye|Eyebrows|Green|LightGreen|Brown|Brown2)$/.test(node.material.name)) a.rayMeshes.push(node);
    });
  }
  a.model.updateMatrixWorld(true);
  a.rayMeshes.forEach((node) => node.skeleton && node.skeleton.update());
  const origin = new THREE.Vector3(x, y, from > 0 ? 1.2 : -1.2);
  const dir = new THREE.Vector3(0, 0, from > 0 ? -1 : 1);
  figure.localToWorld(origin);
  dir.transformDirection(figure.matrixWorld);
  EXTRA_RAY.set(origin, dir);
  const hit = EXTRA_RAY.intersectObjects(a.rayMeshes, false)[0];
  if (!hit) return fallback;
  return figure.worldToLocal(hit.point.clone()).z;
}

// Koyu renklerde "daha koyu" siyaha kaçar: açıklık düşükse tersine, daha açık ton verir (kontrast her zaman okunur).
function contrastShade(hex, amount) {
  const color = new THREE.Color(hex);
  const hsl = {};
  color.getHSL(hsl);
  const lighter = hsl.l - Math.abs(amount) < 0.16;
  color.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + (lighter ? Math.abs(amount) : -Math.abs(amount)))));
  return color;
}

function ellipsoid(parent, material, x, y, z, rx, ry, rz, segments = 20) {
  const mesh = new THREE.Mesh(geo1(segments), material);
  mesh.position.set(x, y, z);
  mesh.scale.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}
const geoCache = new Map();
function geo1(segments) {
  if (!geoCache.has(segments)) geoCache.set(segments, new THREE.SphereGeometry(1, segments, Math.max(8, Math.round(segments * 0.7))));
  return geoCache.get(segments);
}
const dome1 = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2); // üst yarım küre
function dome(parent, material, x, y, z, rx, ry, rz) {
  const mesh = new THREE.Mesh(dome1, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(rx, ry, rz);
  parent.add(mesh);
  return mesh;
}
// İki nokta arasında ince çubuk (gözlük sapı, kayış).
function rod(parent, material, p0, p1, thickness) {
  const a = new THREE.Vector3(...p0);
  const b = new THREE.Vector3(...p1);
  const length = a.distanceTo(b);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, length), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.lookAt(b);
  parent.add(mesh);
  return mesh;
}

// Kafa (saç) yarı genişliği profili (referans kafa, y = göz hizası orijinli): bant ve şapkalar bunun dışından geçer.
const HAIR_PROFILE = [[-0.055, 0.091], [-0.028, 0.106], [0, 0.104], [0.028, 0.106], [0.055, 0.1105], [0.083, 0.1105], [0.111, 0.1], [0.138, 0.085], [0.166, 0.058], [0.18, 0.02]];
function hairHalfWidth(y) {
  if (y <= HAIR_PROFILE[0][0]) return HAIR_PROFILE[0][1];
  for (let i = 1; i < HAIR_PROFILE.length; i += 1) {
    const [y1, x1] = HAIR_PROFILE[i];
    if (y <= y1) {
      const [y0, x0] = HAIR_PROFILE[i - 1];
      return x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
    }
  }
  return 0;
}
// Şapkanın (z = 0 kesitinde) yarı genişliği; bandın şapkanın içinden değil üstünden geçmesi için.
function hatHalfWidth(hat, y) {
  const dome = (cy, rx, ry) => (y > cy ? rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)) : 0);
  if (hat === "cap") return dome(0.062, 0.13, 0.13);
  if (hat === "beanie") return dome(0.04, 0.127, 0.152);
  return 0;
}
// Kulaklık bandı: iki ahizeyi birleştiren, saçın (varsa şapkanın) 1,2 cm dışından geçen yay.
function headphoneBand(material, hat) {
  const margin = 0.012;
  const top = (hat === "cap" ? 0.192 : hat === "beanie" ? 0.192 : 0.166) + margin; // taç açık halka: bant içinden (saç + 1,2 cm) geçer, halkaya değmez
  const half = [];
  const steps = 12;
  for (let i = 0; i < steps; i += 1) {
    const y = -0.018 + ((top - 0.012 + 0.018) * i) / steps;
    half.push([y, Math.max(hairHalfWidth(y), hatHalfWidth(hat, y)) + margin]);
  }
  const points = [];
  half.forEach(([y, x]) => points.push(new THREE.Vector3(-x, y, -0.004)));
  points.push(new THREE.Vector3(0, top, -0.004));
  half.slice().reverse().forEach(([y, x]) => points.push(new THREE.Vector3(x, y, -0.004)));
  return { mesh: new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 60, 0.0075, 8), material), cupX: half[0][1] + 0.002 };
}

function buildHat(model, hasPhones, mats) {
  const group = new THREE.Group();
  if (model === "cap") {
    const cloth = standard(0xda373c, { roughness: 0.62 });
    const brim = standard(0xb32a2f, { roughness: 0.6 });
    // Kubbe: ölçülen saç tepesi (+0.166) ve saç genişliğinin (±0.1105 / ±0.128) 1,5–2 cm dışında; tabanı kaşların 4 cm üstünde.
    dome(group, cloth, 0, 0.062, 0, 0.13, 0.13, 0.152);
    const peak = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.007, 24, 1, false, -Math.PI / 2, Math.PI), brim);
    peak.position.set(0, 0.056, 0.1);
    peak.rotation.x = 0.14;
    group.add(peak);
    ellipsoid(group, brim, 0, 0.192, 0, 0.011, 0.008, 0.011, 10);
  } else if (model === "beanie") {
    const cloth = standard(0x3b82f6, { roughness: 0.92 });
    const cuff = standard(0x2563eb, { roughness: 0.95 });
    dome(group, cloth, 0, 0.04, 0, 0.127, 0.152, 0.158);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.014, 10, 40), cuff);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.04, 0);
    ring.scale.set(0.125, 0.152, 1);
    group.add(ring);
    ellipsoid(group, standard(0xf8f6f2, { roughness: 0.95 }), 0, 0.2, 0, 0.03, 0.03, 0.03, 14);
  } else if (model === "crown") {
    const gold = standard(0xf2c94c, { roughness: 0.28, metalness: 0.8, emissive: 0xf2c94c, emissiveIntensity: 0.18, side: THREE.DoubleSide });
    const rx = hasPhones ? 0.125 : 0.115; // kulaklık bandı halkanın içinden geçer: halka biraz geniş
    const rz = hasPhones ? 0.148 : 0.138;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.045, 28, 1, true), gold);
    band.position.set(0, 0.128, 0);
    band.scale.set(rx, 1, rz);
    group.add(band);
    for (let i = 0; i < 6; i += 1) {
      const angle = (i / 6) * Math.PI * 2 + 0.26;
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.055, 8), gold);
      spike.position.set(Math.sin(angle) * rx, 0.178, Math.cos(angle) * rz);
      group.add(spike);
    }
  } else if (model === "halo") {
    const gold = standard(0xf2c94c, { roughness: 0.2, metalness: 0.7, emissive: 0xf2c94c, emissiveIntensity: 0.55 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.008, 10, 40), gold);
    ring.rotation.x = Math.PI / 2 - 0.08;
    ring.position.set(0, 0.24, -0.01);
    group.add(ring);
  } else if (model === "horns") {
    const horn = standard(0x8b1e2d, { roughness: 0.5, metalness: 0.15 });
    [-1, 1].forEach((side) => {
      const length = 0.105;
      const mesh = new THREE.Mesh(new THREE.ConeGeometry(0.023, length, 12), horn);
      // Taban saça hafif gömülü (x 0.078 @ y 0.108 saç içinde), uç yukarı-dışarı-geri: merkez = taban + yön * (uzunluk / 2).
      const dir = new THREE.Vector3(side * 0.42, 1, -0.25).normalize();
      const base = new THREE.Vector3(side * 0.078, 0.108, 0.03);
      mesh.position.copy(base).addScaledVector(dir, length / 2 - 0.01);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      group.add(mesh);
    });
  }
  return group;
}

function buildGlasses(model, zFace) {
  const group = new THREE.Group();
  const frame = standard(0x111111, { roughness: 0.3, metalness: 0.4 });
  const z = zFace + 0.012; // gözün/yüzün ön yüzünden 1,2 cm önde
  const lensX = 0.036;
  const temples = (zOut) => [-1, 1].forEach((side) => {
    // Sap: lens kenarından kulağa doğru yüzün yanından geçer (havada kalmaz, kafaya girmez).
    rod(group, frame, [side * (lensX + 0.03), 0.01, zOut], [side * 0.104, 0.008, -0.012], 0.0045);
  });
  if (model === "round") {
    const glass = standard(0xbfe3ff, { roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.14 });
    [-1, 1].forEach((side) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0036, 8, 24), frame);
      ring.position.set(side * lensX, 0.005, z);
      group.add(ring);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0265, 20), glass);
      lens.position.set(side * lensX, 0.005, z);
      group.add(lens);
    });
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.004, 0.004), frame);
    bridge.position.set(0, 0.011, z);
    group.add(bridge);
    temples(z - 0.002);
  } else if (model === "shades") {
    const lens = standard(0x0b0b10, { roughness: 0.08, metalness: 0.6 });
    [-1, 1].forEach((side) => {
      const piece = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.034, 0.006), lens);
      piece.position.set(side * lensX, 0.005, z + 0.001);
      group.add(piece);
    });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.007, 0.007), frame);
    bar.position.set(0, 0.024, z + 0.001);
    group.add(bar);
    temples(z);
  } else if (model === "visor") {
    const lens = standard(0x38bdf8, { roughness: 0.1, metalness: 0.3, emissive: 0x38bdf8, emissiveIntensity: 0.4, transparent: true, opacity: 0.82 });
    lens.side = THREE.DoubleSide;
    // Kafayı saran dilimli şerit (düz bant değil): yüzün ön eğrisini ve şakakları izler.
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.036, 32, 1, true, -1.45, 2.9), lens);
    visor.position.set(0, 0.008, 0);
    visor.scale.set(0.108, 1, zFace + 0.012);
    group.add(visor);
  }
  return group;
}

function buildHairExtras(style, hairMat) {
  const group = new THREE.Group();
  if (style === "long") {
    // Tek parça şerit: tepeden enseye, omuz hizasına kadar saçın arka yüzünü izler (ayrı toplar yok).
    const spine = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.1, -0.1), new THREE.Vector3(0, 0.0, -0.118), new THREE.Vector3(0, -0.1, -0.1),
      new THREE.Vector3(0, -0.18, -0.098), new THREE.Vector3(0, -0.25, -0.106),
    ]);
    const back = new THREE.Mesh(new THREE.TubeGeometry(spine, 24, 0.05, 12), hairMat);
    back.scale.set(1.95, 1, 0.55);
    group.add(back);
    [-1, 1].forEach((side) => {
      const lock = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 0.098, 0.03, -0.02), new THREE.Vector3(side * 0.1, -0.05, -0.03), new THREE.Vector3(side * 0.088, -0.13, -0.05),
      ]);
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(lock, 12, 0.017, 8), hairMat);
      mesh.scale.set(0.8, 1, 1.5);
      group.add(mesh);
    });
  } else if (style === "bun") {
    ellipsoid(group, hairMat, 0, 0.152, -0.076, 0.046, 0.044, 0.046, 16);
    ellipsoid(group, standard(0x2a2a30, { roughness: 0.7 }), 0, 0.126, -0.078, 0.036, 0.008, 0.036, 12);
  } else if (style === "spikes") {
    for (let i = 0; i < 7; i += 1) {
      const t = -1 + (i / 6) * 2; // -1..1 sağdan sola
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.085, 8), hairMat);
      const dir = new THREE.Vector3(t * 0.5, 1, -0.15 - Math.abs(t) * 0.1).normalize();
      const base = new THREE.Vector3(t * 0.075, 0.12 - Math.abs(t) * 0.025, 0.012 - Math.abs(t) * 0.01);
      spike.position.copy(base).addScaledVector(dir, 0.04);
      spike.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      group.add(spike);
    }
  }
  return group;
}

function buildHeadphones(neon, mats, hat) {
  const group = new THREE.Group();
  const band = neon ? standard(0x7c5cff, { roughness: 0.35, metalness: 0.35, emissive: 0x7c5cff, emissiveIntensity: 0.35 }) : mats.dark;
  const ring = neon ? standard(0xa78bfa, { roughness: 0.3, metalness: 0.4, emissive: 0xa78bfa, emissiveIntensity: 0.4 }) : mats.accent;
  const arch = headphoneBand(band, hat);
  group.add(arch.mesh);
  [-1, 1].forEach((side) => {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.026, 24), mats.dark);
    cup.rotation.z = Math.PI / 2;
    cup.position.set(side * (arch.cupX + 0.004), -0.018, -0.004);
    group.add(cup);
    const cushion = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.009, 8, 24), ring);
    cushion.rotation.y = Math.PI / 2;
    cushion.position.set(side * (arch.cupX - 0.01), -0.018, -0.004);
    group.add(cushion);
  });
  return group;
}

function buildFaceMarks(kind, a, figure, origin) {
  const group = new THREE.Group();
  const eyeY = origin[1] + REF_HEAD.eye;
  const faceZ = (x, y, fallback) => surfaceZ(a, figure, origin[0] + x, origin[1] + y, 1, origin[2] + fallback) - origin[2];
  if (kind === "blush") {
    const blush = standard(0xf0a0a0, { roughness: 0.9, transparent: true, opacity: 0.45 });
    [-1, 1].forEach((side) => {
      const x = side * 0.058;
      const mark = ellipsoid(group, blush, x, -0.01, faceZ(x, -0.01, 0.095) - 0.002, 0.021, 0.012, 0.004, 12);
      mark.rotation.y = side * -0.5;
    });
  } else if (kind === "freckles") {
    const dot = standard(0xb46b5e, { roughness: 0.9 });
    [[-0.062, -0.006], [-0.049, -0.016], [-0.036, -0.008], [0.036, -0.008], [0.049, -0.016], [0.062, -0.006]].forEach(([x, y]) => {
      ellipsoid(group, dot, x, y, faceZ(x, y, 0.11), 0.0045, 0.0045, 0.002, 8);
    });
  } else if (kind === "scar") {
    const x = 0.058;
    const scar = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.05, 0.002), standard(0xb46b5e, { roughness: 0.8 }));
    scar.position.set(x, 0.022, faceZ(x, 0.022, 0.1));
    scar.rotation.z = -0.45;
    group.add(scar);
  }
  void eyeY;
  return group;
}

function buildGlbExtras(a, figure, look, palette) {
  const mats = {
    skin: standard(palette.Skin, { roughness: 0.6 }),
    hair: standard(palette.Hair, { roughness: 0.68 }),
    top: standard(palette.Green, { roughness: 0.72 }),
    trim: standard(contrastShade(look.top, 0.14), { roughness: 0.74 }),
    lapel: standard(contrastShade(look.top, 0.24), { roughness: 0.7 }),
    inner: standard(0xece8df, { roughness: 0.7 }),
    dark: standard(0x1b1d22, { roughness: 0.55, metalness: 0.1 }),
    accent: standard(0xd9dee7, { roughness: 0.6 }),
  };
  const metrics = headMetrics(a, figure);
  const headHolder = new THREE.Group();
  headHolder.name = "extras-head";
  headHolder.scale.set(1, 1, 1); // ölçüler gerçek metre; kafa genişliği oranı metrics.scale[0] yalnız kayıt amaçlı
  const bodyHolder = new THREE.Group();
  bodyHolder.name = "extras-body";
  figure.add(headHolder, bodyHolder);
  const hat = look.hat && look.hat !== "none" ? look.hat : "none";
  const phones = /^headphones/.test(look.accessory || "");
  const phoneKind = { "headphones-neon": "neon", "headphones-gaming": "gaming", "headphones-cat": "cat" }[look.accessory] || "on";
  const accent = look.accent || null;
  const hairStyle = look.hairStyle || "short";
  const faceFront = REF_HEAD.front; // gözün ön yüzü (referans kafa)

  const parts = createParts({
    standard, shade,
    faceZ: (x, y, fb) => surfaceZ(a, figure, metrics.origin[0] + x, metrics.origin[1] + y, 1, metrics.origin[2] + fb) - metrics.origin[2],
  });
  const hairMats = hairMaterials({ standard, shade }, look.hair, look.skin);
  if (hairStyle !== "short") headHolder.add(parts.hair(hairStyle, hairMats, { covered: hat !== "none" && !["halo", "horns", "crown", "headband"].includes(hat) }));
  if (look.beard && look.beard !== "none") headHolder.add(parts.beard(look.beard, hairMats));
  if (look.faceMark && look.faceMark !== "none") headHolder.add(buildFaceMarks(look.faceMark, a, figure, metrics.origin));
  if (phones) headHolder.add(parts.headphones(phoneKind, { hat, hair: hairStyle, color: phoneKind === "neon" || phoneKind === "cat" || phoneKind === "gaming" ? accent : null }));
  if (hat !== "none") headHolder.add(parts.hat(hat, { phones, color: accent }));
  if (look.glasses && look.glasses !== "none") headHolder.add(parts.glasses(look.glasses, faceFront, accent));

  // ---- Gövde: Chest kemiğine göre; yüzeye ışınla oturtulur ----
  const chest = new THREE.Vector3();
  a.bones.Chest.getWorldPosition(chest);
  figure.worldToLocal(chest);
  a.bodyOrigin = chest.toArray();
  const front = (x, y, fb = 0.17) => surfaceZ(a, figure, x, y, 1, fb) - chest.z;
  const back = (x, y, fb = -0.04) => surfaceZ(a, figure, x, y, -1, fb) - chest.z;
  const at = (dy) => chest.y + dy;
  const outfit = look.outfit;
  // Göğüs yüzeyi yuvarlak (pektoral çıkıntı, yaka çentiği): düz levha yerine ince yatay şeritler, her biri kendi
  // yüksekliğindeki yüzeye ışınla oturtulur (gömülmez, havada kalmaz).
  const surfaceFront = (x, y, w) => Math.max(front(x - w / 2, at(y)), front(x, at(y)), front(x + w / 2, at(y)));
  const addStrips = (material, yTop, yBot, count, xAt, wAt, rotZ = 0, depth = 0.008, lift = 0.003) => {
    const h = (yTop - yBot) / count;
    for (let i = 0; i < count; i += 1) {
      const y = yTop - h * (i + 0.5);
      const x = xAt(y);
      const w = Math.max(0.008, wAt(y));
      const strip = new THREE.Mesh(new THREE.BoxGeometry(w, h * (rotZ ? 1.5 : 1.02), depth), material);
      strip.position.set(x, y, surfaceFront(x, y, w) + depth / 2 + lift);
      strip.rotation.z = rotZ;
      bodyHolder.add(strip);
    }
  };
  if (["polo", "sweater", "hoodie", "jacket", "bomber", "suit", "vest"].includes(outfit)) {
    parts.outfit(outfit, {
      a, figure, bodyHolder, top: look.top, trim: look.trim || contrastShade(look.top, 0.14),
      fz: (x, dy) => front(x, at(dy)), bz: (x, dy) => back(x, at(dy)),
    });
  } else if (false && outfit === "hoodie") {
    // Kapüşon enseye yığılmış (boyun önünü kapatmaz); karın cebi gövde yüzeyine oturur.
    ellipsoid(bodyHolder, mats.trim, 0, 0.12, back(0, at(0.12)) + 0.026, 0.078, 0.04, 0.03, 18);
    addStrips(mats.trim, -0.22, -0.31, 3, () => 0, () => 0.19, 0, 0.012);
  } else if (outfit === "jacket" || outfit === "suit") {
    // V yaka: beyaz gömlek üçgeni + iki yanında koyu yaka şeritleri.
    const vWidth = (y) => (0.104 * (y + 0.1)) / 0.205;
    addStrips(mats.inner, 0.105, -0.1, 14, () => 0, vWidth, 0, 0.006);
    const edge = Math.atan2(0.052, 0.205);
    [-1, 1].forEach((side) => addStrips(mats.lapel, 0.105, -0.1, 14, (y) => side * (vWidth(y) / 2 + 0.016), () => 0.034, side * edge, 0.009, 0.004));
    if (outfit === "suit") addStrips(mats.accent, 0.04, -0.12, 5, () => 0, () => 0.022, 0, 0.007, 0.008);
  } else if (outfit === "vest") {
    addStrips(mats.inner, 0.04, -0.24, 7, () => 0, () => 0.05, 0, 0.006);
    [-1, 1].forEach((side) => addStrips(mats.lapel, 0.04, -0.24, 7, () => side * 0.062, () => 0.075, 0, 0.01, 0.003));
  }
  if (look.cape && look.cape !== "none") {
    const capeMat = standard(shade(look.top, -0.18), { roughness: 0.85, transparent: true, opacity: 0.94 });
    capeMat.side = THREE.DoubleSide;
    const capeLen = look.cape === "long" ? 0.85 : 0.48;
    const zBack = back(0, at(0.06));
    const cape = new THREE.Mesh(new THREE.BoxGeometry(0.34, capeLen, 0.014), capeMat);
    // Üst kenar omuz / sırt yüzeyinde (boyun altı), alt kenar hafif dışa: kalçaya ve kollara gömülmez.
    cape.geometry.translate(0, -capeLen / 2, 0);
    cape.position.set(0, 0.1, zBack - 0.01);
    cape.rotation.x = 0.13;
    bodyHolder.add(cape);
  }
  if (look.backpack && look.backpack !== "none") {
    const zBack = back(0, at(-0.04));
    if (look.backpack === "pack") {
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.32, 0.11), mats.dark);
      body.position.set(0, -0.03, zBack - 0.055 + 0.004);
      bodyHolder.add(body);
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.03), mats.trim);
      pocket.position.set(0, -0.08, zBack - 0.11 - 0.011);
      bodyHolder.add(pocket);
      [-1, 1].forEach((side) => {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.3, 0.014), mats.dark);
        strap.position.set(side * 0.1, 0.0, zBack - 0.002);
        bodyHolder.add(strap);
        const over = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.012, 0.3), mats.dark);
        over.position.set(side * 0.1, 0.145, (front(side * 0.1, at(0.145)) + zBack) / 2 + 0.002);
        bodyHolder.add(over);
      });
    } else {
      // Çapraz çanta: sırtta omuzdan karşı kalçaya inen kayış + bel hizasında küçük çanta; önde de aynı kayışın devamı.
      const zFront = front(0, at(-0.06));
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.07), mats.dark);
      bag.position.set(0.09, -0.36, zBack - 0.035 + 0.004);
      bodyHolder.add(bag);
      rod(bodyHolder, mats.dark, [-0.09, 0.12, zBack - 0.004], [0.1, -0.3, zBack - 0.004], 0.026);
      rod(bodyHolder, mats.dark, [0.09, 0.12, zFront + 0.004], [-0.1, -0.3, zFront + 0.004], 0.026);
    }
  }
  a.headHolder = headHolder;
  a.bodyHolder = bodyHolder;
  a.extraMaterials = Object.values(mats);
  // Bind pozundaki kemik dönüşleri: sonraki karelerde "bind'e göre fark" uygulanır.
  const rest = (bone) => {
    const q = new THREE.Quaternion();
    bone.getWorldQuaternion(q);
    figure.getWorldQuaternion(EXTRA_Q);
    return EXTRA_Q.invert().multiply(q).clone();
  };
  a.headBone = a.bones.Head;
  a.chestBone = a.bones.Chest;
  a.headRest = { q: rest(a.headBone), bone: new THREE.Vector3(...metrics.head), origin: new THREE.Vector3(...metrics.origin) };
  a.bodyRest = { q: rest(a.chestBone), bone: chest.clone(), origin: chest.clone() };
  updateExtras(a);
}

// Parçalar kemiğin bind pozuna göre DÖNÜŞ FARKINI ve konumunu izler (kafa → Head, gövde → Chest).
function followBone(holder, bone, restInfo, figure) {
  bone.getWorldQuaternion(EXTRA_Q);
  figure.getWorldQuaternion(EXTRA_Q2);
  EXTRA_Q2.invert();
  EXTRA_Q.premultiply(EXTRA_Q2); // kemik dönüşü, figure uzayında
  EXTRA_Q.multiply(restInfo.q.clone().invert()); // bind'e göre fark
  holder.quaternion.copy(EXTRA_Q);
  bone.getWorldPosition(EXTRA_V);
  figure.worldToLocal(EXTRA_V);
  EXTRA_V.add(restInfo.origin.clone().sub(restInfo.bone).applyQuaternion(EXTRA_Q));
  holder.position.copy(EXTRA_V);
}

function updateExtras(a) {
  if (!a.headHolder || !a.headRest) return;
  const figure = a.headHolder.parent;
  followBone(a.headHolder, a.headBone, a.headRest, figure);
  followBone(a.bodyHolder, a.chestBone, a.bodyRest, figure);
}

function buildGlbFigure(root, figure, look) {
  const model = avatarModel.clone(avatarModel.scene);
  model.scale.setScalar(avatarModel.scale);
  model.position.y = avatarModel.footY;
  const palette = glbPalette(look);
  const owned = new Map(); // malzeme adı → bu karaktere ait kopya (iskelet gibi izole)
  const bones = {};
  model.traverse((node) => {
    if (node.isBone) bones[node.name] = node;
    if (!node.isMesh) return;
    node.castShadow = true;
    node.receiveShadow = true;
    node.frustumCulled = false;
    node.userData.sharedGeometry = true;
    const source = node.material;
    if (!source) return;
    if (!owned.has(source.name)) {
      const copy = source.clone();
      if (palette[source.name]) copy.color.copy(palette[source.name]);
      owned.set(source.name, copy);
    }
    node.material = owned.get(source.name);
  });
  figure.add(model);
  // Taban modelin saçı (sakallı) yalnız "short" (Klasik) stilde görünür; diğer stiller prosedürel saç + sakal kullanır.
  const baseHair = !look.hairStyle || look.hairStyle === "short";
  model.traverse((node) => { if (node.isMesh && node.material && node.material.name === "Hair") node.visible = baseHair; });
  // Ayak kemikleri (FootL/R) IK tarzı: bacak zincirinin çocuğu değil. Bacak döndürülünce ayak yerinde kalıp
  // ayakkabı mesh'ini uzatır; bu yüzden bind pozunda baldır→ayak ofseti saklanır ve oturunca ayak baldıra taşınır.
  model.updateMatrixWorld(true);
  const footOffsets = {};
  ["L", "R"].forEach((side) => {
    const calf = bones["LowerLeg" + side];
    const foot = bones["Foot" + side];
    if (calf && foot) footOffsets[side] = calf.worldToLocal(foot.getWorldPosition(new THREE.Vector3()));
  });
  const mixer = new THREE.AnimationMixer(model);
  const actions = {};
  Object.keys(avatarModel.clips).forEach((name) => { actions[name] = mixer.clipAction(avatarModel.clips[name]); });
  ["Interact", "Wave"].forEach((name) => {
    if (!actions[name]) return;
    actions[name].setLoop(THREE.LoopOnce, 1);
    actions[name].clampWhenFinished = true;
  });
  const a = {
    glb: true, model, mixer, actions, bones, footOffsets, current: null, once: null, sit: 0, lastTime: undefined,
    lastPos: null, speed: 0, back: false, head: bones.Head || model, neck: new THREE.Group(), state: null,
    materials: [...owned.values()],
  };
  a.headBone = bones.Head || model;
  a.waistBone = bones.Hips || model;
  figure.updateMatrixWorld(true);
  buildGlbExtras(a, figure, look, palette);
  a.waistOffset = 0;
  mixer.addEventListener("finished", (event) => {
    if (a.once && event.action === a.once) { a.once = null; a.current = null; }
  });
  root.userData.avatar = a;
  root.userData.arms = [];
  root.userData.legs = [];
}

function crossTo(a, action, speedScale = 1) {
  if (!action) return;
  action.timeScale = speedScale;
  if (a.current === action) return;
  action.reset().setEffectiveWeight(1).fadeIn(FADE).play();
  if (a.current) a.current.fadeOut(FADE);
  a.current = action;
}

// Tek seferlik animasyon (Interact / Wave): bitince Idle'a döner.
function playAvatarOnce(root, name, allowSeated = false) {
  const a = root && root.userData.avatar;
  if (!a || !a.glb || !a.actions[name] || (a.sit > 0.2 && !allowSeated)) return;
  const action = a.actions[name];
  action.reset().setEffectiveWeight(1).fadeIn(FADE).play();
  if (a.current && a.current !== action) a.current.fadeOut(FADE);
  a.current = action;
  a.once = action;
}

// Oturma: Hips alçalır, uyluk öne, baldır aşağı döner (oturma klibi yok; kemikler model uzayında döndürülür).
const SITTING_Q = new THREE.Quaternion();
const SITTING_P = new THREE.Quaternion();
const SITTING_W = new THREE.Quaternion();
function turnBone(bone, axisWorld, angle) {
  if (!bone || !bone.parent) return;
  bone.parent.getWorldQuaternion(SITTING_P);
  SITTING_Q.setFromAxisAngle(axisWorld, angle);
  // yerel = P⁻¹ · R · P · yerel
  SITTING_W.copy(SITTING_P).invert().multiply(SITTING_Q).multiply(SITTING_P);
  bone.quaternion.premultiply(SITTING_W);
  bone.updateMatrixWorld(true);
}

const SIT_AXIS = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const LOUNGE_FOREARM_IN = 0.35; // rad
const PAD_PALM_FORWARD = 0.07; // bilekten avuç içine (m)
const SIT_FOOT = new THREE.Vector3();
const SIT_ROOT_Q = new THREE.Quaternion();
const SIT_BONES = ["UpperLegL", "UpperLegR", "LowerLegL", "LowerLegR", "Abdomen", "UpperArmL", "UpperArmR", "LowerArmL", "LowerArmR"];
function applySit(root, a, amount, typing, lounge = 0) {
  if (amount < 0.001) {
    a.model.position.y = avatarModel.footY;
    a.sitSaved = null;
    return;
  }
  // Klip bu kemikleri sürmüyorsa dönüş her karede birikir: önce animasyon sonrası değerleri sakla.
  a.sitSaved = SIT_BONES.map((name) => (a.bones[name] ? a.bones[name].quaternion.clone() : null));
  a.footSaved = [a.bones.FootL, a.bones.FootR].map((bone) => (bone ? bone.position.clone() : null));
  // Armut koltukta (lounge) kalça 0.55 yerine LOUNGE_HIP yüksekliğine iner, bacaklar öne uzanır.
  const hipHeight = 0.55 + (LOUNGE_HIP - 0.55) * lounge;
  a.model.position.y = avatarModel.footY - (avatarModel.hipRest - hipHeight) * amount;
  root.updateWorldMatrix(true, false);
  a.model.updateMatrixWorld(true);
  root.getWorldQuaternion(SIT_ROOT_Q);
  SIT_AXIS.set(1, 0, 0).applyQuaternion(SIT_ROOT_Q);
  const b = a.bones;
  const thighTurn = -1.5 + 0.15 * lounge;
  const calfTurn = 1.5 - 1.35 * lounge;
  turnBone(b.UpperLegL, SIT_AXIS, thighTurn * amount);
  turnBone(b.UpperLegR, SIT_AXIS, thighTurn * amount);
  turnBone(b.LowerLegL, SIT_AXIS, calfTurn * amount);
  turnBone(b.LowerLegR, SIT_AXIS, calfTurn * amount);
  turnBone(b.Abdomen, SIT_AXIS, 0.06 * amount);
  // Yazı yazarken kollar öne uzanır (eller masada).
  // Ayaklar baldırın ucuna taşınır (animasyonlu konumdan oturma konumuna karışım).
  ["L", "R"].forEach((side) => {
    const calf = b["LowerLeg" + side];
    const foot = b["Foot" + side];
    const offset = a.footOffsets[side];
    if (!calf || !foot || !offset) return;
    calf.updateWorldMatrix(true, false);
    const goal = calf.localToWorld(offset.clone());
    const now = foot.getWorldPosition(new THREE.Vector3());
    goal.lerp(now, 1 - amount).sub(now); // now → goal farkı
    foot.getWorldPosition(SIT_FOOT).add(goal);
    foot.parent.worldToLocal(SIT_FOOT);
    foot.position.copy(SIT_FOOT);
    foot.updateMatrixWorld(true);
  });
  if (typing > 0.001) {
    turnBone(b.UpperArmL, SIT_AXIS, -0.75 * typing);
    turnBone(b.UpperArmR, SIT_AXIS, -0.75 * typing);
    turnBone(b.LowerArmL, SIT_AXIS, -0.85 * typing);
    turnBone(b.LowerArmR, SIT_AXIS, -0.85 * typing);
  }
  // Kontrolcüyü iki elle tutarken ön kollar (öne uzandıktan sonra) içe kapanır: eller ~25 cm aralıkta, kontrolcü iki avuca da değer.
  if (lounge > 0.001) {
    turnBone(b.LowerArmL, WORLD_UP, -LOUNGE_FOREARM_IN * lounge * amount);
    turnBone(b.LowerArmR, WORLD_UP, LOUNGE_FOREARM_IN * lounge * amount);
  }
}

function animateGlb(root, mode, time, options = {}) {
  const a = root.userData.avatar;
  const dt = a.lastTime === undefined ? 0 : Math.max(0, Math.min(0.1, time - a.lastTime));
  a.lastTime = time;
  // Hız ve yön: konumdan türetilir (yerel oyuncu, uzak oyuncu ve botlar için aynı kod).
  root.updateWorldMatrix(true, false);
  const here = root.getWorldPosition(SIT_AXIS.clone());
  if (a.lastPos && dt > 0) {
    const vx = here.x - a.lastPos.x;
    const vz = here.z - a.lastPos.z;
    const instant = Math.hypot(vx, vz) / dt;
    a.speed += (Math.min(instant, 6) - a.speed) * (1 - Math.exp(-dt * 12));
    if (instant > 0.25) {
      const fx = Math.sin(root.rotation.y);
      const fz = Math.cos(root.rotation.y);
      const len = Math.hypot(vx, vz) || 1;
      const forwardDot = (vx * fx + vz * fz) / len;
      // Karakterin sağı (yüz +z iken) = (-cos, sin); yana kayma ve geri yürüme ayrı animasyon alır.
      const sideDot = (vx * -fz + vz * fx) / len;
      a.side = Math.abs(sideDot) > 0.8 ? Math.sign(sideDot) : 0;
      a.back = !a.side && forwardDot < -0.35;
    }
  }
  a.lastPos = here;
  // Oturan ajan el sallarken (greet, from: type) ayağa kalkmaz.
  const sitting = mode === "sit" || mode === "type" || mode === "lounge" || (mode === "greet" && options.from === "type");
  a.sit += ((sitting ? 1 : 0) - a.sit) * (dt > 0 ? 1 - Math.exp(-dt * 7) : 1);
  a.typing = (a.typing || 0) + ((mode === "type" ? 1 : 0) - (a.typing || 0)) * (dt > 0 ? 1 - Math.exp(-dt * 7) : 1);
  a.lounge = (a.lounge || 0) + ((mode === "lounge" ? 1 : 0) - (a.lounge || 0)) * (dt > 0 ? 1 - Math.exp(-dt * 7) : 1);
  const A = a.actions;
  if (mode === "greet" && !a.greeted && A.Wave) {
    a.greeted = true;
    playAvatarOnce(root, "Wave", true);
  } else if (mode !== "greet") a.greeted = false;
  if (!a.once) {
    const moving = mode === "walk" || (a.speed > 0.35 && !sitting);
    if (sitting) crossTo(a, A.Idle_Neutral || A.Idle);
    else if (moving) {
      const speed = a.speed > 0.2 ? a.speed : 1.4;
      if (a.side) crossTo(a, (a.side > 0 ? A.Run_Right : A.Run_Left) || A.Walk, THREE.MathUtils.clamp(speed / 1.8, 0.6, 1.3));
      else if (a.back) crossTo(a, A.Run_Back || A.Walk, THREE.MathUtils.clamp(speed / 1.8, 0.6, 1.3));
      else if (speed > 2.6) crossTo(a, A.Run || A.Walk, THREE.MathUtils.clamp(speed / 3.6, 0.8, 1.4));
      else crossTo(a, A.Walk || A.Run, THREE.MathUtils.clamp(speed / 1.5, 0.6, 1.5));
    } else crossTo(a, A.Idle_Neutral || A.Idle);
  }
  if (a.sitSaved) {
    SIT_BONES.forEach((name, i) => { if (a.sitSaved[i]) a.bones[name].quaternion.copy(a.sitSaved[i]); });
    [a.bones.FootL, a.bones.FootR].forEach((bone, i) => { if (bone && a.footSaved[i]) bone.position.copy(a.footSaved[i]); });
  }
  a.mixer.update(dt);
  // Kontrolcüyü tutarken kollar öne uzanır (yazı yazma pozunun ~%90'ı).
  applySit(root, a, a.sit, Math.max(a.typing, a.lounge * 0.9), a.lounge);
  if (a.lounge > 0.5) placePad(root, a);
  updateExtras(a);
}

// ---- Animasyon: sinüzoidal hedef poz + sönümlü (damped) geçiş ----
// mode: "idle" | "walk" | "sit" | "type" | "greet". Ayakta ve yürürken kalça yüksekliği, en aşağıdaki ayak
// tam zemine değecek şekilde bacak açılarından hesaplanır: ayak ne gömülür ne havada kalır.

// ---- Oda karakteri (Ayarlar > Profil Süsleri & Oda Karakteri, /api/account/appearance) ----
// Tek kaynak: hesabın "appearance" kaydı (yüz/ten, saç, üst, alt, ayakkabı renkleri; şapka, gözlük,
// kıyafet tarzı, kulaklık). Hiç özelleştirilmemişse kullanıcı adından türetilen varsayılan görünüm.
const LOOK_DEFAULT = {
  face: "#f0c2a0", hair: "#1f1610", top: "#2563eb", bottom: "#262a36", shoes: "#17120e",
  hat: "none", glasses: "none", outfit: "hoodie", headphones: "none",
  hair_style: "short", backpack: "none", cape: "none", face_mark: "none",
  eyes: "#2c2018", accent: "", trim: "", beard: "none",
};

function lookIsDefault(look) {
  return Object.keys(LOOK_DEFAULT).every((key) => String(look[key] || LOOK_DEFAULT[key]).toLowerCase() === LOOK_DEFAULT[key]);
}

function lookFromAppearance(appearance, seed) {
  if (!appearance || typeof appearance !== "object" || lookIsDefault(appearance)) return avatarLook(null, seed);
  const pick = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback);
  const a = Object.assign({}, LOOK_DEFAULT, appearance);
  const outfits = ["hoodie", "jacket", "tee", "suit", "vest", "polo", "sweater", "bomber"];
  const phones = { neon: "headphones-neon", on: "headphones", gaming: "headphones-gaming", cat: "headphones-cat" }[a.headphones] || "none";
  return avatarLook({
    skin: pick(a.face, AVATAR_LOOK.skin), hair: pick(a.hair, AVATAR_LOOK.hair), top: pick(a.top, AVATAR_LOOK.top),
    pants: pick(a.bottom, AVATAR_LOOK.pants), shoes: pick(a.shoes, AVATAR_LOOK.shoes),
    outfit: outfits.includes(a.outfit) ? a.outfit : "hoodie",
    accessory: phones,
    hat: a.hat || "none", glasses: a.glasses || "none",
    hairStyle: a.hair_style || "short",
    backpack: a.backpack || "none",
    cape: a.cape || "none",
    faceMark: a.face_mark || "none",
    beard: a.beard || "none",
    eye: pick(a.eyes, "#2c2018"),
    accent: pick(a.accent, ""),
    trim: pick(a.trim, ""),
  }, seed);
}

function buildAccessory(kind, model) {
  const group = new THREE.Group();
  if (kind === "hat") {
    if (model === "cap") {
      const mat = standard(0xda373c, { roughness: 0.6 });
      blob(group, 0.156, mat, 0, 0.075, -0.004, 1.02, 0.62, 1.04, 22);
      addMesh(group, new THREE.BoxGeometry(0.2, 0.014, 0.12), mat, 0, 0.07, 0.15, false);
    } else if (model === "beanie") {
      const mat = standard(0x3b82f6, { roughness: 0.92 });
      blob(group, 0.158, mat, 0, 0.085, -0.01, 1.03, 0.74, 1.05, 22);
      blob(group, 0.035, standard(0xf8f6f2, { roughness: 0.95 }), 0, 0.205, -0.01, 1, 1, 1, 12);
    } else if (model === "crown") {
      const mat = standard(0xf2c94c, { roughness: 0.28, metalness: 0.8, emissive: 0xf2c94c, emissiveIntensity: 0.18 });
      addMesh(group, new THREE.CylinderGeometry(0.11, 0.115, 0.05, 20, 1, true), mat, 0, 0.15, -0.01, false);
      for (let i = 0; i < 5; i += 1) {
        const angle = (i / 5) * Math.PI * 2;
        const spike = addMesh(group, new THREE.ConeGeometry(0.022, 0.06, 8), mat, Math.sin(angle) * 0.105, 0.2, Math.cos(angle) * 0.105 - 0.01, false);
        spike.rotation.y = angle;
      }
    } else if (model === "halo") {
      const mat = standard(0xf2c94c, { roughness: 0.2, metalness: 0.7, emissive: 0xf2c94c, emissiveIntensity: 0.45 });
      const ring = addMesh(group, new THREE.TorusGeometry(0.12, 0.012, 10, 32), mat, 0, 0.28, -0.02, false);
      ring.rotation.x = Math.PI / 2.2;
    } else if (model === "horns") {
      const mat = standard(0x8b1e2d, { roughness: 0.55, metalness: 0.15 });
      [-1, 1].forEach((side) => {
        const horn = addMesh(group, new THREE.ConeGeometry(0.028, 0.12, 10), mat, side * 0.1, 0.22, -0.02, false);
        horn.rotation.z = side * -0.45;
        horn.rotation.x = -0.35;
      });
    }
  } else if (kind === "glasses") {
    const frame = standard(0x111111, { roughness: 0.3, metalness: 0.4 });
    if (model === "round") {
      [-1, 1].forEach((side) => {
        addMesh(group, new THREE.TorusGeometry(0.03, 0.006, 8, 20), frame, side * 0.052, 0.018, 0.146, false);
      });
      addMesh(group, new THREE.BoxGeometry(0.035, 0.006, 0.006), frame, 0, 0.022, 0.148, false);
    } else if (model === "shades") {
      const lens = standard(0x0b0b10, { roughness: 0.08, metalness: 0.6 });
      [-1, 1].forEach((side) => {
        addMesh(group, new THREE.BoxGeometry(0.065, 0.035, 0.008), lens, side * 0.052, 0.018, 0.148, false);
      });
      addMesh(group, new THREE.BoxGeometry(0.2, 0.008, 0.008), frame, 0, 0.034, 0.149, false);
    } else if (model === "visor") {
      const lens = standard(0x38bdf8, { roughness: 0.1, metalness: 0.3, emissive: 0x38bdf8, emissiveIntensity: 0.45, transparent: true, opacity: 0.85 });
      const visor = addMesh(group, new THREE.CylinderGeometry(0.152, 0.152, 0.045, 24, 1, true, -1.1, 2.2), lens, 0, 0.02, 0, false);
      visor.rotation.y = 0;
    }
  }
  return group;
}

// Görünüm değişince model bu görünümle yeniden kurulur (renk, kıyafet, aksesuar).
function applyAppearance(root, appearance) {
  if (!root) return;
  restyleAvatar(root, lookFromAppearance(appearance, root.userData.seed || ""));
}

function avatarPose(mode, t, options = {}) {
  const pose = {
    sit: false, lean: 0.02, twist: 0, headX: 0,
    th: [0.03, 0.03], kn: [0.05, 0.05], sh: [0.06, 0.06], el: [-0.14, -0.14], spread: [-0.08, 0.08],
  };
  if (mode === "walk") {
    const p = t * 8.2;
    const s = Math.sin(p);
    const c = Math.cos(p);
    pose.th = [-s * 0.5, s * 0.5];
    // Öne salınan bacakta diz kıvrılır (ayak yerden kalkar), destek bacağı hemen hemen düz kalır.
    pose.kn = [0.08 + Math.max(0, c) * 0.85, 0.08 + Math.max(0, -c) * 0.85];
    pose.sh = [s * 0.42, -s * 0.42];
    pose.el = [-0.32 - Math.max(0, -pose.sh[0]) * 0.45, -0.32 - Math.max(0, -pose.sh[1]) * 0.45];
    pose.lean = 0.08;
    pose.twist = s * 0.08;
    pose.headX = -0.04;
  } else if (mode === "lounge") {
    // Armut koltuk: kalça çukurda, bacaklar öne uzanık, kollar kontrolcüyü tutar gibi öne.
    pose.sit = true;
    pose.lounge = true;
    pose.th = [-1.35, -1.35];
    pose.kn = [0.15, 0.15];
    pose.spread = [-0.1, 0.1];
    pose.lean = 0.12;
    pose.sh = [-0.85, -0.85];
    pose.el = [-0.75, -0.75];
  } else if (mode === "sit" || mode === "type") {
    // Oturuş: uyluklar hafif aşağı eğik, baldırlar dik; ayak tabanı zemine, kalça sandalye minderine oturur.
    pose.sit = true;
    pose.th = [-1.4, -1.4];
    pose.kn = [1.4, 1.4];
    pose.spread = [-0.06, 0.06];
    pose.lean = -0.04;
    if (mode === "type") {
      const tap = options.running ? Math.sin(t * 11) * 0.12 : Math.sin(t * 2.2) * 0.03;
      pose.sh = [-0.95 + tap, -0.95 - tap];
      pose.el = [-0.6, -0.6];
      pose.lean = 0.08;
    } else {
      pose.sh = [-0.42, -0.42];
      pose.el = [-0.7, -0.7];
    }
  } else if (mode === "greet") {
    pose.sh = [0.04, -2.75];
    pose.spread = [-0.09, 0.32];
    pose.el = [-0.12, -0.45 + Math.sin(t * 9) * 0.35];
    pose.lean = 0.05;
  } else {
    const sway = Math.sin(t * 1.2) * 0.035;
    pose.sh = [0.05 + sway, 0.05 - sway];
    pose.headX = Math.sin(t * 0.7) * 0.03;
  }
  return pose;
}

const POSE_KEYS = ["lean", "twist", "headX"];
const POSE_PAIRS = ["th", "kn", "sh", "el", "spread"];

function mixPose(from, to, k) {
  const out = { sit: k < 0.5 ? from.sit : to.sit };
  POSE_KEYS.forEach((key) => { out[key] = from[key] + (to[key] - from[key]) * k; });
  POSE_PAIRS.forEach((key) => { out[key] = [from[key][0] + (to[key][0] - from[key][0]) * k, from[key][1] + (to[key][1] - from[key][1]) * k]; });
  out.hipY = from.hipY + ((to.hipY === undefined ? from.hipY : to.hipY) - from.hipY) * k;
  return out;
}

// Ayakta / yürürken: en aşağıdaki ayak zemine değsin (uyluk + baldırın düşey uzunluğu).
function groundedHip(pose) {
  let drop = 0;
  for (let i = 0; i < 2; i += 1) {
    drop = Math.max(drop, AVATAR.thigh * Math.cos(pose.th[i]) + AVATAR.shin * Math.cos(pose.th[i] + pose.kn[i]));
  }
  return AVATAR.ankle + AVATAR.hipJoint + drop;
}

function wrapAngle(value) {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

// options.from + options.blend (0..1): iki poz arasında açık geçiş (ajanların karşılaması). Aksi halde
// bütün açılar ve kalça yüksekliği sönümlü olarak hedefe ilerler (otur / kalk, yürü / dur yumuşak).
// Armut koltukta oturanın önünde tutulan kontrolcü: ilk ihtiyaçta avatar köküne eklenir, kalkınca gizlenir.
function syncPad(root, on) {
  let pad = root.userData.padProp;
  if (!pad) {
    if (!on) return;
    pad = createPadProp();
    root.userData.padProp = pad;
    root.add(pad);
  }
  if (pad.visible !== on) pad.visible = on;
}

// Kontrolcü iki bileğin tam ortasında, avuçların hizasında durur (animasyon neyse ona uyar).
const PAD_POINT = new THREE.Vector3();
function placePad(root, a) {
  const pad = root.userData.padProp;
  const left = a.bones.WristL;
  const right = a.bones.WristR;
  if (!pad || !pad.visible || !left || !right) return;
  a.model.updateMatrixWorld(true);
  left.getWorldPosition(PAD_POINT);
  right.getWorldPosition(SIT_FOOT);
  PAD_POINT.add(SIT_FOOT).multiplyScalar(0.5);
  root.worldToLocal(PAD_POINT);
  pad.position.set(PAD_POINT.x, PAD_POINT.y, PAD_POINT.z + PAD_PALM_FORWARD);
}

function animateAvatar(root, mode, time, options = {}) {
  const a = root && root.userData.avatar;
  if (!a) return;
  syncPad(root, mode === "lounge");
  if (a.glb) {
    animateGlb(root, mode, time, options);
    return;
  }
  const t = time + (options.phase || 0);
  const breath = Math.sin(t * 1.9);
  let target = avatarPose(mode, t, options);
  target.hipY = target.sit && !target.lounge ? AVATAR.sitHip : groundedHip(target);
  const explicit = options.from && options.blend !== undefined && options.blend < 1;
  if (explicit) {
    const k = Math.max(0, options.blend);
    const from = avatarPose(options.from, t, options);
    from.hipY = from.sit && !from.lounge ? AVATAR.sitHip : groundedHip(from);
    target = mixPose(from, target, k * k * (3 - 2 * k));
  }
  const st = a.state || (a.state = { cur: null, time: null, yaw: root.rotation.y, bank: 0 });
  const dt = st.time === null ? 0 : Math.max(0, Math.min(0.1, time - st.time));
  st.time = time;
  if (!st.cur || dt === 0 || explicit) {
    st.cur = mixPose(target, target, 1);
  } else {
    // Oturup kalkarken daha yavaş, yürüyüşte hızlı takip.
    const rate = st.cur.sit !== target.sit ? 5 : 14;
    st.cur = mixPose(st.cur, target, 1 - Math.exp(-dt * rate));
    st.cur.sit = target.sit;
  }
  const pose = st.cur;
  // Dönüşte gövde hafifçe içe eğilir (banking).
  const turn = dt > 0 ? wrapAngle(root.rotation.y - st.yaw) / dt : 0;
  st.yaw = root.rotation.y;
  const bankGoal = Math.max(-0.14, Math.min(0.14, -turn * 0.045));
  st.bank += (bankGoal - st.bank) * (dt > 0 ? 1 - Math.exp(-dt * 6) : 1);

  const resting = mode !== "walk";
  // Ayakta zemin teması korunur; oturuşta hafif nefes.
  const contact = pose.sit ? pose.hipY : groundedHip(pose);
  a.hips.position.y = (pose.sit ? pose.hipY : contact) + (resting ? breath * 0.003 : 0);
  a.spine.rotation.x = pose.lean;
  a.spine.rotation.y = pose.twist;
  a.spine.rotation.z = st.bank;
  a.chest.scale.set(a.chestScale.x * (1 + breath * 0.01), a.chestScale.y * (1 + breath * 0.014), a.chestScale.z * (1 + breath * 0.018));
  a.head.rotation.x = -pose.lean * 0.6 + pose.headX;
  a.head.rotation.z = -st.bank * 0.5;
  for (let i = 0; i < 2; i += 1) {
    a.thighs[i].rotation.x = pose.th[i];
    a.thighs[i].rotation.z = mode === "walk" ? 0 : pose.spread[i] * 0.4;
    a.knees[i].rotation.x = pose.kn[i];
    // Ayak tabanı zemine paralel kalır.
    a.feet[i].rotation.x = -(pose.th[i] + pose.kn[i]);
    a.shoulders[i].rotation.x = pose.sh[i];
    a.shoulders[i].rotation.z = pose.spread[i];
    a.elbows[i].rotation.x = pose.el[i];
  }
}

function makePerson(color) {
  const look = Object.assign({}, AVATAR_LOOK, { top: "#" + new THREE.Color(color).getHexString(), pants: "#2c3140" });
  return makeAvatar({ look });
}

function localSeed() {
  const who = window.officeIdentity || {};
  return who.username || who.name || "";
}

function makeFounder() {
  const group = makeAvatar({ look: lookFromAppearance(pendingLook || window.officeAppearance, localSeed()), founder: true, seed: localSeed() });
  group.userData.kind = "founder";
  return group;
}

// İsim etiketi: yeni karakter boyuna göre (saç / kulaklık üstü).
const AVATAR_LABEL_Y = 2.0; // GLB: CHAR_HEIGHT + 0.25

function peerLook(peer) {
  return lookFromAppearance(peer && peer.appearance, (peer && (peer.userId || peer.name)) || "");
}

function allAvatarRoots() {
  const roots = [];
  if (founder) roots.push(founder);
  remotes.forEach((entry) => roots.push(entry.group));
  Object.values(people || {}).forEach((person) => { if (person && person.userData && person.userData.avatar) roots.push(person); });
  (botEntries || []).forEach((entry) => { if (entry && entry.person) roots.push(entry.person); });
  return roots;
}

// Ayarlar > Profil Süsleri & Oda Karakteri önizlemesi (modules/avatar_preview.js) odadaki ile AYNI avatar bileşenini kullanır:
// model GLB, boya, aksesuar ve animasyon kodu tek yerde (burada) durur; önizleme yalnız kendi sahnesini kurar.
window.bcdAvatarKit = {
  get ready() { return avatarModel.ready; },
  // Seed: görünüm hiç özelleştirilmemişse kullanıcı adından türeyen varsayılan üst rengi (odadakiyle aynı).
  create(appearance, seed) {
    const who = seed === undefined ? localSeed() : seed;
    return makeAvatar({ look: lookFromAppearance(appearance, who), founder: true, seed: who });
  },
  restyle: (root, appearance) => applyAppearance(root, appearance),
  animate: (root, mode, time, options) => animateAvatar(root, mode, time, options),
  height: CHAR_HEIGHT,
};
loadAvatarModel();

function makeChair(parent, x, z, yaw) {
  const seat = standard(0x3a2418, { roughness: 0.62 });
  const wood = standard(0x1a120e, { roughness: 0.55 });
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  addMesh(group, createRoundedBox(0.52, 0.1, 0.52, 0.07, 2), seat, 0, 0.46, 0);
  addMesh(group, createRoundedBox(0.52, 0.42, 0.1, 0.05, 2), seat, 0, 0.72, -0.22);
  [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]].forEach(([lx, lz]) => {
    addMesh(group, new THREE.CylinderGeometry(0.028, 0.04, 0.42, 10), wood, lx, 0.21, lz);
  });
  parent.add(group);
  return group;
}

function ensureSitRing(seat) {
  if (seat.userData.sitRing) return seat.userData.sitRing;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.38, 0.52, 40),
    new THREE.MeshBasicMaterial({
      color: 0xffe08a,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  ring.visible = false;
  ring.renderOrder = 2;
  seat.add(ring);
  seat.userData.sitRing = ring;
  return ring;
}

function markSeat(group) {
  group.userData.kind = "seat";
  ensureSitRing(group);
  seats.push(group);
  return group;
}

function updateSitRings(time) {
  if (coffeeCorner) coffeeCorner.update(time, 0.016);
  if (!founder || !seats.length) return;
  const sitWorld = new THREE.Vector3();
  seats.forEach((seat) => {
    const ring = ensureSitRing(seat);
    if (pose === "sit" && ownSeatId && seat.userData.seatId === ownSeatId) {
      ring.visible = false;
      return;
    }
    seat.getWorldPosition(sitWorld);
    const dist = Math.hypot(founder.position.x - sitWorld.x, founder.position.z - sitWorld.z);
    const near = dist < 2.15;
    ring.visible = near;
    if (near) {
      ring.material.opacity = 0.4 + 0.4 * (0.5 + 0.5 * Math.sin((time || 0) * 3.2));
      ring.scale.setScalar(0.92 + 0.08 * Math.sin((time || 0) * 2.4));
    }
  });
}

let gameRoomGroup = null;
let arcadeMachines = [];
// Her atari makinesine özel oyun (Tab ile oyun kütüphanesine geçilebilir).
const ARCADE_GAMES = ["plumber", "pacmaze", "shooter"];
// Konsol TV'si (Oyun Odası, ön duvar): BCD Racing burada oynanır.
let consoleTv = null;
const CONSOLE_X = 2.2;
const CONSOLE_Z = 8.55;
// Armut koltuklar TV'ye ~3.2 m uzakta, ekranın ortasının iki yanında; yaw 0 = +z (TV yönü).
const BEANBAG_SPOTS = [
  { x: CONSOLE_X - 0.85, z: 5.55, yaw: 0 },
  { x: CONSOLE_X + 0.85, z: 5.55, yaw: 0 },
];
let roomThemeName = "main";
window.officeCurrentRoom = "main";
const ROOM_SPAWNS = {
  main: { x: 0.2, z: 3.8 },
  meeting: { x: 0.2, z: 5.4 },
  game: { x: 0, z: 1.2 },
  purple: { x: -2.4, z: 2.6 },
};
const ROOM_FOG = {
  main: 0x2a221c,
  meeting: 0x1c2430,
  game: 0x3b1848,
  purple: 0x2a1438,
};

function normalizeRoomId(name) {
  const raw = String(name || "").trim().toLowerCase();
  if (raw === "game" || /oyun/.test(raw)) return "game";
  if (raw === "meeting" || /toplant/.test(raw)) return "meeting";
  if (raw === "purple" || /mor/.test(raw)) return "purple";
  if (raw === "main" || raw === "default" || /ana|ofis|lounge/.test(raw)) return "main";
  return raw || "main";
}
let agentsBeforeGame = true;
let savedFloorMaterial = null;
let tableCam = null;
let tableCamActive = false;
let leaveTableBtn = null;
let ceilingLightRig = [];
let officeSun = null;
let officeHemi = null;
let officeAmbient = null;
let officeRim = null;
// Ekran sol duvarda: izleme önde (merkeze yakın, ekrana bakış), masalar sağ arka köşelerde.
// Oyun salonu düzeni: sol duvar (büyük ekran) önünde dinlenme alanı, arka duvarda oyuncu
// istasyonları, sağ tarafta iki kart / tavla masası, ön duvarda konsol rafı ve arcade makineleri.
const GAME_TABLES = [
  { id: "masa1", label: "Masa 1", x: 7.3, z: 3.9, seats: 4 },
  { id: "masa2", label: "Masa 2", x: 7.3, z: -3.9, seats: 4 },
];
const GAMING_SETUPS = [-6.0, -2.6, 0.8, 4.2];
const gameTableMeta = Object.create(null);
let interactiveGameMeshes = [];

function gameHallFloorTexture() {
  return canvasTexture(512, 512, (ctx, width, height) => {
    ctx.fillStyle = "#4a2c1a";
    ctx.fillRect(0, 0, width, height);
    for (let row = 0; row < 8; row += 1) {
      const y = row * 64;
      ctx.fillStyle = row % 2 ? "#5c3822" : "#3d2415";
      ctx.fillRect(0, y, width, 62);
      ctx.strokeStyle = "rgba(18, 8, 4, 0.5)";
      ctx.strokeRect(0.5, y + 0.5, width - 1, 61);
      for (let line = 0; line < 5; line += 1) {
        ctx.strokeStyle = `rgba(110, 65, 30, ${0.12 + line * 0.07})`;
        ctx.beginPath();
        ctx.moveTo(0, y + 10 + line * 11);
        ctx.bezierCurveTo(120, y + 6 + line * 9, 280, y + 16 + line * 8, 512, y + 9 + line * 10);
        ctx.stroke();
      }
      for (let knot = 0; knot < 3; knot += 1) {
        ctx.fillStyle = "rgba(30, 14, 8, 0.18)";
        ctx.beginPath();
        ctx.ellipse(80 + knot * 150 + (row % 2) * 40, y + 28, 14, 6, 0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  });
}

function fabricTexture(hex, grain = "#00000022") {
  return canvasTexture(128, 128, (ctx, width, height) => {
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, width, height);
    for (let i = 0; i < 180; i += 1) {
      ctx.fillStyle = grain;
      ctx.fillRect((i * 37) % width, (i * 53) % height, 2, 2);
    }
    ctx.strokeStyle = "rgba(255,255,255,0.05)";
    for (let y = 0; y < height; y += 4) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  });
}

function rugTexture(inner, border) {
  return canvasTexture(512, 512, (ctx, width, height) => {
    ctx.fillStyle = border;
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, width * 0.48, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = inner;
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, width * 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(212,175,55,0.45)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(width / 2, height / 2, width * 0.43, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 24; i += 1) {
      const a = (i / 24) * Math.PI * 2;
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(width / 2 + Math.cos(a) * 60, height / 2 + Math.sin(a) * 60);
      ctx.lineTo(width / 2 + Math.cos(a) * 190, height / 2 + Math.sin(a) * 190);
      ctx.stroke();
    }
  });
}

function abstractArtTexture(seed) {
  return canvasTexture(320, 400, (ctx, w, h) => {
    ctx.fillStyle = "#1a1014";
    ctx.fillRect(0, 0, w, h);
    const palette = [
      ["#7c3aed", "#f97316", "#22d3ee"],
      ["#be123c", "#fde68a", "#4c1d95"],
      ["#0f766e", "#fda4af", "#a78bfa"],
    ][seed % 3];
    ctx.fillStyle = palette[0];
    ctx.beginPath();
    ctx.ellipse(w * 0.4, h * 0.45, 90, 120, 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette[1];
    ctx.fillRect(70, 80, 180, 40);
    ctx.fillStyle = palette[2];
    ctx.beginPath();
    ctx.moveTo(60, 300);
    ctx.quadraticCurveTo(160, 180, 260, 320);
    ctx.lineTo(60, 320);
    ctx.fill();
    for (let i = 0; i < 18; i += 1) {
      ctx.fillStyle = "rgba(255,255,255,0.12)";
      ctx.fillRect(40 + i * 12, 50 + (i % 5) * 40, 6, 6);
    }
  });
}

function citySkylineTexture() {
  return canvasTexture(1024, 512, (ctx, width, height) => {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#1a1030");
    sky.addColorStop(0.55, "#3a1848");
    sky.addColorStop(1, "#0c0818");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "rgba(255,210,140,0.55)";
    ctx.beginPath();
    ctx.arc(820, 90, 28, 0, Math.PI * 2);
    ctx.fill();
    const buildings = [
      [40, 220, 70], [120, 280, 90], [220, 180, 60], [300, 320, 110], [420, 240, 80],
      [520, 300, 95], [630, 200, 70], [720, 340, 120], [860, 250, 85], [950, 180, 55],
    ];
    buildings.forEach(([x, h, w], index) => {
      ctx.fillStyle = index % 2 ? "#12081c" : "#1a0e28";
      ctx.fillRect(x, height - h, w, h);
      for (let row = 0; row < 8; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          if ((row + col + index) % 3 === 0) continue;
          ctx.fillStyle = `rgba(255, ${160 + (row * 10) % 60}, 80, ${0.35 + (col % 2) * 0.25})`;
          ctx.fillRect(x + 10 + col * 22, height - h + 16 + row * 28, 10, 14);
        }
      }
    });
  });
}

function neonCrescentTexture() {
  return canvasTexture(512, 512, (ctx, width, height) => {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillRect(0, 0, width, height);
    ctx.shadowColor = "#ff4fd8";
    ctx.shadowBlur = 28;
    ctx.strokeStyle = "#ff7ae8";
    ctx.lineWidth = 18;
    ctx.beginPath();
    ctx.arc(260, 256, 140, -0.9, 2.4);
    ctx.stroke();
    ctx.shadowColor = "#c084fc";
    ctx.strokeStyle = "#e9d5ff";
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(260, 256, 140, -0.9, 2.4);
    ctx.stroke();
    ctx.fillStyle = "#f5d0fe";
    ctx.font = "700 42px Georgia, serif";
    ctx.textAlign = "center";
    ctx.fillText("BCD", 300, 270);
  });
}

function ensureLeaveTableButton() {
  if (leaveTableBtn) return leaveTableBtn;
  leaveTableBtn = document.createElement("button");
  leaveTableBtn.id = "game-leave-table";
  leaveTableBtn.type = "button";
  leaveTableBtn.className = "game-leave-table hidden";
  leaveTableBtn.hidden = true;
  leaveTableBtn.textContent = "Odaya Dön / Masadan Kalk (ESC)";
  leaveTableBtn.addEventListener("click", () => leaveGameTable());
  const host = document.getElementById("office-floor") || document.getElementById("view-office") || document.body;
  host.appendChild(leaveTableBtn);
  return leaveTableBtn;
}

function setLeaveTableVisible(on) {
  const btn = ensureLeaveTableButton();
  btn.hidden = !on;
  btn.classList.toggle("hidden", !on);
  document.body.classList.toggle("is-table-play", Boolean(on));
  const hud = document.getElementById("camera-hud");
  if (hud) hud.classList.toggle("is-table-hidden", Boolean(on));
}

function setCeilingLightsVisible(on) {
  ceilingLightRig.forEach((item) => {
    if (!item) return;
    item.visible = on;
    if (item.isLight) item.intensity = on ? (item.userData.baseIntensity || item.intensity) : 0;
  });
}

function applyGameLighting(on) {
  setCeilingLightsVisible(!on);
  if (officeAmbient) officeAmbient.intensity = on ? 0.28 : 0.78;
  if (officeHemi) officeHemi.intensity = on ? 0.38 : 0.62;
  if (officeSun) {
    officeSun.intensity = on ? 0.72 : 0.55;
    officeSun.color.set(on ? 0xffc089 : 0xfff0dc);
    officeSun.position.set(on ? 3.2 : 2.4, on ? 5.4 : 4.6, on ? 2.8 : 4.2);
  }
  if (officeRim) officeRim.intensity = on ? 0.18 : 0.38;
  setExposure(1.15);
  if (scene && scene.fog) {
    scene.fog.near = on ? 18 : 22;
    scene.fog.far = on ? 36 : 40;
  }
}

function clearGameRoom() {
  resetTableScene("");
  const onGameSeat = pose === "sit" && seats.some((seat) => seat.userData && (seat.userData.gameTable || seat.userData.gameRoom) && seat.userData.seatId === ownSeatId);
  clearGamePlay();
  leaveGameTable({ silent: true });
  if (onGameSeat) standUp();
  applyGameLighting(false);
  if (floor && savedFloorMaterial) {
    floor.material = savedFloorMaterial;
    savedFloorMaterial = null;
  }
  if (gameRoomGroup && scene) {
    disposeLabelsIn(gameRoomGroup);
    const remove = [];
    seats.forEach((seat) => {
      if (seat.userData && (seat.userData.gameTable || seat.userData.gameRoom)) remove.push(seat);
    });
    remove.forEach((seat) => {
      const index = seats.indexOf(seat);
      if (index >= 0) seats.splice(index, 1);
    });
    for (let index = obstacles.length - 1; index >= 0; index -= 1) {
      if (obstacles[index].game) obstacles.splice(index, 1);
    }
    scene.remove(gameRoomGroup);
    gameRoomGroup = null;
    consoleTv = null;
    indexSeats();
  }
  Object.keys(gameTableMeta).forEach((key) => { delete gameTableMeta[key]; });
  pcGroups.length = 0;
  spectated.forEach((entry, desk) => stopSpectate(desk));
  if (window.bcdGameOffer) window.bcdGameOffer("");
}

function makeLoungeChair(parent, x, z, yaw, cushionHex = "#2dd4bf") {
  const frame = standard(0x24160f, { roughness: 0.48, metalness: 0.08 });
  const map = fabricTexture(cushionHex, "#ffffff18");
  const pad = new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0.02 });
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  // Pofuduk oturma + sırt + kolçaklar (yuvarlatılmış)
  addMesh(group, createRoundedBox(0.68, 0.14, 0.62, 0.09, 3), pad, 0, 0.48, 0.02);
  addMesh(group, createRoundedBox(0.66, 0.5, 0.16, 0.07, 3), pad, 0, 0.78, -0.24);
  addMesh(group, createRoundedBox(0.12, 0.26, 0.52, 0.05, 2), pad, -0.3, 0.62, 0.02);
  addMesh(group, createRoundedBox(0.12, 0.26, 0.52, 0.05, 2), pad, 0.3, 0.62, 0.02);
  addMesh(group, createRoundedBox(0.48, 0.1, 0.16, 0.05, 2), pad, 0, 0.94, -0.18, false);
  // Konik ahşap ayaklar
  [[-0.26, -0.24], [0.26, -0.24], [-0.26, 0.24], [0.26, 0.24]].forEach(([lx, lz]) => {
    addMesh(group, new THREE.CylinderGeometry(0.028, 0.045, 0.44, 12), frame, lx, 0.22, lz);
  });
  parent.add(group);
  return group;
}

function buildGameTable(def) {
  // Yuvarlatılmış ahşap çerçeve + yeşil çuha. Oyun prop'ları syncGamePlay ile gelir.
  const group = new THREE.Group();
  group.position.set(def.x, 0, def.z);
  group.userData.kind = "game-table";
  group.userData.gameSlot = def.id;
  group.userData.gameLabel = def.label;
  const wood = standard(0x5a3420, { roughness: 0.48, metalness: 0.1 });
  const feltMap = fabricTexture("#146b3a", "#00000033");
  const cloth = new THREE.MeshStandardMaterial({ map: feltMap, roughness: 0.86, metalness: 0.02 });
  [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]].forEach(([lx, lz]) => {
    addMesh(group, new THREE.CylinderGeometry(0.08, 0.11, 0.7, 14), wood, lx, 0.35, lz);
  });
  addMesh(group, createRaisedBox(2.35, 0.14, 2.35, 0.16, 3), wood, 0, 0.74, 0);
  const felt = addMesh(group, createRaisedBox(1.95, 0.04, 1.95, 0.12, 2), cloth, 0, 0.84, 0, false);
  felt.userData.kind = "game-table";
  felt.userData.gameSlot = def.id;
  felt.userData.gameLabel = def.label;
  const lamp = new THREE.PointLight(0xff9f5a, 1.2, 5.5, 1.7);
  lamp.position.set(1.35, 1.35, 0.2);
  group.add(lamp);
  const labelHost = document.createElement("div");
  labelHost.className = "game-table-label";
  labelHost.textContent = def.label + " (Boş)";
  const label = new HudLabel(labelHost);
  label.position.set(0, 1.55, 0);
  group.add(label);
  gameTableMeta[def.id] = { def, labelHost, group };
  const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const chairColors = ["#2dd4bf", "#14b8a6", "#2dd4bf", "#0d9488"];
  angles.forEach((yaw, index) => {
    const dist = 1.72;
    const chair = markSeat(makeLoungeChair(group, Math.sin(yaw) * dist, Math.cos(yaw) * dist, yaw + Math.PI, chairColors[index]));
    chair.userData.gameTable = def.id;
    chair.userData.gameSeat = index;
    chair.userData.gameLabel = def.label;
    chair.userData.gameSlot = def.id;
  });
  // Çarpışma: masa gövdesi kutu, sandalyeler ayrı küçük kutular (araları yürünebilir).
  obstacles.push({ box: [def.x - 1.18, def.z - 1.18, def.x + 1.18, def.z + 1.18], x: def.x, z: def.z, r: 0, game: true });
  angles.forEach((yaw) => {
    const cx = def.x + Math.sin(yaw) * 1.72;
    const cz = def.z + Math.cos(yaw) * 1.72;
    obstacles.push({ x: cx, z: cz, r: 0.3, game: true });
  });
  return group;
}

function makeFloorLamp(parent, x, z) {
  const metal = standard(0x2a1a12, { roughness: 0.4, metalness: 0.35 });
  addMesh(parent, new THREE.CylinderGeometry(0.18, 0.22, 0.05, 16), metal, x, 0.03, z, false);
  addMesh(parent, new THREE.CylinderGeometry(0.03, 0.03, 1.55, 10), metal, x, 0.8, z);
  addMesh(parent, new THREE.CylinderGeometry(0.24, 0.32, 0.3, 16), standard(0xffd7a8, { emissive: 0xff9f5a, emissiveIntensity: 0.7, roughness: 0.55 }), x, 1.7, z, false);
  const light = new THREE.PointLight(0xff9f5a, 1.55, 7.5, 1.55);
  light.position.set(x, 1.65, z);
  light.castShadow = false; // gölge yalnız ana güneş ışığında (performans)
  parent.add(light);
}

// Ortak koltuk modülü: oyun salonunda da aynı ölçü ve çarpışma kutusu.
function makeSofaModuleFor(parent, x, z, yaw, fabric, frame, arms, tags) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  addMesh(group, createRoundedBox(0.8, 0.26, 0.74, 0.05, 2), frame, 0, 0.16, -0.04);
  addMesh(group, createRoundedBox(0.76, 0.14, 0.62, 0.06, 2), fabric, 0, 0.38, 0.0, false);
  addMesh(group, createRoundedBox(0.8, 0.46, 0.16, 0.06, 2), fabric, 0, 0.58, -0.33, false);
  arms.forEach((side) => addMesh(group, createRoundedBox(0.14, 0.34, 0.74, 0.05, 2), fabric, side * 0.42, 0.42, -0.04, false));
  parent.add(group);
  blockFrom(group, tags);
  const seat = markSeat(group);
  if (tags && tags.game) seat.userData.gameRoom = true;
  return seat;
}

// Lounge halısı: koyu zümrüt zemin, ince altın + krem çerçeve, dokuma deseni (mat kumaş, z-fighting için polygonOffset).
function makeLoungeRug(width, depth) {
  const px = 1024;
  const tex = canvasTexture(px, Math.round(px * depth / width), (ctx, w, h) => {
    ctx.fillStyle = "#0e3b2e";
    ctx.fillRect(0, 0, w, h);
    // dokuma çizgileri
    for (let y = 0; y < h; y += 6) {
      ctx.fillStyle = y % 12 === 0 ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.05)";
      ctx.fillRect(0, y, w, 3);
    }
    for (let x = 0; x < w; x += 8) {
      ctx.fillStyle = "rgba(0,0,0,0.04)";
      ctx.fillRect(x, 0, 2, h);
    }
    const frame = (inset, line, color) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = line;
      ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
    };
    frame(14, 10, "#d9c9a0"); // krem dış çerçeve
    frame(34, 5, "#c9a227"); // ince altın
    frame(52, 3, "#d9c9a0");
    // iç bordür deseni: bordo pano
    ctx.fillStyle = "rgba(92,20,40,0.55)";
    ctx.fillRect(70, 70, w - 140, 26);
    ctx.fillRect(70, h - 96, w - 140, 26);
    ctx.fillRect(70, 70, 26, h - 140);
    ctx.fillRect(w - 96, 70, 26, h - 140);
    // merkez madalyon
    ctx.strokeStyle = "rgba(201,162,39,0.5)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w * 0.3, h * 0.3, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, w * 0.24, h * 0.24, 0, 0, Math.PI * 2);
    ctx.stroke();
  });
  tex.anisotropy = 4;
  const rug = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.receiveShadow = true;
  return rug;
}

// Koyu ahşap orta sehpa (üstünde oyun kolları): halının üzerinde, kanepenin önünde.
function makeGameLoungeTable(parent, x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0.006, z);
  const wood = standard(0x2a1a12, { roughness: 0.55, metalness: 0.05 });
  addMesh(group, createRoundedBox(0.62, 0.05, 1.1, 0.02, 2), wood, 0, 0.4, 0);
  addMesh(group, createRoundedBox(0.54, 0.03, 1.02, 0.015, 2), standard(0x1c120c, { roughness: 0.6 }), 0, 0.15, 0, false);
  [[-0.26, -0.48], [0.26, -0.48], [-0.26, 0.48], [0.26, 0.48]].forEach(([lx, lz]) => addMesh(group, createRoundedBox(0.05, 0.4, 0.05, 0.01, 1), wood, lx, 0.2, lz, false));
  const pad = standard(0x111827, { roughness: 0.45 });
  [[0.05, -0.3, 0x22d3ee], [-0.05, 0.25, 0xa855f7]].forEach(([px, pz, hex]) => {
    addMesh(group, createRoundedBox(0.2, 0.04, 0.13, 0.03, 2), pad, px, 0.445, pz, false);
    addMesh(group, new THREE.BoxGeometry(0.06, 0.008, 0.02), standard(hex, { emissive: hex, emissiveIntensity: 1.2 }), px, 0.47, pz + 0.04, false);
  });
  parent.add(group);
  blockFrom(group, { game: true });
}

function makeControllerTable(parent, x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const top = standard(0x14121c, { roughness: 0.3, metalness: 0.3 });
  addMesh(group, createRoundedBox(0.7, 0.36, 1.3, 0.05, 2), top, 0, 0.18, 0);
  const pad = standard(0x111827, { roughness: 0.45 });
  [[0.05, -0.3, 0x22d3ee], [-0.05, 0.25, 0xa855f7]].forEach(([px, pz, hex]) => {
    addMesh(group, createRoundedBox(0.2, 0.04, 0.13, 0.03, 2), pad, px, 0.385, pz, false);
    addMesh(group, new THREE.BoxGeometry(0.06, 0.008, 0.02), standard(hex, { emissive: hex, emissiveIntensity: 1.2 }), px, 0.41, pz + 0.04, false);
  });
  parent.add(group);
  blockFrom(group, { game: true });
}

// Oyun odası bilgisayar masaları (masa sırası = yayın kimliği).
const pcGroups = [];

function makeGamingSetup(parent, x, accent) {
  // Arka duvara yaslı geniş masa; oyuncu duvara (−z) bakar.
  const group = new THREE.Group();
  group.position.set(x, 0, -8.2);
  const desk = standard(0x15151b, { roughness: 0.4, metalness: 0.25 });
  addMesh(group, createRoundedBox(1.9, 0.05, 0.8, 0.02, 2), desk, 0, 0.75, 0);
  [-0.9, 0.9].forEach((lx) => addMesh(group, new THREE.BoxGeometry(0.05, 0.73, 0.7), desk, lx, 0.365, 0, false));
  const glow = standard(accent, { emissive: accent, emissiveIntensity: 1.5 });
  addMesh(group, new THREE.BoxGeometry(1.8, 0.015, 0.015), glow, 0, 0.72, 0.4, false);
  // Çift monitör (oyuncuya, +z'ye dönük)
  const bezel = standard(0x0b0b10, { roughness: 0.4 });
  const faces = [];
  [-0.36, 0.36].forEach((mx, index) => {
    const screen = addMesh(group, new THREE.BoxGeometry(0.66, 0.38, 0.03), bezel, mx, 1.12, -0.18);
    screen.rotation.y = index ? -0.18 : 0.18;
    const face = addMesh(group, new THREE.PlaneGeometry(0.62, 0.34), new THREE.MeshBasicMaterial({ color: index ? 0x1e3a8a : 0x312e81, toneMapped: false }), mx, 1.12, -0.16, false);
    face.rotation.y = screen.rotation.y;
    faces.push(face);
    addMesh(group, new THREE.CylinderGeometry(0.015, 0.015, 0.28, 8), bezel, mx, 0.9, -0.2, false);
  });
  addMesh(group, createRoundedBox(0.46, 0.02, 0.15, 0.01, 1), bezel, -0.1, 0.785, 0.12, false);
  addMesh(group, new THREE.BoxGeometry(0.42, 0.004, 0.3), standard(0x1f2937), 0.4, 0.778, 0.12, false);
  addMesh(group, createRoundedBox(0.06, 0.03, 0.1, 0.015, 1), bezel, 0.42, 0.795, 0.12, false);
  // RGB kasa (masanın yanında yerde)
  const tower = new THREE.Group();
  tower.position.set(1.18, 0, 0.05);
  addMesh(tower, createRoundedBox(0.24, 0.5, 0.48, 0.02, 2), bezel, 0, 0.25, 0);
  addMesh(tower, new THREE.BoxGeometry(0.005, 0.42, 0.4), glow, -0.123, 0.26, 0, false);
  group.add(tower);
  parent.add(group);
  blockFrom(group, { game: true });
  // Oyuncu koltuğu: masaya bakar, karakter oturabilir.
  const chair = makeGamingChair(parent, x, -7.25, Math.PI, accent);
  blockFrom(chair, { game: true }, 0.05);
  const seat = markSeat(chair);
  seat.userData.gameRoom = true;
  seat.userData.pc = true;
  seat.userData.pcGroup = group;
  group.userData.kind = "pc";
  group.userData.pcSeat = seat;
  group.userData.faces = faces;
  pcGroups.push(group);
  return group;
}

function makeGamingChair(parent, x, z, yaw, accent) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  const dark = standard(0x111114, { roughness: 0.5, metalness: 0.3 });
  const trim = standard(accent, { roughness: 0.5 });
  for (let leg = 0; leg < 5; leg += 1) {
    const angle = (leg / 5) * Math.PI * 2;
    const spoke = addMesh(group, new THREE.BoxGeometry(0.04, 0.035, 0.3), dark, Math.sin(angle) * 0.14, 0.05, Math.cos(angle) * 0.14, false);
    spoke.rotation.y = angle;
  }
  addMesh(group, new THREE.CylinderGeometry(0.03, 0.035, 0.34, 10), dark, 0, 0.24, 0, false);
  addMesh(group, createRoundedBox(0.52, 0.1, 0.5, 0.05, 2), dark, 0, 0.44, 0);
  // Sırt yastığı oturağın hemen üstünden (0.49) başlar, kolçakların arasında kalır; renkli
  // omurga şeridi sırtın önünde ve sırttan kısa.
  addMesh(group, createRoundedBox(0.48, 0.6, 0.1, 0.05, 2), dark, 0, 0.8, -0.22);
  addMesh(group, new THREE.BoxGeometry(0.14, 0.44, 0.02), trim, 0, 0.8, -0.165, false);
  addMesh(group, createRoundedBox(0.28, 0.1, 0.08, 0.04, 2), trim, 0, 1.05, -0.17, false);
  [-1, 1].forEach((side) => {
    addMesh(group, new THREE.BoxGeometry(0.04, 0.16, 0.04), dark, side * 0.27, 0.57, -0.02, false);
    addMesh(group, createRoundedBox(0.06, 0.04, 0.3, 0.015, 1), dark, side * 0.27, 0.66, 0, false);
  });
  parent.add(group);
  return group;
}

function makeConsoleShelf(parent, x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = Math.PI;
  const wood = standard(0x1c1622, { roughness: 0.5 });
  addMesh(group, createRoundedBox(3.2, 0.6, 0.5, 0.04, 2), wood, 0, 0.3, 0);
  [-1.05, 0, 1.05].forEach((dx) => addMesh(group, createRoundedBox(0.95, 0.4, 0.02, 0.02, 1), standard(0x2a2233), dx, 0.3, 0.25, false));
  const box = standard(0x0f172a, { roughness: 0.4 });
  addMesh(group, createRoundedBox(0.42, 0.09, 0.3, 0.02, 1), box, -0.8, 0.65, 0, false);
  addMesh(group, createRoundedBox(0.36, 0.08, 0.26, 0.02, 1), standard(0xe5e7eb, { roughness: 0.35 }), 0.1, 0.64, 0, false);
  addMesh(group, new THREE.BoxGeometry(3.0, 0.015, 0.015), standard(0x22d3ee, { emissive: 0x22d3ee, emissiveIntensity: 1.3 }), 0, 0.02, 0.26, false);
  parent.add(group);
  blockFrom(group, { game: true });
}

function buildGameRoom() {
  clearGameRoom();
  if (!scene) return;
  gameRoomGroup = new THREE.Group();
  gameRoomGroup.name = "game-room";
  applyGameLighting(true);
  if (floor) {
    savedFloorMaterial = floor.material;
    const map = gameHallFloorTexture();
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(5, 4);
    floor.material = new THREE.MeshStandardMaterial({ map, roughness: 0.65, metalness: 0.04 });
    floor.receiveShadow = true;
  }
  const wallPaint = standard(0x3b1240, { roughness: 0.88 });
  addMesh(gameRoomGroup, new THREE.PlaneGeometry(20.5, 4.6), wallPaint, 0, 2.6, -8.84, false);
  addMesh(gameRoomGroup, new THREE.PlaneGeometry(17.5, 4.6), wallPaint, -10.88, 2.6, 0, false).rotation.y = Math.PI / 2;
  addMesh(gameRoomGroup, new THREE.PlaneGeometry(17.5, 4.6), wallPaint, 10.88, 2.6, 0, false).rotation.y = -Math.PI / 2;

  const neonMap = neonCrescentTexture();
  const neon = addMesh(
    gameRoomGroup,
    new THREE.PlaneGeometry(2.5, 2.5),
    new THREE.MeshStandardMaterial({
      map: neonMap,
      transparent: true,
      emissive: 0xff4fd8,
      emissiveMap: neonMap,
      emissiveIntensity: 1.05,
      depthWrite: false,
    }),
    -3.4,
    3.55,
    -8.78,
    false,
  );
  neon.castShadow = false;
  const neonLight = new THREE.PointLight(0xff4fd8, 2.6, 10, 1.45);
  neonLight.position.set(-3.1, 3.35, -7.1);
  gameRoomGroup.add(neonLight);

  [[-0.9, 3.15], [1.5, 3.05], [3.7, 3.25]].forEach(([px, py], index) => {
    const artMap = abstractArtTexture(index);
    // Duvar düzlemi z=-8.84: çerçeve duvarın önüne (z=-8.78) alınır, tuval çerçevenin de önünde durur.
    // Önceden tuval duvarla aynı düzlemdeydi ve z-fighting ile "piksel piksel" yanıp sönüyordu.
    const frameMesh = addMesh(gameRoomGroup, new THREE.BoxGeometry(1.25, 1.55, 0.08), standard(0x5a3a22, { roughness: 0.55 }), px, py, -8.78);
    artMap.minFilter = THREE.LinearMipmapLinearFilter;
    artMap.generateMipmaps = true;
    artMap.anisotropy = 8;
    const canvas = addMesh(
      gameRoomGroup,
      new THREE.PlaneGeometry(1.05, 1.35),
      new THREE.MeshStandardMaterial({ map: artMap, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      px,
      py,
      -8.735,
      false,
    );
    canvas.castShadow = false;
    frameMesh.castShadow = true;
  });

  // Köşe kavisleri (çeyrek silindir paneller)
  const curveMat = standard(0x3b1240, { roughness: 0.88 });
  [[-10.2, -8.2, 0], [10.2, -8.2, Math.PI / 2], [-10.2, 8.2, -Math.PI / 2], [10.2, 8.2, Math.PI]].forEach(([cx, cz, rot]) => {
    const corner = addMesh(gameRoomGroup, new THREE.CylinderGeometry(1.35, 1.35, 4.4, 24, 1, true, 0, Math.PI / 2), curveMat, cx, 2.4, cz, false);
    corner.rotation.y = rot;
  });

  // Dinlenme alanı: sol duvardaki büyük ekranın karşısında GLB üçlü kanepe (3 oturma noktası), lounge halısı, orta sehpa.
  const LOUNGE_X = -6.05; // halı merkezi (x), kanepe sırtı x ≈ -4.55
  const loungeRug = makeLoungeRug(3.3, 3.5);
  loungeRug.position.set(LOUNGE_X, 0.006, 0.1);
  gameRoomGroup.add(loungeRug);
  buildLoungeSofa({ parent: gameRoomGroup, x: -5.0, z: 0.1, yaw: -Math.PI / 2, markSeat, blockFrom });
  makeGameLoungeTable(gameRoomGroup, -6.75, -0.35);
  // Arka duvar: oyuncu istasyonları (L masa, çift monitör, RGB kasa, oyuncu koltuğu)
  const rgb = [0xa855f7, 0x22d3ee, LOUNGE_GOLD, 0xa855f7];
  GAMING_SETUPS.forEach((x, index) => { makeGamingSetup(gameRoomGroup, x, rgb[index]).userData.desk = index; });
  // Ön duvar: konsol rafı ve iki arcade makinesi
  makeConsoleShelf(gameRoomGroup, CONSOLE_X, CONSOLE_Z);
  makeConsoleTv(gameRoomGroup, CONSOLE_X);
  // TV'nin karşısında iki armut koltuk (yüzleri TV'ye dönük, ekranı rahat görecek mesafede).
  buildBeanbags({
    parent: gameRoomGroup,
    spots: BEANBAG_SPOTS,
    markSeat,
    blockFrom,
  });
  // Atari köşesi: ön duvara yaslı 3 makine (≈0.95 m aralık), ekranlar odanın merkezine bakar; mavi / mor / turuncu ekran.
  arcadeMachines = buildArcadeRow({
    parent: gameRoomGroup, xs: [-7.95, -7.0, -6.05], z: 8.78, yaw: Math.PI,
    tints: [0x2f6bff, 0xa855f7, 0xff8a1f], blockFrom,
  });
  arcadeMachines.forEach((machine, index) => { machine.group.userData.desk = 10 + index; machine.game = ARCADE_GAMES[index]; });
  // Köşe kavisleri yürünemez
  [[-10.4, -8.4], [10.4, -8.4], [-10.4, 8.4], [10.4, 8.4]].forEach(([cx, cz]) => obstacles.push({ x: cx, z: cz, r: 0.95, game: true }));

  const signMap = canvasTexture(640, 160, (ctx, width, height) => {
    ctx.fillStyle = "#1a0a18";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#d4af37";
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, width - 20, height - 20);
    ctx.fillStyle = "#f0abfc";
    ctx.font = "700 58px Georgia, serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("OYUN SALONU", width / 2, height / 2 + 4);
  });
  addMesh(
    gameRoomGroup,
    new THREE.PlaneGeometry(4.2, 1.05),
    new THREE.MeshStandardMaterial({ map: signMap, emissive: 0xf0abfc, emissiveMap: signMap, emissiveIntensity: 0.6 }),
    0.4,
    4.4,
    -8.78,
    false,
  ).castShadow = false;

  const warm = new THREE.PointLight(0xffb07a, 2.0, 20, 1.35);
  warm.position.set(-2, 3.4, 0);
  gameRoomGroup.add(warm);
  const violet = new THREE.PointLight(0xa855f7, 1.2, 14, 1.5);
  violet.position.set(-5, 3.0, 0);
  gameRoomGroup.add(violet);

  // Dengeli RGB ambiyansı: mor / camgöbeği / altın tavan şeritleri, gölgesiz dolgu ışıkları.
  [[0, -8.82, 20, 0.06, 0xa855f7], [0, 8.82, 20, 0.06, 0x22d3ee], [-10.82, 0, 0.06, 16, LOUNGE_GOLD], [10.82, 0, 0.06, 16, 0xa855f7]].forEach(([x, z, w, d, hex]) => {
    addMesh(gameRoomGroup, new THREE.BoxGeometry(w, 0.04, d), standard(hex, { emissive: hex, emissiveIntensity: 1.4, roughness: 0.3 }), x, WALL_HEIGHT - 0.12, z, false);
  });
  [[-6.5, -6, 0xa855f7], [6.5, 0, 0x22d3ee], [-6.5, 4, LOUNGE_GOLD]].forEach(([x, z, hex]) => {
    const glow = new THREE.PointLight(hex, 0.75, 11, 1.8);
    glow.position.set(x, 4.2, z);
    gameRoomGroup.add(glow);
  });
  const wainscot = standard(0x4a2c1a, { roughness: 0.55 });
  addMesh(gameRoomGroup, new THREE.BoxGeometry(20.2, 1.05, 0.08), wainscot, 0, 0.55, -8.78, false);
  makeBigPlant(gameRoomGroup, 9.3, -7.2);
  obstacles.push({ x: 9.3, z: -7.2, r: 0.42, game: true });
  makeBigPlant(gameRoomGroup, 9.3, 7.2);
  obstacles.push({ x: 9.3, z: 7.2, r: 0.42, game: true });

  GAME_TABLES.forEach((def) => gameRoomGroup.add(buildGameTable(def)));
  scene.add(gameRoomGroup);
  indexSeats();
  if (scene.fog) scene.fog.color.set(0x3b1848);
}

function setGameTableLabel(slotId, text) {
  const meta = gameTableMeta[slotId];
  if (meta && meta.labelHost) meta.labelHost.textContent = text;
}

function setGameRoomAgentsHidden(hidden) {
  if (hidden) {
    agentsBeforeGame = agentsOn;
    agentsOn = false;
  } else {
    agentsOn = agentsBeforeGame;
  }
  Object.values(people).forEach((person) => { person.visible = agentsOn; });
  applyStations();
  botEntries.forEach((entry) => {
    if (entry.group) entry.group.visible = !hidden;
    if (entry.tag) entry.tag.style.display = hidden ? "none" : "";
  });
  // Gizli bot masaları oyun salonunda görünmez duvar gibi takılmasın.
  obstacles.forEach((item) => { if (item.bot) item.off = Boolean(hidden); });
}

// Spawn çevresinde en az `radius` m engelsiz alan var mı? (halka örnekleme: 0.6 / 1.1 / radius)
function hasOpenArea(x, z, radius) {
  if (x < ROOM.minX + 0.6 || x > ROOM.maxX - 0.6 || z < ROOM.minZ + 0.6 || z > ROOM.maxZ - 0.6) return false;
  if (hitsBlock(x, z)) return false;
  const rings = [0.6, 1.1, radius];
  for (const r of rings) {
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      if (hitsBlock(x + Math.sin(a) * r, z + Math.cos(a) * r)) return false;
    }
  }
  return true;
}

/** Odanın tercih edilen spawn noktasına en yakın, çevresi (≥1.5 m) tamamen boş nokta. */
function findOpenSpawn(preferred) {
  const radii = [1.5, 1.1, 0.8];
  for (const radius of radii) {
    let best = null;
    let bestDist = Infinity;
    for (let gx = ROOM.minX + 1; gx <= ROOM.maxX - 1; gx += 0.5) {
      for (let gz = ROOM.minZ + 1; gz <= ROOM.maxZ - 1; gz += 0.5) {
        const d = Math.hypot(gx - preferred.x, gz - preferred.z);
        if (d >= bestDist || !hasOpenArea(gx, gz, radius)) continue;
        best = { x: gx, z: gz };
        bestDist = d;
      }
    }
    if (best) return best;
  }
  return freeSpawn(selfSpawnKey());
}

let spawnGraceUntil = 0;

function enterRoomSpawn(roomId) {
  if (!founder) return;
  const preferred = ROOM_SPAWNS[roomId] || ROOM_SPAWNS.main;
  // Oda geçişinde oturma / hareket / giriş durumu tamamen sıfırlanır.
  if (pose === "sit" || ownSeatId) {
    try { standUp(); } catch (error) { /* oda geçişi */ }
  }
  releaseOwnSeat();
  travel = null;
  pose = "stand";
  resetHeldKeys();
  const spot = hasOpenArea(preferred.x, preferred.z, 1.5) ? preferred : findOpenSpawn(preferred);
  founder.position.set(spot.x, 0, spot.z);
  founder.rotation.y = Math.PI;
  previousSafePosition = { x: spot.x, z: spot.z };
  spawnGraceUntil = performance.now() + 500; // ilk 0.5 sn: çakışma toleransı
}

function clearForeignRemotes() {
  const mine = currentScene();
  pendingPeers = (pendingPeers || []).filter((peer) => peerRoomId(peer) === mine);
  if (scene) renderRemotes();
}

function applyOfficeTheme(name) {
  // Oda değişimi temiz başlar: bilgisayar / oyun masası kapanır, oturma ve yürüme yarıda
  // kalmaz, basılı tuşlar ve fare kilidi sıfırlanır.
  if (window.bcdMiniGameOpen && window.bcdMiniGames) window.bcdMiniGames.close(false);
  if (tableCamActive) leaveGameTable({ silent: true });
  travel = null;
  if (pose === "sit") {
    releaseOwnSeat();
    pose = "stand";
  }
  resetHeldKeys();
  if (typeof releaseLook === "function") releaseLook();
  const next = normalizeRoomId(name);
  const changed = next !== normalizeRoomId(roomThemeName);
  applySceneTheme(next);
  if (changed) enterRoomSpawn(next);
  else if (founder) {
    founder.position.y = 0;
    if (hitsBlock(founder.position.x, founder.position.z)) {
      const spot = findOpenSpawn(founder.position);
      founder.position.set(spot.x, 0, spot.z);
      spawnGraceUntil = performance.now() + 500;
    }
    previousSafePosition = null;
  }
  if (founder) {
    // Kamera ve bakış açıları yeni konuma göre anında yeniden kurulur (eski odadan kalan
    // geçiş / odak / serbest kamera konumu taşınmaz).
    glide = null;
    camBlend = null;
    if (camMode === "free" || camMode === "monitor" || camMode === "table") setCameraMode("third", { instant: true });
    if (controls) controls.enabled = false;
    if (camMode === "first") {
      camYaw = founder.rotation.y;
      camPitch = 0;
      snapView();
    } else {
      camMode = "third";
      followFounder = true;
      camYaw = founder.rotation.y + Math.PI;
      camPitch = 0.28;
      snapView();
      thirdGoal = behindFounder();
    }
    finishCameraBlend();
    paintCameraHud();
  }
  clearForeignRemotes();
  poseStamp = 0;
  publishPose();
  if (typeof window.bcdRepublishPeers === "function") window.bcdRepublishPeers();
}

// ---- Yılbaşı teması (Ayarlar > Temalar > Yılbaşı, id: new-year) ----
// Tema aktifken Ana Ofis ve Oyun Odası'nda: köşelere çam ağacı + hediye kutuları (çarpışmalı, yürüme yollarını kesmez),
// oda hacminde THREE.Points kar ve sıcak amber ışık. Tema kapanınca her şey sökülür, ışıklar eski haline döner.
let festive = null; // { kind, root, tree, snow, colliders, lowLights }
const NEW_YEAR_SPOTS = {
  office: {
    tree: [[9.5, 2.8], [9.5, -3.2], [-9.6, -3.2], [-9.6, 3.0], [7.6, 3.2]],
    gifts: [[9.4, -3.4], [-9.5, 2.8], [-9.5, -3.0], [8.2, 2.0], [-8.0, 3.6], [6.4, -3.4], [-6.2, -3.6], [3.6, 7.0], [-3.4, 7.0]],
  },
  game: {
    tree: [[9.6, 0.2], [-9.4, -4.4], [-9.4, 3.8], [9.6, -1.0]],
    gifts: [[-9.4, -4.4], [-9.4, 3.8], [9.2, -1.6], [9.9, 1.9], [-0.9, 5.6], [4.8, 5.6], [-4.2, 4.2], [0.6, -4.2], [3.4, -4.2], [-1.8, -3.0], [-7.4, -4.8], [-3.0, -4.9]],
  },
};
function newYearOn() {
  return document.documentElement.dataset.theme === "new-year";
}
function newYearSnowCount() {
  const q = document.documentElement.dataset.gfx;
  return q === "low" ? 90 : q === "medium" ? 200 : 300;
}
// Dekor yeri: odanın içinde, engellerin ve oturma / doğma noktalarının dışında.
function festiveFree(x, z, r) {
  if (x < ROOM.minX + 0.5 || x > ROOM.maxX - 0.5 || z < ROOM.minZ + 0.5 || z > ROOM.maxZ - 0.5) return false;
  if (hitsBlock(x, z)) return false;
  for (let i = 0; i < 10; i += 1) {
    const a = (i / 10) * Math.PI * 2;
    if (hitsBlock(x + Math.sin(a) * (r + 0.2), z + Math.cos(a) * (r + 0.2))) return false;
  }
  const spawns = SPAWN_POINTS.concat(Object.values(ROOM_SPAWNS).map((spot) => [spot.x, spot.z]));
  if (spawns.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < 1.4 + r)) return false;
  if (SEAT_POSITIONS.some((seat) => Math.hypot(seat.x - x, seat.z - z) < 1.2 + Math.min(r, 0.5))) return false;
  return true;
}
function festiveTint(on) {
  if (!officeAmbient) return;
  if (on) {
    officeAmbient.color.set(0xffe2b8);
    if (officeHemi) { officeHemi.color.set(0xffd9a8); officeHemi.groundColor.set(0x4a2c18); }
    if (officeSun) officeSun.color.set(0xffc27a);
    if (officeRim) officeRim.color.set(0xffd2a0);
  } else {
    officeAmbient.color.set(0xfff4e6);
    if (officeHemi) { officeHemi.color.set(0xfff1de); officeHemi.groundColor.set(0x6b4428); }
    if (officeRim) officeRim.color.set(0xbfd0ff);
    applyGameLighting(roomThemeName === "game"); // güneş rengi ve şiddetleri odaya göre eski haline
  }
}
function festiveClear() {
  if (!festive) return;
  const old = festive;
  festive = null;
  scene.remove(old.root);
  old.snow.dispose();
  disposeShared(old.root);
  old.colliders.forEach((item) => {
    const index = obstacles.indexOf(item);
    if (index >= 0) obstacles.splice(index, 1);
  });
}
function festiveBuild(kind) {
  const spots = NEW_YEAR_SPOTS[kind];
  const lowLights = document.documentElement.dataset.gfx === "low";
  const root = new THREE.Group();
  root.name = "new-year";
  const colliders = [];
  const taken = [];
  const place = (x, z, r, rot) => {
    taken.push([x, z, r]);
    return { x, z, rot };
  };
  const clear = (x, z, r) => festiveFree(x, z, r) && taken.every(([tx, tz, tr]) => Math.hypot(tx - x, tz - z) > tr + r + 0.3);
  let tree = null;
  for (const [x, z] of spots.tree) {
    if (!clear(x, z, 1.15)) continue;
    tree = makeTree({ lights: !lowLights });
    const at = place(x, z, 1.15);
    tree.group.position.set(at.x, 0, at.z);
    tree.group.rotation.y = Math.atan2(-at.x, -at.z); // yüzü odanın ortasına
    root.add(tree.group);
    const item = { x: at.x, z: at.z, r: 0.7, festive: true };
    obstacles.push(item);
    colliders.push(item);
    break;
  }
  let seed = 0;
  for (const [x, z] of spots.gifts) {
    if (seed >= 6 || !clear(x, z, 0.85)) continue;
    const cluster = makeGiftCluster(seed, 3 + (seed % 3));
    const at = place(x, z, 0.85);
    cluster.group.position.set(at.x, 0, at.z);
    cluster.group.rotation.y = seed * 1.3;
    root.add(cluster.group);
    const item = { x: at.x, z: at.z, r: 0.55, festive: true };
    obstacles.push(item);
    colliders.push(item);
    seed += 1;
  }
  const snow = makeSnow({ minX: ROOM.minX + 0.5, maxX: ROOM.maxX - 0.5, minZ: ROOM.minZ + 0.5, maxZ: ROOM.maxZ - 0.5, height: WALL_HEIGHT - 0.4 }, newYearSnowCount());
  root.add(snow.points);
  scene.add(root);
  festive = { kind, root, tree, snow, colliders, lowLights };
}
function festiveSync() {
  if (!scene || !officeAmbient) return;
  if (!newYearOn()) {
    if (festive) {
      festiveClear();
      festiveTint(false);
    }
    return;
  }
  const kind = roomThemeName === "game" ? "game" : "office";
  const lowLights = document.documentElement.dataset.gfx === "low";
  if (festive && festive.kind === kind && festive.lowLights === lowLights) {
    festive.snow.setCount(newYearSnowCount());
    festiveTint(true);
    return;
  }
  festiveClear();
  festiveBuild(kind);
  festiveTint(true);
}
function festiveTick(dt, time) {
  if (!festive) return;
  if (festive.tree) festive.tree.update(time);
  festive.snow.update(dt, time);
}
window.addEventListener("bcd:theme", festiveSync);
window.addEventListener("bcd:perf", festiveSync);

function applySceneTheme(name) {
  const next = normalizeRoomId(name);
  const wasGame = roomThemeName === "game";
  roomThemeName = next;
  window.officeCurrentRoom = next;
  const game = next === "game";
  setWallScreenVisible(true);
  placeWallScreen(game);
  if (game) {
    setMeetingCornerVisible(false);
    buildGameRoom();
    setGameRoomAgentsHidden(true);
  } else {
    clearGameRoom();
    setMeetingCornerVisible(true);
    if (wasGame) setGameRoomAgentsHidden(false);
  }
  if (scene && scene.fog) scene.fog.color.set(ROOM_FOG[next] || ROOM_FOG.main);
  festiveSync();
}

function openGameTableSetup(slotId, label, chair) {
  if (window.bcdOpenTableSetup) window.bcdOpenTableSetup(slotId, label || slotId, chair);
}

function refreshGameOffer() {
  if (!window.bcdGameOffer) return;
  if (pose !== "sit" || !ownSeatId) {
    window.bcdGameOffer("");
    return;
  }
  const seat = seats.find((item) => item.userData && item.userData.seatId === ownSeatId);
  if (seat && seat.userData.gameTable) window.bcdGameOffer(seat.userData.gameTable, seat.userData.gameLabel);
  else window.bcdGameOffer("");
}

function enterTableCamera(slotId) {
  const meta = gameTableMeta[slotId];
  if (!meta || !founder || !camera) return;
  const def = meta.def;
  const masaY = 0.84;
  const seatOff = new THREE.Vector3(
    founder.position.x - def.x,
    0,
    founder.position.z - def.z,
  );
  const seatDir = seatOff.lengthSq() > 0.0001 ? seatOff.normalize() : new THREE.Vector3(0, 0, 1);
  // Dik ıstakanın arkasından / hafif üzerinden masaya bak
  const eye = new THREE.Vector3(
    def.x + seatDir.x * 1.58,
    masaY + 0.78,
    def.z + seatDir.z * 1.58,
  );
  const look = new THREE.Vector3(
    def.x + seatDir.x * 0.2,
    masaY + 0.28,
    def.z + seatDir.z * 0.2,
  );
  tableCam = {
    position: eye.clone(),
    basePos: eye.clone(),
    target: look.clone(),
    slotId,
    zoom: 1,
    seatDir: seatDir.clone(),
    look: { yaw: 0, pitch: 0, ty: 0, tp: 0 },
  };
  tableLookKeys.l = tableLookKeys.r = tableLookKeys.u = tableLookKeys.d = false;
  tableLookDrag = null;
  tableCamActive = true;
  held.f = held.b = held.l = held.r = false;
  travel = null;
  followFounder = false;
  glide = null;
  if (controls) controls.enabled = false;
  setFounderFirstPerson(true);
  camMode = "table";
  camBlend = { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 };
  // Okey HUD açıkken ayrı leave butonu gösterme (toolbar'da Masadan Kalk var)
  setLeaveTableVisible(false);
  if (typeof paintCameraHud === "function") paintCameraHud();
}

function leaveGameTable(options = {}) {
  const wasActive = tableCamActive;
  const leftSlot = tableCam ? tableCam.slotId : "";
  resetTableScene(leftSlot);
  tableCamActive = false;
  tableCam = null;
  setLeaveTableVisible(false);
  if (wasActive) {
    setFounderFirstPerson(false);
    if (camMode === "table") {
      camMode = "third";
      charMode = "third";
      followFounder = true;
      thirdGoal = behindFounder();
      camBlend = camera
        ? { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 }
        : null;
      if (controls) controls.enabled = false;
      paintCameraHud();
      syncCameraModeToggle();
    }
  }
  if (!options.silent && pose === "sit") standUp();
  if (!options.silent && typeof window.bcdOnLeaveGameTable === "function") window.bcdOnLeaveGameTable();
}

function sitAtGameTable(slotId, seatIndex) {
  if (!founder) return false;
  const chairs = seats.filter((seat) => seat.userData && seat.userData.gameTable === slotId);
  if (!chairs.length) return false;
  let chair = chairs.find((item) => item.userData.gameSeat === seatIndex);
  if (!chair) chair = chairs[0];
  const sit = new THREE.Vector3();
  const forward = new THREE.Vector3(0, 0, 1);
  chair.updateWorldMatrix(true, false);
  chair.getWorldPosition(sit);
  forward.applyQuaternion(chair.getWorldQuaternion(new THREE.Quaternion()));
  const yaw = Math.atan2(forward.x, forward.z);
  travel = null;
  resetTableScene(slotId);
  releaseOwnSeat();
  ownSeatId = chair.userData.seatId || "";
  founder.position.set(sit.x, 0, sit.z);
  founder.rotation.y = yaw;
  pose = "sit";
  syncSeatOwners();
  if (ownSeatId) {
    const record = SEAT_POSITIONS.find((item) => item.id === ownSeatId);
    if (record) record.occupiedBy = "self";
  }
  enterTableCamera(slotId);
  refreshGameOffer();
  publishPose();
  return true;
}

// ---- Okey 101: 3D ıstaka köprüsü (static/okey101_3d.js; arayüz ve kurallar static/okey101.js'de) ----
// Masada oturan oyuncunun gözünden, ıstakaya eğik bakan kamera. Kamera, ıstakanın genişliği ekrana sığsın diye
// tuval en-boy oranına göre uzaklaştırılır. Profil "default" ise eski masa kamerası geri gelir.
let okey101Rack = null;

// Öncelik: kendi taşların okunsun (okey.gg). fill ↑ = yakın/büyük taş.
const okey101RigDefault = { fill: 0.72, elevation: 36, frac: 0.74 };
const okey101Rig = okey101RigDefault;

// Pişti / Tavla 3D masa (static/table3d_games.js); kadraj ayarları oyuna göre.
const table3dInst = {};
let table3dMod = null;
let table3dKind = "";
const table3dRigs = { pisti: { fill: 0.8, elevation: 50, frac: 0.5 }, tavla: { fill: 0.9, elevation: 64, frac: 0.5 } };

function okey101CameraRig(geometry, rigValues) {
  if (!tableCam || !camera) return null;
  const g = geometry || okey101Rack.geometry;
  const okey101Rig = rigValues || okey101RigDefault;
  const aspect = Math.max(0.7, (renderer && renderer.domElement.clientWidth / Math.max(1, renderer.domElement.clientHeight)) || 1.6);
  const vfov = THREE.MathUtils.degToRad(camera.fov);
  const tanH = Math.tan(vfov / 2) * aspect;
  const distance = Math.min(2.1, Math.max(0.85, (g.width / 2) / okey101Rig.fill / tanH));
  const toRack = THREE.MathUtils.degToRad(okey101Rig.elevation);
  const lift = (okey101Rig.frac - 0.5) * vfov;
  const pitch = toRack - lift;
  // Hafif masaya bak — orta saha görünsün ama taşlar küçülmesin
  const lookBias = (rigValues || okey101RigDefault) === okey101RigDefault ? 0.14 : 0;
  const center = { back: g.dist - lookBias, y: g.height + 0.08 };
  const eye = { back: center.back + Math.cos(toRack) * distance, y: center.y + Math.sin(toRack) * distance };
  const look = { back: eye.back - Math.cos(pitch) * distance, y: eye.y - Math.sin(pitch) * distance };
  return { eye, look };
}

function setTableCameraProfile(profile) {
  if (!tableCamActive || !tableCam) return false;
  const meta = gameTableMeta[tableCam.slotId];
  if (!meta) return false;
  const def = meta.def;
  const dir = tableCam.seatDir;
  let eye;
  let look;
  if (profile === "table3d" && table3dMod) {
    const rig = okey101CameraRig(table3dMod.geometry, table3dRigs[table3dKind]);
    if (!rig) return false;
    eye = new THREE.Vector3(def.x + dir.x * rig.eye.back, rig.eye.y, def.z + dir.z * rig.eye.back);
    look = new THREE.Vector3(def.x + dir.x * rig.look.back, rig.look.y, def.z + dir.z * rig.look.back);
  } else if (profile === "opens" && okey101Rack) {
    // Açılan perler: masa ortasının üstünden kuşbakışı (hafif oyuncu tarafına eğik) → bütün sayılar okunur.
    const g = okey101Rack.geometry;
    eye = new THREE.Vector3(def.x + dir.x * 0.42, g.height + 1.28, def.z + dir.z * 0.42);
    look = new THREE.Vector3(def.x + dir.x * 0.02, g.height, def.z + dir.z * 0.02);
  } else if (profile === "rack3d" && okey101Rack) {
    const rig = okey101CameraRig();
    if (!rig) return false;
    eye = new THREE.Vector3(def.x + dir.x * rig.eye.back, rig.eye.y, def.z + dir.z * rig.eye.back);
    look = new THREE.Vector3(def.x + dir.x * rig.look.back, rig.look.y, def.z + dir.z * rig.look.back);
  } else {
    eye = new THREE.Vector3(def.x + dir.x * 1.58, 0.84 + 0.78, def.z + dir.z * 1.58);
    look = new THREE.Vector3(def.x + dir.x * 0.2, 0.84 + 0.28, def.z + dir.z * 0.2);
  }
  tableCam.profile = profile;
  tableCam.position.copy(eye);
  tableCam.basePos = eye.clone();
  tableCam.target.copy(look);
  tableCam.zoom = 1;
  camBlend = { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 };
  return true;
}

const okeyPublics = new Map(); // slot -> yalnız genel katman için ıstaka örneği (masada oturmayan izleyiciler)

/** Sunucu durumunu masanın 3D genel katmanına yansıtır: oturmayanlar (izleyiciler) için de çalışır. */
window.bcdOkeyPublicSync = (state) => {
  if (!state || !renderer) return;
  const slotId = state.slot;
  const meta = slotId && gameTableMeta[slotId];
  if (!meta || !meta.group) return;
  const live = state.phase === "play" || state.phase === "ended";
  if (live) syncTableOccupants(slotId, state);
  else clearTableOccupants(slotId);
  if (state.you != null) return; // oturan oyuncu kendi örneğiyle (okey101.js) çizer
  let inst = okeyPublics.get(slotId);
  if (!live) { if (inst) inst.detachPublic(); return; }
  if (!inst) {
    inst = createOkey101Rack({ canvas: renderer.domElement, getCamera: () => camera });
    okeyPublics.set(slotId, inst);
  }
  if (inst.publicParent() !== meta.group) inst.attachPublic(meta.group);
  inst.setPublic(state, { baseYaw: 0 });
};

window.bcdOkeyPublicStats = () => [...okeyPublics].map(([slot, inst]) => [slot, inst.stats()]);

window.bcdOkey101Rack = {
  /** 3D masa modu yalnız oyuncu masaya oturmuşken ve WebGL sahnesi hazırken vardır. */
  available: () => Boolean(tableCamActive && tableCam && camera && renderer && officeVisible()),
  mount() {
    if (!tableCamActive || !tableCam) return false;
    const meta = gameTableMeta[tableCam.slotId];
    if (!meta || !meta.group) return false;
    if (!okey101Rack) okey101Rack = createOkey101Rack({ canvas: renderer.domElement, getCamera: () => camera });
    const yaw = Math.atan2(tableCam.seatDir.x, tableCam.seatDir.z); // koltuk yönü (masa merkezinden oyuncuya)
    okey101Rack.mount(meta.group, yaw);
    return setTableCameraProfile("rack3d");
  },
  unmount() {
    if (okey101Rack) okey101Rack.unmount();
    setTableCameraProfile("default");
  },
  refit: () => setTableCameraProfile(tableCam && (tableCam.profile === "rack3d" || tableCam.profile === "opens") ? tableCam.profile : "default"),
  /** Açılan Taşlara Yaklaş / Tab: true → kuşbakışı perler, false → ıstaka arkası (yumuşak kamera geçişi). */
  focusOpens: (on) => setTableCameraProfile(on ? "opens" : "rack3d"),
  tune(values) { Object.assign(okey101Rig, values || {}); return setTableCameraProfile("rack3d"); },
  setRack: (slots, okey, evaluation) => { if (okey101Rack) okey101Rack.setRack(slots, okey, evaluation); },
  setPublic: (state, flags) => { if (okey101Rack) okey101Rack.setPublic(state, flags); },
  setCallbacks: (callbacks) => { if (okey101Rack) okey101Rack.setCallbacks(callbacks); },
  cancelDrag: () => { if (okey101Rack) okey101Rack.cancelDrag(); },
  isDragging: () => Boolean(okey101Rack && okey101Rack.dragging),
  canvasRect: () => (renderer ? renderer.domElement.getBoundingClientRect() : null),
  slotScreenPoint: (index) => (okey101Rack ? okey101Rack.slotScreenPoint(index) : null),
  pickScreenPoint: (kind) => (okey101Rack ? okey101Rack.pickScreenPoint(kind) : null),
  stats: () => (okey101Rack ? okey101Rack.stats() : null),
};

window.bcdTable3D = {
  available: () => Boolean(tableCamActive && tableCam && camera && renderer && officeVisible()),
  mount(kind) {
    if (!tableCamActive || !tableCam || (kind !== "pisti" && kind !== "tavla")) return false;
    const meta = gameTableMeta[tableCam.slotId];
    if (!meta || !meta.group) return false;
    clearGamePlay();
    if (table3dMod) table3dMod.unmount();
    if (!table3dInst[kind]) {
      const c = { canvas: renderer.domElement, getCamera: () => camera };
      table3dInst[kind] = kind === "pisti" ? createPisti3D(c) : createTavla3D(c);
    }
    table3dMod = table3dInst[kind];
    table3dKind = kind;
    table3dMod.mount(meta.group, Math.atan2(tableCam.seatDir.x, tableCam.seatDir.z));
    return setTableCameraProfile("table3d");
  },
  unmount() {
    if (table3dMod) table3dMod.unmount();
    table3dMod = null;
    table3dKind = "";
    setTableCameraProfile("default");
  },
  refit: () => setTableCameraProfile(table3dMod ? "table3d" : (tableCam && tableCam.profile === "rack3d" ? "rack3d" : "default")),
  tune(values) { Object.assign(table3dRigs[table3dKind] || {}, values || {}); return setTableCameraProfile("table3d"); },
  setState: (state) => { if (table3dMod) table3dMod.setState(state); },
  setHighlights: (targets) => { if (table3dMod && table3dMod.setHighlights) table3dMod.setHighlights(targets); },
  setCallbacks: (callbacks) => { if (table3dMod) table3dMod.setCallbacks(callbacks); },
  cancelDrag: () => { if (table3dMod) table3dMod.cancelDrag(); },
  isDragging: () => Boolean(table3dMod && table3dMod.dragging),
  canvasRect: () => (renderer ? renderer.domElement.getBoundingClientRect() : null),
  mod: () => table3dMod,
};

window.bcdSitAtGameTable = sitAtGameTable;
window.bcdLeaveGameTable = leaveGameTable;
window.bcdSetGameTableLabel = setGameTableLabel;
window.bcdOpenGameTableSetup = openGameTableSetup;
window.bcdSetLeaveTableVisible = setLeaveTableVisible;
window.bcdLockTableControls = (on) => {
  if (on) {
    held.f = held.b = held.l = held.r = false;
    if (controls) controls.enabled = false;
  }
};
window.bcdOkeyBoardOpen = () => {
  const board = document.getElementById("okey-board");
  // HUD modunda ofis/3D etkileşim açık kalsın (tam ekran modal sayılmaz)
  return Boolean(board && !board.hidden && !board.classList.contains("is-hud"));
};

// ---- 3D masa üstü oynanış ----
let playSurface = null; // { slotId, kind, group, state }
let playDrag = null;
let playHoverMesh = null;
const playRay = new THREE.Raycaster();
const playPointer = new THREE.Vector2();
const playPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.92);
const playHit = new THREE.Vector3();

function tileFaceTexture(tile, okeyHint) {
  const colorMap = { K: "#dc2626", M: "#2563eb", S: "#111827", L: "#d97706", J: "#d97706" };
  const isFake = Boolean(tile && tile.joker);
  const isReal = Boolean(tile && tile.is_okey) && !isFake;
  const faceC = isFake && okeyHint ? okeyHint.c : (tile && tile.c);
  const faceV = isFake && okeyHint ? okeyHint.v : (tile && tile.v);
  const ink = colorMap[faceC] || "#111827";
  const label = faceV == null || faceV === "" ? "?" : String(faceV);
  const tex = canvasTexture(256, 320, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.45, "#fbf7f0");
    g.addColorStop(1, "#ebe1d0");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(120,90,40,0.28)";
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = ink;
    ctx.font = "900 140px Trebuchet MS, Arial Black, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, w / 2, h * 0.38);
    // Gri çukur (dimple)
    const dx = w / 2;
    const dy = h * 0.72;
    const rg = ctx.createRadialGradient(dx - 4, dy - 4, 1, dx, dy, 22);
    rg.addColorStop(0, "#d8d4cc");
    rg.addColorStop(0.55, "#9a958c");
    rg.addColorStop(1, "#6f6a62");
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(dx, dy, 18, 0, Math.PI * 2);
    ctx.fill();
    if (isReal) {
      ctx.fillStyle = "#ea580c";
      ctx.beginPath();
      ctx.arc(w - 36, 36, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fff7ed";
      ctx.font = "700 22px Georgia, serif";
      ctx.fillText("★", w - 36, 38);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(w * 0.26, h * 0.86);
      ctx.lineTo(w * 0.74, h * 0.86);
      ctx.stroke();
    }
    if (isFake) {
      ctx.fillStyle = "#92400e";
      ctx.font = "800 22px Georgia, serif";
      ctx.fillText("OKEY", w / 2, 28);
    }
  });
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

/** Dik duran taş: değer oyuncuya bakan +Z yüzde */
function makeOkeyTileMesh(tile, okeyFace) {
  const map = tileFaceTexture(tile, okeyFace);
  const faceMat = new THREE.MeshStandardMaterial({ map, roughness: 0.32, metalness: 0.03 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xf3eee4, roughness: 0.48 });
  const backMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.5 });
  // Box materials: +x -x +y -y +z -z — sayı +Z (ön yüz)
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.105, 0.138, 0.03),
    [sideMat, sideMat, sideMat, sideMat, faceMat, backMat],
  );
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function cardFaceTexture(card) {
  const red = card && (card.s === "H" || card.s === "D");
  const suit = { S: "♠", H: "♥", D: "♦", C: "♣" }[(card && card.s) || "S"];
  const rank = { 1: "A", 11: "J", 12: "Q", 13: "K" }[(card && card.r)] || String((card && card.r) || "");
  return canvasTexture(180, 260, (ctx, w, h) => {
    if (!card || card.hidden) {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, "#1e3a8a");
      g.addColorStop(1, "#172554");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "rgba(255,255,255,0.25)";
      for (let i = 0; i < 12; i += 1) {
        ctx.strokeRect(10 + i, 10 + i, w - 20 - i * 2, h - 20 - i * 2);
      }
      return;
    }
    ctx.fillStyle = "#f8f8f8";
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "#ccc";
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = red ? "#c62828" : "#111";
    ctx.font = "700 42px Georgia, serif";
    ctx.textAlign = "left";
    ctx.fillText(rank, 14, 44);
    ctx.font = "36px Georgia, serif";
    ctx.fillText(suit, 16, 84);
    ctx.textAlign = "center";
    ctx.font = "96px Georgia, serif";
    ctx.fillText(suit, w / 2, h / 2 + 20);
  });
}

/** Masadan kalkış / oyun değişimi: 3D modüller, genel katman, oturanlar ve oyun yüzeyi sıfırlanır. */
function resetTableScene(slotId) {
  try { if (okey101Rack) okey101Rack.unmount(); } catch (_) { /* yok */ }
  try { if (table3dMod) table3dMod.unmount(); } catch (_) { /* yok */ }
  table3dMod = null;
  table3dKind = "";
  const sid = slotId || (playSurface && playSurface.slotId) || (tableCam && tableCam.slotId) || "";
  const targets = sid ? [sid] : Object.keys(gameTableMeta);
  targets.forEach((id) => {
    const inst = okeyPublics.get(id);
    if (inst) inst.detachPublic();
    clearTableOccupants(id);
  });
  clearGamePlay();
}

function clearTableOccupants(slotId) {
  const meta = slotId ? gameTableMeta[slotId] : null;
  if (!meta || !meta.occupantGroup) return;
  disposeLabelsIn(meta.occupantGroup);
  if (meta.occupantGroup.parent) meta.occupantGroup.parent.remove(meta.occupantGroup);
  meta.occupantGroup = null;
}

function clearGamePlay() {
  clearPlayHover();
  if (playSurface && playSurface.slotId) clearTableOccupants(playSurface.slotId);
  if (playSurface && playSurface.group && playSurface.group.parent) {
    disposeLabelsIn(playSurface.group);
    playSurface.group.parent.remove(playSurface.group);
  }
  playSurface = null;
  playDrag = null;
  interactiveGameMeshes = [];
}

function registerPlayMesh(mesh) {
  if (!mesh) return mesh;
  interactiveGameMeshes.push(mesh);
  return mesh;
}

function liftOkeyTile(mesh, on) {
  if (!mesh || !mesh.userData.home) return;
  mesh.position.y = mesh.userData.home.y + (on ? 0.1 : 0);
}

function gameSend(payload) {
  if (typeof window.bcdSend === "function") window.bcdSend(payload);
  else if (window.bcdOfficeSocket && window.bcdOfficeSocket.readyState === 1) {
    window.bcdOfficeSocket.send(JSON.stringify(payload));
  }
}

/** Yuvarlatılmış kutu: XZ kesiti ExtrudeGeometry + hafif bevel (Y yüksekliği). */
function createRoundedBox(w, h, d, radius = 0.06, bevel = 2) {
  const hw = Math.max(0.02, w / 2);
  const hd = Math.max(0.02, d / 2);
  const r = Math.min(Math.max(0.001, radius), hw - 0.001, hd - 0.001);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.absarc(hw - r, -hd + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hd - r);
  shape.absarc(hw - r, hd - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-hw + r, hd);
  shape.absarc(-hw + r, hd - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hd + r);
  shape.absarc(-hw + r, -hd + r, r, Math.PI, Math.PI * 1.5, false);
  const bevelSize = Math.min(r * 0.35, 0.035) * Math.min(1, bevel / 2);
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, h),
    bevelEnabled: bevel > 0,
    bevelThickness: Math.min(0.028, h * 0.18) * Math.min(1, bevel / 2),
    bevelSize,
    bevelSegments: Math.max(1, bevel | 0),
    curveSegments: 6,
  });
  geom.rotateX(-Math.PI / 2);
  // Kutu verilen y'de ortalanır (taban = y - h/2). Önceden taban y + h/2'deydi: uzun parçalar
  // (koltuk sırtları, tezgâhlar) kendi yüksekliği kadar havada duruyordu.
  geom.translate(0, -h / 2, 0);
  geom.computeVertexNormals();
  return geom;
}

// Oyun masası ve taşları eski yerleşime göre ayarlı: onlar için tabanı y + h/2'de kalan sürüm.
function createRaisedBox(w, h, d, radius, bevel) {
  const geom = createRoundedBox(w, h, d, radius, bevel);
  geom.translate(0, h, 0);
  return geom;
}

function makeBeveledBox(w, h, d, mat, radius = 0.05, bevel = 2) {
  const mesh = new THREE.Mesh(createRaisedBox(w, h, d, radius, bevel), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildOkeyRackShell(parent, woodMat, interactive) {
  // Dik ıstaka — yerel: X genişlik, Y yükseklik, +Z oyuncuya bakan yüz
  const back = addMesh(parent, new THREE.BoxGeometry(1.98, 0.42, 0.045), woodMat, 0, 0.21, -0.02, false);
  void back;
  // Yan dikmeler
  addMesh(parent, new THREE.BoxGeometry(0.055, 0.46, 0.12), woodMat, -0.99, 0.22, 0.02, false);
  addMesh(parent, new THREE.BoxGeometry(0.055, 0.46, 0.12), woodMat, 0.99, 0.22, 0.02, false);
  // Üst kenar
  addMesh(parent, new THREE.BoxGeometry(1.98, 0.04, 0.1), woodMat, 0, 0.44, 0.02, false);
  // İki raf (üst / alt sıra)
  const shelfMat = woodMat;
  addMesh(parent, new THREE.BoxGeometry(1.9, 0.028, 0.11), shelfMat, 0, 0.28, 0.045, false);
  addMesh(parent, new THREE.BoxGeometry(1.9, 0.032, 0.12), shelfMat, 0, 0.06, 0.05, false);
  // Raf dudakları (taş düşmesin)
  addMesh(parent, new THREE.BoxGeometry(1.9, 0.04, 0.018), shelfMat, 0, 0.3, 0.095, false);
  addMesh(parent, new THREE.BoxGeometry(1.9, 0.045, 0.018), shelfMat, 0, 0.085, 0.105, false);

  const slots = [];
  const wellMat = standard(0x4a3020, { roughness: 0.75 });
  for (let row = 0; row < 2; row += 1) {
    for (let col = 0; col < 15; col += 1) {
      const index = row * 15 + col;
      const x = -0.91 + col * 0.13;
      // row 0 = üst raf, row 1 = alt raf
      const y = row === 0 ? 0.355 : 0.14;
      const z = 0.055;
      slots.push({ x, y, z, index });
      const well = addMesh(parent, new THREE.BoxGeometry(0.112, 0.01, 0.09), wellMat, x, y - 0.072, z, false);
      if (interactive) {
        well.userData.kind = "okey-slot";
        well.userData.slotIndex = index;
        registerPlayMesh(well);
      }
    }
  }
  return slots;
}

function buildOkeyPlay(group, state) {
  const pub = state.public || {};
  const hand = state.hand || [];
  const okeyFace = pub.okey || null;
  const rackTiles = Array.isArray(state.rack) ? state.rack.slice(0, 30) : null;
  const woodMat = standard(0xc4a574, { roughness: 0.58 });
  const seatAngles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const you = state.you != null ? state.you : 0;
  const myYaw = seatAngles[you] || 0;

  // Dört dik ıstaka — yüz oyuncuya / koltuğa bakar
  for (let seatIndex = 0; seatIndex < 4; seatIndex += 1) {
    const yaw = seatAngles[seatIndex];
    const isYou = seatIndex === you;
    const rackG = new THREE.Group();
    const dist = isYou ? 0.95 : 1.02;
    // Masa üstü; hafif geri yaslanmış dik duruş
    rackG.position.set(Math.sin(yaw) * dist, 0.88, Math.cos(yaw) * dist);
    rackG.rotation.y = yaw + Math.PI; // +Z koltuğa / oyuncuya
    // Üst kenar masaya doğru hafif eğilsin — birinci şahıstan okunur
    rackG.rotation.x = isYou ? 0.42 : 0.28;
    if (isYou) rackG.scale.set(0.9, 0.9, 0.9);
    group.add(rackG);
    const slots = buildOkeyRackShell(rackG, woodMat, isYou);

    if (isYou) {
      const placeTileAtSlot = (tile, slot) => {
        const mesh = makeOkeyTileMesh(tile, okeyFace);
        // Istaka çocuğu — yerel dik duruş, yüz +Z
        mesh.position.set(slot.x, slot.y, slot.z);
        mesh.rotation.set(0, 0, 0);
        mesh.userData.kind = "okey-tile";
        mesh.userData.tileId = tile.id;
        mesh.userData.slotIndex = slot.index;
        mesh.userData.home = { x: slot.x, y: slot.y, z: slot.z };
        rackG.add(mesh);
        registerPlayMesh(mesh);
        return mesh;
      };
      const placed = new Set();
      for (let i = 0; i < 30; i += 1) {
        const tile = rackTiles ? rackTiles[i] : (hand[i] || null);
        if (!tile || !tile.id || placed.has(tile.id)) continue;
        placed.add(tile.id);
        const slot = slots[i];
        if (!slot) continue;
        placeTileAtSlot(tile, slot);
      }
      hand.forEach((tile) => {
        if (!tile || placed.has(tile.id)) return;
        const empty = slots.find((s) => !interactiveGameMeshes.some((m) => m.userData.kind === "okey-tile" && m.userData.slotIndex === s.index));
        const slot = empty || slots[slots.length - 1];
        placed.add(tile.id);
        placeTileAtSlot(tile, slot);
      });
    } else {
      const player = (state.players || [])[seatIndex];
      const count = player ? ((pub.hand_counts || {})[player.id] || 0) : 0;
      const show = Math.min(count, 21);
      const backMat = standard(0x1e3a8a, { roughness: 0.45 });
      for (let i = 0; i < show; i += 1) {
        const row = i < 15 ? 0 : 1;
        const col = i % 15;
        const slot = slots[row * 15 + col];
        if (!slot) continue;
        addMesh(rackG, new THREE.BoxGeometry(0.1, 0.13, 0.028), backMat, slot.x, slot.y, slot.z, false);
      }
    }
  }

  // Orta: deste, gösterge, atış / yandan alma — oyuncuya göre yönlendir
  const toLocal = (angleOffset, radius) => {
    const a = myYaw + angleOffset;
    return { x: Math.sin(a) * radius, z: Math.cos(a) * radius };
  };
  const stockPos = toLocal(0.35, 0.28);
  const stock = addMesh(group, new THREE.BoxGeometry(0.22, 0.16, 0.28), standard(0x1e3a8a, { roughness: 0.5 }), stockPos.x, 0.96, stockPos.z);
  stock.rotation.y = myYaw;
  stock.userData.kind = "okey-stock";
  registerPlayMesh(stock);

  if (pub.indicator) {
    const indPos = toLocal(-0.15, 0.12);
    const ind = makeOkeyTileMesh(pub.indicator, okeyFace);
    ind.position.set(indPos.x, 0.95, indPos.z);
    ind.rotation.y = myYaw;
    ind.userData.kind = "okey-finish";
    group.add(ind);
    registerPlayMesh(ind);
  }

  // Kendi atış yuvası (sağ ön)
  const throwPos = toLocal(-0.55, 0.42);
  const throwZone = addMesh(
    group,
    new THREE.BoxGeometry(0.42, 0.02, 0.32),
    standard(0x0b3d22, { roughness: 0.8, emissive: 0x14532d, emissiveIntensity: 0.18 }),
    throwPos.x, 0.9, throwPos.z, false,
  );
  throwZone.rotation.y = myYaw;
  throwZone.userData.kind = "okey-throw";
  registerPlayMesh(throwZone);

  // Her oyuncunun son attığı taş — kendi önünde
  for (let seatIndex = 0; seatIndex < 4; seatIndex += 1) {
    const pile = (pub.discards || {})[String(seatIndex)] || [];
    const top = pile[pile.length - 1];
    if (!top) continue;
    const yaw = seatAngles[seatIndex];
    const px = Math.sin(yaw) * 0.55;
    const pz = Math.cos(yaw) * 0.55;
    const disc = makeOkeyTileMesh(top, okeyFace);
    disc.position.set(px, 0.95, pz);
    disc.rotation.y = yaw + Math.PI;
    disc.castShadow = true;
    if (seatIndex === you) {
      disc.userData.kind = "okey-throw";
    } else {
      // Soldaki komşu = yandan alınabilir
      const seatsFilled = [];
      (state.players || []).forEach((seat, index) => { if (seat) seatsFilled.push(index); });
      const youPos = seatsFilled.indexOf(you);
      const leftSeat = seatsFilled[(youPos + 1) % Math.max(1, seatsFilled.length)];
      if (seatIndex === leftSeat) disc.userData.kind = "okey-left-discard";
    }
    group.add(disc);
    registerPlayMesh(disc);
  }
}

function buildPistiPlay(group, state) {
  const pub = state.public || {};
  (pub.floor || []).forEach((card, index) => {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.012, 0.46),
      new THREE.MeshStandardMaterial({ map: cardFaceTexture(card), roughness: 0.45 }),
    );
    mesh.position.set((index - 1.5) * 0.06, 0.9 + index * 0.01, (index % 2) * 0.04);
    mesh.rotation.y = (index - 1.5) * 0.1;
    mesh.castShadow = true;
    group.add(mesh);
  });
  addMesh(group, new THREE.BoxGeometry(0.34, 0.1, 0.48), standard(0x1e3a8a), 0.62, 0.95, -0.05);
  // Oyuncu kenarı (+Z): kameraya dönük yelpaze; alt kadrajda net
  (state.hand || []).forEach((card, index) => {
    const n = Math.max(1, (state.hand || []).length);
    const offset = index - (n - 1) / 2;
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.016, 0.6),
      new THREE.MeshStandardMaterial({ map: cardFaceTexture(card), roughness: 0.38, emissive: 0x000000, emissiveIntensity: 0 }),
    );
    const home = { x: offset * 0.28, y: 0.92, z: 0.95, rx: -0.42, ry: offset * 0.12 };
    mesh.position.set(home.x, home.y, home.z);
    mesh.rotation.x = home.rx;
    mesh.rotation.y = home.ry;
    mesh.userData.kind = "pisti-card";
    mesh.userData.cardId = card.id;
    mesh.userData.interactive = true;
    mesh.userData.action = "play_card";
    mesh.userData.index = index;
    mesh.userData.home = home;
    mesh.castShadow = true;
    group.add(mesh);
    registerPlayMesh(mesh);
  });
}

// Klasik tavla tahtası: ahşap çerçeve, düz basan üçgen hane dilimleri, ortada alçak çubuk.
// Yerleşim (beyaz bakışı): alt sıra sağdan sola 1-6 | çubuk | 7-12, üst sıra soldan sağa 13-18 | çubuk | 19-24.
const TAVLA = { halfX: 1.025, halfZ: 0.575, fieldX: 0.93, fieldZ: 0.5, bar: 0.06, ptW: 0.145, triW: 0.133, triLen: 0.42, y: 0.94, chipR: 0.062, chipT: 0.02 };

function tavlaPointX(col) {
  return col < 6 ? -TAVLA.fieldX + (col + 0.5) * TAVLA.ptW : TAVLA.bar + (col - 6 + 0.5) * TAVLA.ptW;
}

function tavlaTriangle(towardPositiveZ) {
  const shape = new THREE.Shape();
  shape.moveTo(-TAVLA.triW / 2, 0);
  shape.lineTo(TAVLA.triW / 2, 0);
  shape.lineTo(0, towardPositiveZ ? -TAVLA.triLen : TAVLA.triLen);
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2); // XY düzleminden masaya yatır; y -> -z
  return geo;
}

function buildTavlaPlay(group, state) {
  const pub = state.public || {};
  const boardArr = pub.board || Array(24).fill(0);
  const wood = standard(0x6b4226, { roughness: 0.4, metalness: 0.08 });
  const darkWood = standard(0x4d2f1a, { roughness: 0.5, metalness: 0.05 });
  const base = makeBeveledBox(TAVLA.halfX * 2, 0.08, TAVLA.halfZ * 2, wood);
  base.position.set(0, 0.9, 0);
  group.add(base);
  // Çerçeve: dört ahşap kenar (zeminden hafif yüksek, taşlar içeride kalır)
  const rail = 0.05;
  [[0, -(TAVLA.halfZ - rail / 2), TAVLA.halfX * 2, rail], [0, TAVLA.halfZ - rail / 2, TAVLA.halfX * 2, rail]].forEach(([x, z, w, d]) => {
    addMesh(group, new THREE.BoxGeometry(w, 0.05, d), darkWood, x, TAVLA.y + 0.005, z, false);
  });
  [-(TAVLA.halfX - rail / 2), TAVLA.halfX - rail / 2].forEach((x) => {
    addMesh(group, new THREE.BoxGeometry(rail, 0.05, TAVLA.halfZ * 2), darkWood, x, TAVLA.y + 0.005, 0, false);
  });
  // Yeşil çuha oyun alanı
  addMesh(group, new THREE.BoxGeometry(TAVLA.fieldX * 2, 0.004, TAVLA.fieldZ * 2 + 0.04), standard(0x2c6e49, { roughness: 0.9 }), 0, TAVLA.y - 0.0, 0, false);
  const light = standard(0xe8d9b8, { roughness: 0.5 });
  const dark = standard(0x6b1e1e, { roughness: 0.55 });
  [light, dark].forEach((mat) => { mat.side = THREE.DoubleSide; });
  const triTopGeo = tavlaTriangle(true);
  const triBotGeo = tavlaTriangle(false);
  const points = [];
  for (let i = 0; i < 12; i += 1) {
    const x = tavlaPointX(i);
    const topZ = -TAVLA.fieldZ;
    const botZ = TAVLA.fieldZ;
    const triTop = addMesh(group, triTopGeo, i % 2 ? dark : light, x, TAVLA.y + 0.003, topZ, false);
    triTop.userData.kind = "tavla-point";
    triTop.userData.point = 12 + i;
    registerPlayMesh(triTop);
    points[12 + i] = { x, z: topZ + TAVLA.chipR + 0.01, side: "top" };
    const triBot = addMesh(group, triBotGeo, i % 2 ? light : dark, x, TAVLA.y + 0.003, botZ, false);
    triBot.userData.kind = "tavla-point";
    triBot.userData.point = 11 - i;
    registerPlayMesh(triBot);
    points[11 - i] = { x, z: botZ - TAVLA.chipR - 0.01, side: "bottom" };
  }
  const youId = state.players[state.you] && state.players[state.you].id;
  const isWhite = youId === pub.white;
  const moves = pub.moves_left || [];
  const barCount = (pub.bar || {})[youId] || 0;
  boardArr.forEach((count, index) => {
    if (!count || !points[index]) return;
    const n = Math.abs(count);
    const white = count < 0;
    const mine = (isWhite && white) || (!isWhite && !white);
    for (let i = 0; i < Math.min(n, 5); i += 1) {
      const chip = addMesh(
        group,
        new THREE.CylinderGeometry(TAVLA.chipR, TAVLA.chipR, TAVLA.chipT, 28),
        standard(white ? 0xf5f0e6 : 0x1a120e, { roughness: 0.35, metalness: 0.15 }),
        points[index].x,
        TAVLA.y + TAVLA.chipT / 2 + 0.006 + i * (TAVLA.chipT + 0.002),
        points[index].z,
      );
      chip.userData.kind = "tavla-chip";
      chip.userData.point = index;
      chip.userData.mine = mine;
      if (mine && moves.length && !barCount) {
        chip.material = standard(white ? 0xf5f0e6 : 0x1a120e, { roughness: 0.35, emissive: 0x22c55e, emissiveIntensity: 0.45 });
      }
      if (mine) registerPlayMesh(chip);
    }
    if (n > 5) {
      const badge = document.createElement("div");
      badge.className = "game-table-label";
      badge.textContent = "x" + n;
      const label = new HudLabel(badge);
      label.position.set(points[index].x, TAVLA.y + 0.2, points[index].z);
      group.add(label);
    }
  });
  const diceVals = pub.dice && pub.dice.length ? pub.dice : [1, 1];
  diceVals.forEach((n, i) => {
    const die = addMesh(group, new THREE.BoxGeometry(0.09, 0.09, 0.09), standard(0xf8fafc, { emissive: 0xffffff, emissiveIntensity: 0.15 }), 0.38 + i * 0.14, TAVLA.y + 0.05, 0.02 * (i ? -1 : 1), false);
    die.userData.kind = "tavla-dice";
    registerPlayMesh(die);
    const pip = document.createElement("div");
    pip.className = "game-table-label";
    pip.textContent = String(n);
    const pipLabel = new HudLabel(pip);
    pipLabel.position.set(0.38 + i * 0.14, TAVLA.y + 0.18, 0);
    group.add(pipLabel);
  });
  const bar = addMesh(group, new THREE.BoxGeometry(TAVLA.bar * 2, 0.05, TAVLA.fieldZ * 2 + 0.06), standard(0x2a1a12), 0, TAVLA.y + 0.012, 0, false);
  bar.userData.kind = "tavla-bar";
  registerPlayMesh(bar);
}

function syncGamePlay(state, slotId) {
  const meta = gameTableMeta[slotId];
  if (!meta || !meta.group || !state) return;
  const keepTile = playSurface && playSurface.selectedTileId;
  const keepPoint = playSurface && playSurface.selectedPoint;
  clearGamePlay();
  const group = new THREE.Group();
  group.name = "play-surface";
  meta.group.add(group);
  playSurface = {
    slotId,
    kind: state.kind,
    group,
    state,
    selectedPoint: keepPoint != null ? keepPoint : null,
    selectedTileId: keepTile || null,
  };
  if (state.phase !== "play") return;
  if (state.kind === "okey101" || state.kind === "duzokey") { window.bcdOkeyPublicSync(state); return; } // masa nesneleri okey101_3d.js genel katmanında
  if (state.kind === "okey") {
    if (!state.rack3d) buildOkeyPlay(group, state); // rack3d: taşlar ortak 3D ıstakada (okey101_3d.js)
    syncTableOccupants(slotId, state);
    return;
  }
  if (state.table3d) return; // Pişti/Tavla ortak 3D masada (table3d_games.js) çizilir
  if (state.kind === "pisti") buildPistiPlay(group, state);
  else if (state.kind === "tavla") buildTavlaPlay(group, state);
}

// Okey 101 / Düz Okey: koltuk s, sandalye (4 - s) % 4'e oturur; böylece sıra bir sonraki oyuncunun sağında olur
// (sol komşunun taşı alınır, taş sağa atılır) ve 3D masa sunucudaki sıra düzeniyle birebir örtüşür.
const isEngineOkey = (kind) => kind === "okey101" || kind === "duzokey";
const chairFor = (kind, seat) => (isEngineOkey(kind) ? (4 - seat) % 4 : seat);
window.bcdChairFor = chairFor;

function syncTableOccupants(slotId, state) {
  const meta = gameTableMeta[slotId];
  if (!meta || !meta.group) return;
  clearTableOccupants(slotId);
  const og = new THREE.Group();
  og.name = "table-occupants";
  const chairs = seats.filter((seat) => seat.userData && seat.userData.gameTable === slotId);
  const palette = [0x2dd4bf, 0xf59e0b, 0x818cf8, 0xf472b6, 0x34d399];
  (state.players || []).forEach((player, seatIndex) => {
    if (!player) return;
    // Yerel oyuncu zaten founder ile oturuyor
    if (state.you != null && seatIndex === state.you && !player.bot) return;
    // Okey masalarında yalnız botlar figürle gösterilir; insanlar kendi avatarlarıyla oturur
    if (isEngineOkey(state.kind) && !player.bot) return;
    const chair = chairs.find((c) => c.userData.gameSeat === chairFor(state.kind, seatIndex));
    if (!chair) return;
    const fig = new THREE.Group();
    // Sandalye oturma noktasının biraz üstünde / içe
    fig.position.set(chair.position.x * 0.92, 0, chair.position.z * 0.92);
    fig.rotation.y = chair.rotation.y;
    const color = palette[seatIndex % palette.length];
    const body = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.15, 0.38, 6, 10),
      new THREE.MeshStandardMaterial({ color, roughness: 0.55 }),
    );
    body.position.set(0, 0.68, 0.02);
    body.castShadow = true;
    fig.add(body);
    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 12, 10),
      new THREE.MeshStandardMaterial({ color: 0xffe0bd, roughness: 0.55 }),
    );
    head.position.set(0, 1.05, 0.02);
    fig.add(head);
    const tag = document.createElement("div");
    tag.className = "game-seat-tag";
    tag.textContent = player.name || (player.bot ? "Bot" : "Oyuncu");
    const label = new HudLabel(tag);
    label.position.set(0, 1.28, 0.02);
    fig.add(label);
    og.add(fig);
  });
  meta.group.add(og);
  meta.occupantGroup = og;
}

function playOwner(object) {
  let node = object;
  while (node) {
    if (node.userData && node.userData.kind && String(node.userData.kind).startsWith("okey-")) return node;
    if (node.userData && node.userData.kind && String(node.userData.kind).startsWith("pisti-")) return node;
    if (node.userData && node.userData.kind && String(node.userData.kind).startsWith("tavla-")) return node;
    node = node.parent;
  }
  return null;
}

function setPointerFromEvent(event) {
  const canvas = renderer && renderer.domElement;
  if (!canvas) return false;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;
  playPointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  playPointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  return true;
}

function swapOkeyTiles(tileA, tileB) {
  const state = playSurface && playSurface.state;
  if (!state) return;
  const hand = (state.hand || []).map((t) => t.id);
  const from = hand.indexOf(tileA);
  const to = hand.indexOf(tileB);
  if (from < 0 || to < 0 || from === to) return;
  const tmp = hand[from];
  hand[from] = hand[to];
  hand[to] = tmp;
  gameSend({ type: "game", action: "move", table_id: state.id, step: "arrange", order: hand });
}

function handlePlayPointerDown(event) {
  if (!tableCamActive || !playSurface || !camera) return false;
  // Tam ekran 2D modal açıksa 3D etkileşim kapalı; HUD ıstaka iken masa tıklanabilir
  if (typeof window.bcdOkeyBoardOpen === "function" && window.bcdOkeyBoardOpen()) return false;
  if (!setPointerFromEvent(event)) return false;
  playRay.setFromCamera(playPointer, camera);
  const targets = interactiveGameMeshes.length ? interactiveGameMeshes : playSurface.group.children;
  const hits = playRay.intersectObjects(targets, true);
  if (!hits.length) return false;
  const owner = playOwner(hits[0].object);
  if (!owner) return false;
  const kind = owner.userData.kind;
  const state = playSurface.state;
  const tableId = state.id;
  if (kind === "okey-stock") {
    gameSend({ type: "game", action: "move", table_id: tableId, step: "draw_stock" });
    return true;
  }
  if (kind === "okey-left-discard") {
    gameSend({ type: "game", action: "move", table_id: tableId, step: "draw_discard" });
    return true;
  }
  if (kind === "okey-finish" && playSurface.selectedTileId) {
    gameSend({ type: "game", action: "move", table_id: tableId, step: "finish", tile_id: playSurface.selectedTileId });
    playSurface.selectedTileId = null;
    return true;
  }
  if (kind === "okey-throw" && playSurface.selectedTileId) {
    gameSend({ type: "game", action: "move", table_id: tableId, step: "discard", tile_id: playSurface.selectedTileId });
    playSurface.selectedTileId = null;
    return true;
  }
  if (kind === "okey-tile") {
    if (event.detail === 2) {
      gameSend({ type: "game", action: "move", table_id: tableId, step: "discard", tile_id: owner.userData.tileId });
      playSurface.selectedTileId = null;
      playDrag = null;
      return true;
    }
    playSurface.selectedTileId = owner.userData.tileId;
    if (typeof window.bcdSelectOkeyTile === "function") window.bcdSelectOkeyTile(owner.userData.tileId);
    playDrag = {
      mesh: owner,
      tileId: owner.userData.tileId,
      fromSlot: owner.userData.slotIndex,
      lifted: (owner.userData.home && owner.userData.home.y || owner.position.y) + 0.08,
    };
    owner.position.y = playDrag.lifted;
    return true;
  }
  if (kind === "pisti-card" || owner.userData.action === "play_card") {
    const start = owner.position.clone();
    const end = new THREE.Vector3(0, 0.98, 0.05);
    const t0 = performance.now();
    const fly = () => {
      const t = Math.min(1, (performance.now() - t0) / 280);
      owner.position.lerpVectors(start, end, t);
      owner.rotation.x = (owner.userData.home && owner.userData.home.rx || -0.42) * (1 - t);
      owner.rotation.y *= (1 - t);
      if (t < 1) requestAnimationFrame(fly);
    };
    fly();
    gameSend({ type: "game", action: "move", table_id: tableId, card_id: owner.userData.cardId });
    return true;
  }
  if (kind === "tavla-dice") {
    gameSend({ type: "game", action: "move", table_id: tableId, step: "roll" });
    return true;
  }
  if (kind === "tavla-chip" && owner.userData.mine) {
    playSurface.selectedPoint = owner.userData.point;
    highlightTavlaTargets();
    return true;
  }
  if (kind === "tavla-point") {
    const from = playSurface.selectedPoint;
    const barCountNow = ((state.public || {}).bar || {})[(state.players[state.you] || {}).id] || 0;
    if (barCountNow > 0) {
      gameSend({ type: "game", action: "move", table_id: tableId, step: "play", from: -1, to: owner.userData.point });
      playSurface.selectedPoint = null;
    } else if (from != null) {
      gameSend({ type: "game", action: "move", table_id: tableId, step: "play", from: from, to: owner.userData.point });
      playSurface.selectedPoint = null;
    }
    return true;
  }
  if (kind === "tavla-bar") {
    playSurface.selectedPoint = -1;
    highlightTavlaTargets();
    return true;
  }
  return true;
}

function highlightTavlaTargets() {
  if (!playSurface || playSurface.kind !== "tavla") return;
  const state = playSurface.state;
  const pub = state.public || {};
  const youId = state.players[state.you] && state.players[state.you].id;
  const isWhite = youId === pub.white;
  const from = playSurface.selectedPoint;
  const moves = pub.moves_left || [];
  const boardArr = pub.board || [];
  const bar = (pub.bar || {})[youId] || 0;
  const legal = new Set();
  if (!moves.length) return;
  if (bar > 0) {
    moves.forEach((die) => {
      const entry = isWhite ? 24 - die : die - 1;
      const target = boardArr[entry];
      if ((isWhite && target <= 1) || (!isWhite && target >= -1)) legal.add(entry);
    });
  } else if (from != null && from >= 0) {
    moves.forEach((die) => {
      const to = isWhite ? from - die : from + die;
      if (to >= 0 && to <= 23) {
        const target = boardArr[to];
        if ((isWhite && target <= 1) || (!isWhite && target >= -1)) legal.add(to);
      }
    });
  }
  playSurface.group.traverse((obj) => {
    if (obj.userData && obj.userData.kind === "tavla-point" && legal.has(obj.userData.point)) {
      obj.material = standard(0xd4af37, { emissive: 0xd4af37, emissiveIntensity: 0.55, roughness: 0.45 });
    }
  });
}

function clearPlayHover() {
  if (!playHoverMesh || !playHoverMesh.userData) return;
  const home = playHoverMesh.userData.home;
  if (home) {
    playHoverMesh.position.y = home.y;
    if (home.rx != null) playHoverMesh.rotation.x = home.rx;
  }
  if (playHoverMesh.material && playHoverMesh.material.emissive) {
    playHoverMesh.material.emissive.setHex(0x000000);
    playHoverMesh.material.emissiveIntensity = 0;
  }
  playHoverMesh = null;
}

function handlePlayHover(event) {
  if (!tableCamActive || !playSurface || !camera || playDrag) return;
  if (!setPointerFromEvent(event)) return;
  playRay.setFromCamera(playPointer, camera);
  const targets = interactiveGameMeshes.length ? interactiveGameMeshes : playSurface.group.children;
  const hits = playRay.intersectObjects(targets, true);
  const owner = hits.length ? playOwner(hits[0].object) : null;
  const card = owner && (owner.userData.kind === "pisti-card" || owner.userData.action === "play_card") ? owner : null;
  if (playHoverMesh && playHoverMesh !== card) clearPlayHover();
  if (!card || playHoverMesh === card) return;
  playHoverMesh = card;
  const home = card.userData.home;
  if (home) card.position.y = home.y + 0.08;
  if (card.material) {
    card.material.emissive = card.material.emissive || new THREE.Color(0x000000);
    card.material.emissive.setHex(0xfbbf24);
    card.material.emissiveIntensity = 0.45;
  }
}

function handlePlayPointerMove(event) {
  handlePlayHover(event);
  if (!playDrag || !camera || !playSurface) return;
  if (!setPointerFromEvent(event)) return;
  playRay.setFromCamera(playPointer, camera);
  // Istaka yüz düzlemi (dünya Y≈masa) — sürüklemeyi ebeveyn yerelinde tut
  const homeY = playDrag.mesh.userData.home ? playDrag.mesh.userData.home.y : 0.2;
  const parent = playDrag.mesh.parent;
  const worldY = parent
    ? parent.localToWorld(new THREE.Vector3(0, homeY, 0)).y
    : 0.98;
  playPlane.constant = -worldY;
  if (playRay.ray.intersectPlane(playPlane, playHit)) {
    if (!parent) return;
    const local = parent.worldToLocal(playHit.clone());
    playDrag.mesh.position.x = local.x;
    playDrag.mesh.position.z = local.z;
    playDrag.mesh.position.y = playDrag.lifted;
  }
}

function okeyRackSlotsFromState(state) {
  const slots = Array(30).fill(null);
  if (Array.isArray(state.rack)) {
    state.rack.slice(0, 30).forEach((tile, i) => { slots[i] = tile && tile.id ? tile.id : null; });
    return slots;
  }
  (state.hand || []).forEach((tile, i) => {
    if (i < 30) slots[i] = tile.id;
  });
  return slots;
}

function insertOkeySlotIds(slots, fromSlot, toSlot) {
  if (fromSlot === toSlot || fromSlot < 0 || toSlot < 0 || toSlot >= slots.length) return slots;
  const tileId = slots[fromSlot];
  if (!tileId) return slots;
  const next = slots.slice();
  next[fromSlot] = null;
  if (!next[toSlot]) {
    next[toSlot] = tileId;
    return next;
  }
  let empty = -1;
  for (let i = toSlot + 1; i < next.length; i += 1) {
    if (!next[i]) { empty = i; break; }
  }
  if (empty >= 0) {
    for (let i = empty; i > toSlot; i -= 1) next[i] = next[i - 1];
    next[toSlot] = tileId;
    return next;
  }
  for (let i = toSlot - 1; i >= 0; i -= 1) {
    if (!next[i]) { empty = i; break; }
  }
  if (empty >= 0) {
    for (let i = empty; i < toSlot; i += 1) next[i] = next[i + 1];
    next[toSlot] = tileId;
    return next;
  }
  const other = next[toSlot];
  next[toSlot] = tileId;
  next[fromSlot] = other;
  return next;
}

function handlePlayPointerUp(event) {
  if (!playDrag || !playSurface) return;
  if (!setPointerFromEvent(event)) {
    playDrag = null;
    return;
  }
  playRay.setFromCamera(playPointer, camera);
  const targets = interactiveGameMeshes.length ? interactiveGameMeshes : playSurface.group.children;
  const hits = playRay.intersectObjects(targets, true);
  const state = playSurface.state;
  const tableId = state.id;
  let dropped = false;
  for (const hit of hits) {
    const owner = playOwner(hit.object) || hit.object;
    if (!owner || !owner.userData) continue;
    if (owner === playDrag.mesh) continue;
    if (owner.userData.kind === "okey-throw") {
      gameSend({ type: "game", action: "move", table_id: tableId, step: "discard", tile_id: playDrag.tileId });
      dropped = true;
      break;
    }
    if (owner.userData.kind === "okey-finish") {
      gameSend({ type: "game", action: "move", table_id: tableId, step: "finish", tile_id: playDrag.tileId });
      dropped = true;
      break;
    }
    if (owner.userData.kind === "okey-slot" || owner.userData.kind === "okey-tile") {
      const toSlot = owner.userData.slotIndex;
      if (toSlot == null) continue;
      const fromSlot = playDrag.fromSlot != null ? playDrag.fromSlot : okeyRackSlotsFromState(state).indexOf(playDrag.tileId);
      if (fromSlot < 0) break;
      const slots = insertOkeySlotIds(okeyRackSlotsFromState(state), fromSlot, toSlot);
      if (typeof window.bcdApplyOkeyRackSlots === "function") window.bcdApplyOkeyRackSlots(slots);
      gameSend({ type: "game", action: "move", table_id: tableId, step: "arrange", slots });
      dropped = true;
      break;
    }
  }
  if (!dropped && playDrag.mesh.userData.home) {
    playDrag.mesh.position.set(playDrag.mesh.userData.home.x, playDrag.mesh.userData.home.y, playDrag.mesh.userData.home.z);
  }
  playDrag = null;
}

window.bcdSyncGamePlay = syncGamePlay;
window.bcdClearGamePlay = clearGamePlay;

function makePlant(parent, x, z) {
  const pot = addMesh(parent, new THREE.CylinderGeometry(0.16, 0.13, 0.22, 16), standard(0xc47a45, { roughness: 0.55 }), x, 0.11, z);
  pot.castShadow = true;
  const leaf = standard(0x3e8f55, { roughness: 0.6 });
  addMesh(parent, new THREE.SphereGeometry(0.22, 16, 12), leaf, x, 0.42, z);
  addMesh(parent, new THREE.SphereGeometry(0.16, 14, 10), leaf, x + 0.12, 0.58, z + 0.04);
  addMesh(parent, new THREE.SphereGeometry(0.14, 14, 10), leaf, x - 0.1, 0.56, z - 0.05);
}

function buildShell() {
  const wood = woodTexture();
  wood.wrapS = THREE.RepeatWrapping;
  wood.wrapT = THREE.RepeatWrapping;
  wood.repeat.set(7, 5);
  const floorMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(ROOM_WIDTH, ROOM_DEPTH),
    new THREE.MeshStandardMaterial({ map: wood, roughness: 0.72, metalness: 0.02 }),
  );
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.receiveShadow = true;
  floorMesh.userData.kind = "floor";
  floor = floorMesh;
  scene.add(floorMesh);

  const plaster = standard(0xd7cec1, { roughness: 0.84, metalness: 0.02 });
  const wainscot = standard(0x6d4b33, { roughness: 0.58, metalness: 0.05 });
  const thick = 0.18;
  const half = WALL_HEIGHT / 2;
  const shell = [
    [ROOM_WIDTH + thick, WALL_HEIGHT, thick, 0, half, -8.95 - thick / 2],
    [ROOM_WIDTH + thick, WALL_HEIGHT, thick, 0, half, 9 + thick / 2],
    [thick, WALL_HEIGHT, ROOM_DEPTH + thick, -11 - thick / 2, half, 0],
    [thick, WALL_HEIGHT, ROOM_DEPTH + thick, 11 + thick / 2, half, 0],
  ];
  shell.forEach(([w, h, d, x, y, z]) => {
    addMesh(scene, new THREE.BoxGeometry(w, h, d), plaster, x, y, z, false).castShadow = false;
  });
  const rail = [
    [ROOM_WIDTH - 0.4, 1.05, 0.08, 0, 0.52, -8.88],
    [ROOM_WIDTH - 0.4, 1.05, 0.08, 0, 0.52, 8.88],
    [0.08, 1.05, 4.2, -10.88, 0.52, -6.5],
    [0.08, 1.05, 4.6, -10.88, 0.52, 6.3],
    [0.08, 1.05, ROOM_DEPTH - 0.4, 10.88, 0.52, 0],
  ];
  rail.forEach(([w, h, d, x, y, z]) => {
    addMesh(scene, new THREE.BoxGeometry(w, h, d), wainscot, x, y, z, false).castShadow = false;
  });

  const ceiling = addMesh(
    scene,
    new THREE.BoxGeometry(ROOM_WIDTH, 0.14, ROOM_DEPTH),
    standard(0x23252a, { roughness: 0.7, metalness: 0.12 }),
    0,
    WALL_HEIGHT + 0.07,
    0,
    false,
  );
  ceiling.castShadow = false;
  ceiling.receiveShadow = true;
  const led = standard(0xfff6e8, { emissive: 0xfff1d6, emissiveIntensity: 1.8, roughness: 0.28 });
  ceilingLightRig = [];
  [[-6.2, -4.2], [-6.2, 3.6], [0, -0.2], [0, 5.2], [6.2, -4.2], [6.2, 3.6], [-2.4, 2.2], [3.2, -2.8]].forEach(([x, z]) => {
    // Dairesel gömme spot paneli
    const panel = addMesh(scene, new THREE.CylinderGeometry(0.42, 0.42, 0.04, 28), led, x, WALL_HEIGHT - 0.03, z, false);
    panel.castShadow = false;
    ceilingLightRig.push(panel);
    const spot = new THREE.SpotLight(0xffe0b8, 7.5, 16, 0.62, 0.55, 1);
    spot.position.set(x, WALL_HEIGHT - 0.08, z);
    spot.target.position.set(x, 0, z);
    spot.castShadow = false;
    spot.userData.baseIntensity = 7.5;
    ceilingLightRig.push(spot);
    scene.add(spot, spot.target);
  });

  const curtain = standard(0x6a3140, { roughness: 0.78, metalness: 0.02 });
  [-4.45, 4.45].forEach((x) => {
    addMesh(scene, new THREE.BoxGeometry(1.35, 3.15, 0.07), curtain, x, 2.55, -8.85, false).castShadow = false;
  });

  // Arka duvar: yeni ComWit logosu, koyu çerçeveli pano (eski tabela + yuvarlak logo kalktı).
  addWallLogo(scene, 0.2);
  const signLight = new THREE.PointLight(0xe8c99a, 2.2, 8, 1.4);
  signLight.position.set(0.2, 3.6, -7.2);
  scene.add(signLight);

}

// Dört dış köşe: duvar dibinde ayaklı lambader + yanında saksı bitkisi. Yürüme alanına taşmaz.
function buildCornerDecor(parent) {
  CORNERS.forEach(([sx, sz]) => {
    const lampX = sx * 10.35;
    const lampZ = sz * 8.35;
    makeFloorLamp(parent, lampX, lampZ);
    obstacles.push({ x: lampX, z: lampZ, r: 0.3, meeting: true });
    const plantX = sx * 9.35;
    const plantZ = sz * 8.3;
    makeBigPlant(parent, plantX, plantZ);
    obstacles.push({ x: plantX, z: plantZ, r: 0.42, meeting: true });
  });
}

// Büyük yapraklı salon bitkisi (köşeler). Yapraklar tek geometriden örneklenir.
const LEAF_GEOMETRY = new THREE.SphereGeometry(0.16, 10, 8);
function makeBigPlant(parent, x, z) {
  const pot = addMesh(parent, new THREE.CylinderGeometry(0.3, 0.24, 0.5, 18), standard(0x2a2420, { roughness: 0.6 }), x, 0.25, z);
  pot.castShadow = false;
  addMesh(parent, new THREE.CylinderGeometry(0.02, 0.025, 0.9, 6), standard(0x5b4630), x, 0.9, z, false);
  const leaf = standard(0x2f7a45, { roughness: 0.65 });
  for (let i = 0; i < 9; i += 1) {
    const a = i * 2.4;
    const h = 0.75 + (i % 3) * 0.28;
    const r = 0.16 + (i % 3) * 0.08;
    const mesh = addMesh(parent, LEAF_GEOMETRY, leaf, x + Math.cos(a) * r, h, z + Math.sin(a) * r, false);
    mesh.scale.set(1.5, 0.45, 0.8);
    mesh.rotation.y = a;
  }
}

// Şirket logosu: arka duvarda tek parça, koyu çerçeveli pano. Görselin siyah zemini panonun rengiyle aynıdır
// (koyu ceviz çerçeve + ince altın şerit), altın çizgiler hafif parlar; duvar yüzü z=-8.95'ten öne taşar, titremez.
const WALL_LOGO_URL = "/images/comwit-mark.png?v=1";
const WALL_LOGO_ASPECT = 464 / 780; // yükseklik / genişlik (CW işareti)
const WALL_LOGO_SIZE = 2.9;
const WALL_LOGO_CENTER_Y = 3.05;
const WALL_FACE_Z = -8.95;

function addWallLogo(parent, x) {
  const group = new THREE.Group();
  group.position.set(x, WALL_LOGO_CENTER_Y, WALL_FACE_Z + 0.03);
  const w = WALL_LOGO_SIZE * 1.02;
  const h = w * WALL_LOGO_ASPECT;
  // Koyu yumuşak hale: altın çizgiler açık duvarda da net görünür (sert kare pano yok).
  const haloTex = canvasTexture(256, 256, (ctx, width, height) => {
    const g = ctx.createRadialGradient(width / 2, height / 2, 10, width / 2, height / 2, width / 2);
    g.addColorStop(0, "rgba(14,9,6,0.34)");
    g.addColorStop(0.62, "rgba(14,9,6,0.22)");
    g.addColorStop(1, "rgba(18,11,7,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.4, h * 1.3), new THREE.MeshBasicMaterial({ map: haloTex, transparent: true, depthWrite: false, toneMapped: false }));
  halo.position.z = 0.004;
  group.add(halo);
  // Altın dış parıltı (eklemeli)
  const glowTex = canvasTexture(256, 256, (ctx, width, height) => {
    const g = ctx.createRadialGradient(width / 2, height / 2, 20, width / 2, height / 2, width / 2);
    g.addColorStop(0, "rgba(255,205,110,0.5)");
    g.addColorStop(1, "rgba(255,205,110,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  });
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.2, h * 1.1), new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55, toneMapped: false }));
  glow.position.z = 0.008;
  group.add(glow);
  const makeLogoMat = (extra) => new THREE.MeshBasicMaterial(Object.assign({ transparent: true, depthWrite: false, toneMapped: false }, extra));
  const shadowMat = makeLogoMat({ color: 0x000000, opacity: 0.55 });
  const logoMat = makeLogoMat({ color: 0xffffff });
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w, h), shadowMat);
  shadow.position.set(0.035, -0.035, 0.012);
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(w, h), logoMat);
  logo.position.z = 0.02;
  group.add(shadow, logo);
  // İnce pirinç resim lambası
  addMesh(group, new THREE.BoxGeometry(w * 0.62, 0.05, 0.08), standard(0xc9a227, { roughness: 0.3, metalness: 0.8, emissive: 0xffd27a, emissiveIntensity: 0.9 }), 0, h / 2 + 0.28, 0.08, false);
  const spot = new THREE.PointLight(0xffd9a0, 0.9, 6, 1.6);
  spot.position.set(0, h / 2 + 0.1, 1.1);
  group.add(spot);
  new THREE.TextureLoader().load(
    WALL_LOGO_URL,
    (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      logoMat.map = texture;
      shadowMat.map = texture;
      logoMat.needsUpdate = true;
      shadowMat.needsUpdate = true;
    },
    undefined,
    () => { group.visible = false; },
  );
  parent.add(group);
  return group;
}

function makeRug(parent, radius, color) {
  const rug = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 40),
    standard(color, { roughness: 0.92 }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.012;
  rug.receiveShadow = true;
  parent.add(rug);
}

// Masa lambası: masa üstünde (y = masa yüzeyi), ışığı masaya düşer. Ajan çalışırken parlar.
function makeDeskLamp(parent, x, y, z, color) {
  const metal = standard(0x2a241c, { metalness: 0.45, roughness: 0.38 });
  addMesh(parent, new THREE.CylinderGeometry(0.07, 0.08, 0.02, 20), metal, x, y + 0.01, z);
  const arm = addMesh(parent, new THREE.CylinderGeometry(0.012, 0.012, 0.34, 8), metal, x, y + 0.18, z);
  arm.rotation.z = 0.25;
  const shade = addMesh(
    parent,
    new THREE.ConeGeometry(0.08, 0.1, 18, 1, true),
    standard(color, { emissive: color, emissiveIntensity: 0.55, roughness: 0.35, side: THREE.DoubleSide }),
    x - 0.06,
    y + 0.36,
    z,
    false,
  );
  const light = new THREE.SpotLight(0xffc27a, 2.3, 3.2, 0.75, 0.6, 1);
  light.position.set(x - 0.06, y + 0.34, z);
  light.target.position.set(x - 0.25, y, z - 0.1);
  light.castShadow = false;
  parent.add(light, light.target);
  return { light, shade };
}

// Döner ofis koltuğu: beş kollu ayak, amortisör, oturak (y = 0.46), sırt ve kolçaklar. +z'ye bakar.
function makeSwivelChair(parent, x, z, yaw, color) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  const dark = standard(0x1b1d22, { metalness: 0.5, roughness: 0.35 });
  const fabric = standard(color, { roughness: 0.75 });
  for (let leg = 0; leg < 5; leg += 1) {
    const angle = (leg / 5) * Math.PI * 2;
    const spoke = addMesh(group, new THREE.BoxGeometry(0.04, 0.035, 0.3), dark, Math.sin(angle) * 0.14, 0.05, Math.cos(angle) * 0.14);
    spoke.rotation.y = angle;
    addMesh(group, new THREE.SphereGeometry(0.03, 10, 8), dark, Math.sin(angle) * 0.28, 0.03, Math.cos(angle) * 0.28);
  }
  addMesh(group, new THREE.CylinderGeometry(0.03, 0.035, 0.34, 12), dark, 0, 0.24, 0);
  addMesh(group, createRoundedBox(0.5, 0.08, 0.48, 0.04, 2), fabric, 0, 0.44, 0);
  // Sırt dayama oturağın arka kenarına oturur (arada boşluk yok): alt kenar = oturak üstü (0.48).
  addMesh(group, createRoundedBox(0.48, 0.46, 0.07, 0.04, 2), fabric, 0, 0.71, -0.215);
  [-1, 1].forEach((side) => {
    addMesh(group, new THREE.BoxGeometry(0.04, 0.2, 0.04), dark, side * 0.25, 0.56, -0.02);
    addMesh(group, createRoundedBox(0.06, 0.03, 0.3, 0.012, 1), dark, side * 0.25, 0.67, 0.0);
  });
  parent.add(group);
  return group;
}

// Çalışma masası: ajanın önünde (yerel +z), üstünde monitör, klavye ve masa lambası.
function makeWorkDesk(parent, cloth) {
  const top = standard(0x2c2a38, { roughness: 0.45, metalness: 0.18 });
  const frame = standard(0x1b1e28, { roughness: 0.5, metalness: 0.3 });
  const surface = 0.77;
  addMesh(parent, createRoundedBox(1.4, 0.05, 0.7, 0.02, 2), top, 0, surface - 0.025, 0.62);
  [-0.66, 0.66].forEach((lx) => addMesh(parent, new THREE.BoxGeometry(0.05, surface - 0.05, 0.62), frame, lx, (surface - 0.05) / 2, 0.62));
  addMesh(parent, new THREE.BoxGeometry(1.26, 0.28, 0.03), frame, 0, 0.5, 0.94);
  // Monitör ajana dönük (ekran yüzü -z).
  addMesh(parent, new THREE.BoxGeometry(0.2, 0.012, 0.14), frame, 0, surface + 0.006, 0.84);
  addMesh(parent, new THREE.CylinderGeometry(0.018, 0.018, 0.2, 10), frame, 0, surface + 0.1, 0.86);
  addMesh(parent, new THREE.BoxGeometry(0.66, 0.4, 0.035), frame, 0, surface + 0.36, 0.86);
  const screen = addMesh(
    parent,
    new THREE.PlaneGeometry(0.62, 0.36),
    standard(0x101828, { emissive: cloth, emissiveIntensity: 0.45, roughness: 0.3 }),
    0,
    surface + 0.36,
    0.84,
    false,
  );
  screen.rotation.y = Math.PI;
  addMesh(parent, createRoundedBox(0.44, 0.02, 0.14, 0.008, 1), standard(0x2b2f3a, { roughness: 0.6 }), -0.04, surface + 0.01, 0.44);
  addMesh(parent, createRoundedBox(0.07, 0.02, 0.1, 0.01, 1), standard(0x2b2f3a, { roughness: 0.6 }), 0.32, surface + 0.01, 0.46);
  return { lamp: makeDeskLamp(parent, -0.52, surface, 0.78, cloth), screens: [screen] };
}

// Ajan istasyonu (yerel koordinat): ajan ve döner koltuk orijinde +z'ye bakar, masa önünde,
// yuvarlak halı altında. Grup istasyonun dünya konumu ve yönüyle döndürülür; çarpışma çemberleri
// aynı yerel noktalardan dünyaya çevrilir.
const STATION_PARTS = [
  { x: 0, z: 0.0, r: 0.45 }, // ajan + koltuk
  { x: -0.4, z: 0.62, r: 0.42 }, // masa sol
  { x: 0.4, z: 0.62, r: 0.42 }, // masa sağ
];
const AGENT_SEAT_Z = 0.05;
const SEAT_REACH = 0.72;

function stationWorld(station, lx, lz) {
  const cos = Math.cos(station.yaw);
  const sin = Math.sin(station.yaw);
  return { x: station.at.x + lx * cos + lz * sin, z: station.at.z - lx * sin + lz * cos };
}

function buildStations() {
  Object.entries(STATIONS).forEach(([id, station]) => {
    const group = new THREE.Group();
    group.position.copy(station.at);
    group.rotation.y = station.yaw;
    const rug = new THREE.Group();
    rug.position.z = 0.35;
    makeRug(rug, 1.25, station.rug);
    group.add(rug);
    makeSwivelChair(group, 0, 0, 0, new THREE.Color(station.cloth).multiplyScalar(0.45).getHex());
    const desk = makeWorkDesk(group, station.cloth);
    group.userData.screens = desk.screens;
    const person = makePerson(station.cloth);
    person.position.set(0, 0, AGENT_SEAT_Z);
    person.userData.baseYaw = 0;
    person.userData.baseZ = AGENT_SEAT_Z;
    person.userData.kind = "agent";
    person.userData.agent = id;
    person.visible = agentsOn;
    group.add(person);
    scene.add(group);
    people[id] = person;
    lamps[id] = desk.lamp;
    STATION_PARTS.forEach((part) => {
      obstacles.push(Object.assign(stationWorld(station, part.x, part.z), { r: part.r, station: id }));
    });
    const room = document.querySelector('#office-floor .office-room[data-agent="' + id + '"]');
    if (room) {
      // DOM isim katmanı: CSS2D ile çift transform yok (titreme/bulanıklık engeli).
      attachNameLabel(room, person);
    }
    stationGroups[id] = { group, label: room };
  });
  applyStations();
}

// Lounge koltuk modülü: her modül ayrı oturma yeridir (E ile oturulur); çarpışma kutusu gövdeyle aynı.
function makeSofaModule(parent, x, z, yaw, fabric, frame, arms) {
  return makeSofaModuleFor(parent, x, z, yaw, fabric, frame, arms, { meeting: true });
}

// ---- Gece Lounge: L koltuk takımı, sehpa, halı, kahve barı, kitaplık, tablolar, pencereler, LED ----
// Hepsi tek grupta; oyun salonu temasında grup (oturma yerleri ve engelleriyle) kalkar.
let meetingGroup = null;
let coffeeCorner = null;
preloadCoffeeModels().catch(() => {});
preloadSofaModel().catch(() => {});
preloadBeanbagModels().catch(() => {});
preloadArcadeModel().catch(() => {});
const meetingSeats = [];
const LOUNGE_GOLD = 0xd4af37;
const LOUNGE_FOG = 0x2a221c; // sıcak, koyu derinlik sisi

function makeLoungeTable(parent, x, z) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const wood = standard(0x4a2f1d, { roughness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fb4c8, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35 });
  addMesh(group, createRoundedBox(1.4, 0.05, 0.75, 0.03, 2), glass, 0, 0.42, 0, false);
  addMesh(group, createRoundedBox(1.3, 0.06, 0.65, 0.03, 2), wood, 0, 0.14, 0);
  [[-0.6, -0.28], [0.6, -0.28], [-0.6, 0.28], [0.6, 0.28]].forEach(([lx, lz]) => {
    addMesh(group, new THREE.BoxGeometry(0.05, 0.4, 0.05), wood, lx, 0.21, lz, false);
  });
  // Kahve fincanları, dergi, küçük bitki
  const cup = standard(0xf5efe6, { roughness: 0.35 });
  [[-0.35, 0.1], [0.05, -0.18]].forEach(([cx, cz]) => {
    addMesh(group, new THREE.CylinderGeometry(0.045, 0.038, 0.08, 14), cup, cx, 0.485, cz, false);
    addMesh(group, new THREE.CylinderGeometry(0.075, 0.075, 0.008, 16), cup, cx, 0.448, cz, false);
  });
  const mag = addMesh(group, new THREE.BoxGeometry(0.3, 0.012, 0.22), standard(0x8b2635, { roughness: 0.6 }), 0.3, 0.452, 0.12, false);
  mag.rotation.y = 0.35;
  addMesh(group, new THREE.CylinderGeometry(0.06, 0.05, 0.09, 12), standard(0xc47a45), -0.05, 0.49, 0.18, false);
  addMesh(group, new THREE.SphereGeometry(0.08, 10, 8), standard(0x3e8f55), -0.05, 0.57, 0.18, false);
  parent.add(group);
  blockFrom(group, { meeting: true });
  return group;
}

function makeCoffeeBar(parent, x, z) {
  // Ön duvara yaslı kahve istasyonu: tezgâh, kahve makinesi, fincanlar, raf.
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const wood = standard(0x3a2516, { roughness: 0.5 });
  const top = standard(0x1d1a18, { roughness: 0.25, metalness: 0.2 });
  addMesh(group, createRoundedBox(2.4, 0.95, 0.6, 0.04, 2), wood, 0, 0.475, 0);
  addMesh(group, createRoundedBox(2.5, 0.05, 0.66, 0.02, 2), top, 0, 0.975, 0, false);
  const led = standard(LOUNGE_GOLD, { emissive: LOUNGE_GOLD, emissiveIntensity: 1.3 });
  addMesh(group, new THREE.BoxGeometry(2.3, 0.02, 0.02), led, 0, 0.9, -0.31, false);
  const steel = standard(0xb8bcc2, { metalness: 0.75, roughness: 0.3 });
  addMesh(group, createRoundedBox(0.42, 0.42, 0.34, 0.04, 2), steel, -0.7, 1.21, 0.05);
  addMesh(group, new THREE.BoxGeometry(0.12, 0.04, 0.1), standard(0x111111), -0.7, 1.08, -0.15, false);
  const cup = standard(0xf5efe6, { roughness: 0.35 });
  [-0.15, 0.05, 0.25, 0.45].forEach((cx) => addMesh(group, new THREE.CylinderGeometry(0.04, 0.035, 0.08, 12), cup, cx, 1.04, 0.1, false));
  // Duvar rafı + şişeler / kavanozlar
  addMesh(group, new THREE.BoxGeometry(2.0, 0.04, 0.24), wood, 0, 2.0, 0.18, false);
  [0x7c3aed, 0x0f766e, LOUNGE_GOLD, 0xb45309, 0x1d4ed8].forEach((hex, index) => {
    addMesh(group, new THREE.CylinderGeometry(0.05, 0.05, 0.22, 10), standard(hex, { roughness: 0.25, metalness: 0.2 }), -0.8 + index * 0.4, 2.13, 0.18, false);
  });
  group.rotation.y = Math.PI; // yüzü odaya (−z)
  parent.add(group);
  blockFrom(group, { meeting: true });
}

function makeBookshelf(parent, x, z, yaw) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  const wood = standard(0x3a2516, { roughness: 0.55 });
  addMesh(group, new THREE.BoxGeometry(1.8, 2.3, 0.04), wood, 0, 1.15, -0.17);
  [-0.88, 0.88].forEach((lx) => addMesh(group, new THREE.BoxGeometry(0.04, 2.3, 0.36), wood, lx, 1.15, 0, false));
  const colors = [0x8b2635, 0x1e3a5f, 0x365314, 0xb45309, 0x4c1d95, 0xd4af37, 0x0f766e];
  [0.02, 0.58, 1.14, 1.7, 2.26].forEach((y, row) => {
    addMesh(group, new THREE.BoxGeometry(1.76, 0.04, 0.34), wood, 0, y, 0, false);
    if (row === 4) return;
    let cursor = -0.8;
    for (let i = 0; cursor < 0.6; i += 1) {
      const width = 0.05 + ((i * 7 + row * 3) % 4) * 0.012;
      const height = 0.32 + ((i * 5 + row) % 3) * 0.05;
      addMesh(group, new THREE.BoxGeometry(width, height, 0.24), standard(colors[(i + row * 2) % colors.length], { roughness: 0.7 }), cursor, y + 0.02 + height / 2, 0.02, false);
      cursor += width + 0.012;
    }
  });
  parent.add(group);
  blockFrom(group, { meeting: true });
  // Tıklanınca / [E] ile kütüphane (dünya klasikleri) açılır.
  group.userData.kind = "bookshelf";
  group.userData.libraryAt = { x, z };
  libraryShelf = { x, z };
  const tag = document.createElement("div");
  tag.className = "game-table-label";
  tag.textContent = "📚 Kütüphane";
  const label = new HudLabel(tag);
  label.position.set(0, 2.55, 0);
  group.add(label);
}

let libraryShelf = null;
let libraryModule = null;
function openLibraryReader(bookId) {
  if (pointerLocked()) releaseLook();
  const load = libraryModule || (libraryModule = import("/static/modules/library.js?v=20261209-1"));
  load.then((mod) => mod.openLibrary(bookId)).catch(() => { libraryModule = null; });
}
function nearLibrary() {
  if (!libraryShelf || !founder || !meetingGroup || !meetingGroup.parent) return false;
  return Math.hypot(founder.position.x - libraryShelf.x, founder.position.z - libraryShelf.z) < 2.3;
}

function makePainting(parent, x, y, z, yaw, seed, w = 1.2, h = 0.9) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.y = yaw;
  addMesh(group, new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.04), standard(0x1a1410, { roughness: 0.4, metalness: 0.3 }), 0, 0, 0, false);
  addMesh(group, new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: abstractArtTexture(seed), roughness: 0.75 }), 0, 0, 0.022, false);
  parent.add(group);
}

function makeNightWindow(parent, x, z, map) {
  // Arka duvarda gece şehir silüeti / yıldızlı gökyüzü penceresi (ışık yaymaz, yalnız parlar).
  const group = new THREE.Group();
  group.position.set(x, 2.7, z);
  const frame = standard(0x1a1410, { roughness: 0.4, metalness: 0.4 });
  addMesh(group, new THREE.BoxGeometry(2.5, 2.5, 0.06), frame, 0, 0, 0, false);
  addMesh(group, new THREE.PlaneGeometry(2.3, 2.3), new THREE.MeshBasicMaterial({ map, toneMapped: false }), 0, 0, 0.035, false);
  addMesh(group, new THREE.BoxGeometry(0.04, 2.3, 0.04), frame, 0, 0, 0.05, false);
  addMesh(group, new THREE.BoxGeometry(2.3, 0.04, 0.04), frame, 0, 0, 0.05, false);
  parent.add(group);
}

function addCoveLights(parent) {
  // Tavan kenarında gizli altın LED şerit + düşük yoğunluklu amber dolgu ışıkları (gölgesiz).
  const led = standard(LOUNGE_GOLD, { emissive: LOUNGE_GOLD, emissiveIntensity: 1.6, roughness: 0.3 });
  const y = WALL_HEIGHT - 0.12;
  [[0, -8.82, 21.4, 0.06], [0, 8.82, 21.4, 0.06], [-10.82, 0, 0.06, 17.4], [10.82, 0, 0.06, 17.4]].forEach(([x, z, w, d]) => {
    addMesh(parent, new THREE.BoxGeometry(w, 0.04, d), led, x, y, z, false);
  });
  [[-6, -6], [6, -6], [-6, 6], [6, 6]].forEach(([x, z]) => {
    const glow = new THREE.PointLight(0xffb45a, 0.9, 9, 1.8);
    glow.position.set(x, WALL_HEIGHT - 0.5, z);
    parent.add(glow);
  });
}

function buildMeetingCorner() {
  meetingGroup = new THREE.Group();
  meetingGroup.name = "night-lounge";
  const fabric = new THREE.MeshStandardMaterial({ map: fabricTexture("#2b2236", "#ffffff12"), roughness: 0.88 });
  const frame = standard(0x1a1412, { roughness: 0.5 });
  const { x, z } = MEETING;
  // Dokulu büyük halı
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 4.2), new THREE.MeshStandardMaterial({ map: rugTexture("#3a2a1e", "#d4af37"), roughness: 0.95 }));
  rug.rotation.x = -Math.PI / 2;
  rug.position.set(x, 0.012, z + 0.1);
  rug.receiveShadow = true;
  meetingGroup.add(rug);
  // L koltuk takımı: taban (panoya bakar) + sol kol (içe bakar). Sağ taraf açık: yürüyüş yolu.
  const modules = [
    [x - 0.8, z + 1.45, Math.PI, []], [x, z + 1.45, Math.PI, []], [x + 0.8, z + 1.45, Math.PI, [-1]],
    [x - 1.95, z + 0.45, Math.PI / 2, []], [x - 1.95, z - 0.35, Math.PI / 2, [1]],
  ];
  modules.forEach(([mx, mz, yaw, arms]) => {
    meetingSeats.push(makeSofaModule(meetingGroup, mx, mz, yaw, fabric, frame, arms));
  });
  // Köşe birleşim modülü
  const corner = new THREE.Group();
  corner.position.set(x - 1.6, 0, z + 1.45);
  addMesh(corner, createRoundedBox(0.74, 0.3, 0.74, 0.05, 2), frame, 0, 0.16, 0);
  addMesh(corner, createRoundedBox(0.72, 0.14, 0.72, 0.06, 2), fabric, 0, 0.38, 0, false);
  addMesh(corner, createRoundedBox(0.74, 0.46, 0.16, 0.06, 2), fabric, 0, 0.58, 0.29, false);
  addMesh(corner, createRoundedBox(0.16, 0.46, 0.74, 0.06, 2), fabric, -0.29, 0.58, 0, false);
  meetingGroup.add(corner);
  blockFrom(corner, { meeting: true });
  makeLoungeTable(meetingGroup, x, z + 0.05);

  // Ön duvar: kahve barı; sağ duvar: kitaplık; duvarlarda tablolar; arka duvarda gece pencereleri.
  // Kahve köşesi: GLB tezgâh / makine / raf (Draco). Yüklenemezse eski sade bar yedek olarak kurulur.
  const coffeeGroup = meetingGroup;
  buildCoffeeCorner({ standard, parent: coffeeGroup, x: 0.2, wallZ: 8.85, blockFrom, obstacles }).then((corner) => {
    if (corner) {
      coffeeCorner = corner;
      obstacles.forEach((item) => { if (item.meeting && item.off === undefined && !meetingGroup.parent) item.off = true; });
    } else makeCoffeeBar(coffeeGroup, 0.2, 8.6);
  }).catch(() => makeCoffeeBar(coffeeGroup, 0.2, 8.6));
  makeBookshelf(meetingGroup, 10.7, 0, -Math.PI / 2);
  makePainting(meetingGroup, 10.86, 2.7, -4.0, -Math.PI / 2, 1);
  makePainting(meetingGroup, 10.86, 2.7, 4.0, -Math.PI / 2, 2);
  makePainting(meetingGroup, -4.5, 2.8, 8.86, Math.PI, 3, 1.4, 1.0);
  makePainting(meetingGroup, 4.9, 2.8, 8.86, Math.PI, 0, 1.4, 1.0);
  const skyline = citySkylineTexture();
  makeNightWindow(meetingGroup, -7.0, -8.88, skyline);
  makeNightWindow(meetingGroup, 7.4, -8.88, skyline);
  addCoveLights(meetingGroup);
  buildCornerDecor(meetingGroup);
  scene.add(meetingGroup);
}

// Oyun salonu temasında toplantı köşesi kalkar (oturma yerleri ve engelleri dahil).
function setMeetingCornerVisible(on) {
  if (!meetingGroup || !scene) return;
  if (on && !meetingGroup.parent) scene.add(meetingGroup);
  if (!on && meetingGroup.parent) scene.remove(meetingGroup);
  meetingSeats.forEach((seat) => {
    const index = seats.indexOf(seat);
    if (on && index < 0) seats.push(seat);
    if (!on && index >= 0) seats.splice(index, 1);
  });
  obstacles.forEach((item) => { if (item.meeting) item.off = !on; });
  indexSeats();
}

// ---- Ajan masaları ve topluluk botları ----
// BCD'nin dört ajanı yalnız ajanların açık olduğu toplulukta görünür; kapalıysa masaları da
// kalkar. Topluluğa eklenen botlar (en fazla 8) aşağıdaki yerlerde kendi masalarıyla çizilir.
const stationGroups = {};
// Bot masaları duvar diplerinde; istasyonlara, toplantı köşesine ve köşe dekoruna taşmaz.
const BOT_SLOTS = [
  { x: -5.0, z: -7.6, yaw: 0 },
  { x: 5.4, z: -7.6, yaw: 0 },
  { x: 9.4, z: -2.2, yaw: -Math.PI / 2 },
  { x: 9.4, z: 2.2, yaw: -Math.PI / 2 },
  { x: -5.0, z: 7.6, yaw: Math.PI },
  { x: -1.6, z: 7.6, yaw: Math.PI },
  { x: 2.0, z: 7.6, yaw: Math.PI },
  { x: 5.4, z: 7.6, yaw: Math.PI },
]
let botList = Array.isArray(window.officeBotList) ? window.officeBotList : [];
const botEntries = [];

function isInScene(object) {
  let node = object;
  while (node && node !== scene) node = node.parent;
  return node === scene;
}

function applyStations() {
  if (!scene) return;
  Object.values(stationGroups).forEach(({ group, label }) => {
    if (agentsOn && !group.parent) scene.add(group);
    if (!agentsOn && group.parent) scene.remove(group);
    if (label) label.style.display = agentsOn ? "" : "none";
  });
  obstacles.forEach((item) => {
    if (item.station) item.off = !agentsOn;
  });
}

function removeTrackedLabel(el) {
  if (!el) return;
  for (let i = trackedLabels.length - 1; i >= 0; i -= 1) {
    if (trackedLabels[i].element === el) trackedLabels.splice(i, 1);
  }
  el.remove();
}

/** Bir nesne ağacındaki tüm CSS2D/HUD etiket elemanlarını DOM'dan ve takip listesinden siler. */
function disposeLabelsIn(root) {
  if (!root) return;
  root.traverse((node) => {
    if (node.element instanceof Element) removeTrackedLabel(node.element);
  });
}

function clearBots() {
  botEntries.forEach((entry) => {
    if (entry.group) {
      disposeLabelsIn(entry.group);
      if (entry.group.parent) entry.group.parent.remove(entry.group);
    }
    removeTrackedLabel(entry.tag);
  });
  botEntries.length = 0;
  // Güvence: kayıt dışı kalmış (öksüz) bot etiketi DOM'da asla kalmasın.
  document.querySelectorAll(".bot-tag").forEach((el) => removeTrackedLabel(el));
  for (let index = obstacles.length - 1; index >= 0; index -= 1) {
    if (obstacles[index].bot) obstacles.splice(index, 1);
  }
}

function buildBots() {
  if (!scene) return;
  clearBots();
  botList.slice(0, BOT_SLOTS.length).forEach((bot, index) => {
    const slot = BOT_SLOTS[index];
    const color = new THREE.Color(bot.color || "#7dd3fc").getHex();
    const group = new THREE.Group();
    group.position.set(slot.x, 0, slot.z);
    group.rotation.y = slot.yaw;
    makeRug(group, 1.05, new THREE.Color(color).multiplyScalar(0.35).getHex());
    // Masa botun önünde, ekran botA dönük.
    addMesh(group, new THREE.BoxGeometry(1.3, 0.08, 0.62), standard(0x2c2a38, { roughness: 0.45, metalness: 0.2 }), 0, 0.74, 0.62);
    addMesh(group, new THREE.BoxGeometry(0.08, 0.7, 0.5), standard(0x1b1e28), -0.58, 0.35, 0.62);
    addMesh(group, new THREE.BoxGeometry(0.08, 0.7, 0.5), standard(0x1b1e28), 0.58, 0.35, 0.62);
    const monitor = addMesh(group, new THREE.BoxGeometry(0.62, 0.38, 0.04), standard(0x101828, { emissive: color, emissiveIntensity: 0.45, roughness: 0.3 }), 0, 1.08, 0.86);
    monitor.rotation.y = Math.PI;
    makeChair(group, 0, -0.05, Math.PI);
    const person = makePerson(color);
    person.position.set(0, 0, 0.05);
    person.userData.kind = "bot";
    person.userData.bot = bot.id;
    group.add(person);
    const tag = document.createElement("div");
    tag.className = "bot-tag";
    tag.dataset.botId = bot.id;
    tag.textContent = bot.name;
    if (bot.role) {
      const role = document.createElement("small");
      role.textContent = bot.role;
      tag.appendChild(role);
    }
    attachNameLabel(tag, person);
    scene.add(group);
    const world = (lx, lz) => {
      const cos = Math.cos(slot.yaw);
      const sin = Math.sin(slot.yaw);
      return { x: slot.x + lx * cos + lz * sin, z: slot.z - lx * sin + lz * cos };
    };
    obstacles.push(Object.assign(world(0, 0.05), { r: 0.42, bot: bot.id }), Object.assign(world(0, 0.62), { r: 0.72, bot: bot.id }));
    botEntries.push({ id: bot.id, group, person, tag });
  });
}

function buildWallScreen() {
  const panel = new THREE.Mesh(
    new THREE.PlaneGeometry(SCREEN_WIDTH, SCREEN_HEIGHT),
    new THREE.MeshBasicMaterial({ map: makeScreenCanvas(), toneMapped: false }),
  );
  panel.position.set(SCREEN_X, SCREEN_Y, SCREEN_Z);
  panel.rotation.y = Math.PI / 2;
  panel.userData.kind = "screen";
  screenMesh = panel;
  scene.add(panel);
  const bezel = standard(0xe8c99a, { emissive: 0xe8c99a, emissiveIntensity: 0.35, metalness: 0.4, roughness: 0.35 });
  const frame = addMesh(scene, new THREE.BoxGeometry(0.1, SCREEN_FRAME_H, SCREEN_FRAME_W), bezel, SCREEN_X - 0.08, SCREEN_Y, SCREEN_Z, false);
  const glow = new THREE.PointLight(0x9eb0ff, 2.2, 14, 1.4);
  glow.position.set(SCREEN_X + 1.1, SCREEN_Y, SCREEN_Z);
  scene.add(glow);
  wallScreenParts = [panel, frame, glow];
  setWallScreenVisible(true);
  placeWallScreen(roomThemeName === "game");
}

let wallScreenParts = [];
function setWallScreenVisible(on) {
  wallScreenParts.forEach((part) => { part.visible = on; });
  if (screenMesh) screenMesh.userData.kind = on ? "screen" : "";
}

// Oyun Odası'nda ekran, kanepenin karşısındaki boş batı duvarında durur (biraz daha alçak).
function placeWallScreen(game) {
  if (wallScreenParts.length < 3) return;
  const [panel, frame, glow] = wallScreenParts;
  const y = game ? 2.55 : SCREEN_Y;
  panel.position.set(SCREEN_X, y, SCREEN_Z);
  panel.rotation.y = Math.PI / 2;
  frame.position.set(SCREEN_X - 0.08, y, SCREEN_Z);
  glow.position.set(SCREEN_X + 1.1, y, SCREEN_Z);
}

function resize() {
  const host = document.getElementById("office-floor");
  if (!host || !renderer || !camera) return;
  const width = Math.max(host.clientWidth, 1);
  const height = Math.max(host.clientHeight, 1);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
  labels.setSize(width, height);
  if (css3d) css3d.setSize(width, height);
  paintBarCenter();
}

// Alt kontrol barı ve aksiyon rozeti sahnenin ortasına hizalanır (ekrana sabit konum).
let barCenter = "";
function paintBarCenter() {
  const host = document.getElementById("office-floor");
  if (!host) return;
  const rect = host.getBoundingClientRect();
  if (!rect.width) return;
  const z = window.bcdUiZoom ? window.bcdUiZoom() : 1;
  const value = ((rect.left + rect.width / 2) / z).toFixed(0) + "px";
  if (value === barCenter) return;
  barCenter = value;
  document.body.style.setProperty("--office-cx", value);
}

function animateCamera(position, target) {
  forceThirdCamera();
  glide = {
    from: camera.position.clone(),
    to: position.clone(),
    fromTarget: controls.target.clone(),
    toTarget: target.clone(),
    t: 0,
  };
}

function focusOffice(id) {
  if (!camera) return;
  setOfficeFollow(false);
  if (id === "home" || !STATIONS[id]) {
    showRoomReturn(false);
    animateCamera(HOME.position, HOME.target);
    return;
  }
  animateCamera(STATIONS[id].camera, STATIONS[id].look);
}

function flyOfficeOrb(fromId, toId) {
  const from = STATIONS[fromId];
  const to = STATIONS[toId];
  if (!from || !to || !orb) return;
  orb.visible = true;
  orbFlight = {
    a: from.at.clone().setY(1.35),
    b: to.at.clone().setY(1.35),
    t: 0,
  };
}

function syncOfficeScene() {
  const snapshot = window.officeSnapshot ? window.officeSnapshot() : { statuses: {} };
  Object.entries(lamps).forEach(([id, lamp]) => {
    const running = snapshot.statuses && snapshot.statuses[id] === "running";
    const goal = running ? 8.5 : 2.3;
    lamp.light.intensity += (goal - lamp.light.intensity) * 0.18;
    lamp.shade.material.emissiveIntensity = running ? 1.5 : 0.55;
  });
  paintScreen();
}

function spawnIndex(key) {
  const text = String(key || "self");
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) hash = (hash * 33 + text.charCodeAt(index)) >>> 0;
  return hash % SPAWN_POINTS.length;
}

function selfSpawnKey() {
  const who = window.officeIdentity || {};
  return who.username || who.userId || who.name || "self";
}

function freeSpawn(key) {
  const start = spawnIndex(key);
  for (let step = 0; step < SPAWN_POINTS.length; step += 1) {
    const point = SPAWN_POINTS[(start + step) % SPAWN_POINTS.length];
    const spot = clampRoom(point[0], point[1]);
    if (!hitsBlock(spot.x, spot.z)) return spot;
  }
  const fallback = SPAWN_POINTS[start];
  return clampRoom(fallback[0], fallback[1]);
}

function clampRoom(x, z) {
  return {
    x: Math.min(ROOM.maxX, Math.max(ROOM.minX, x)),
    z: Math.min(ROOM.maxZ, Math.max(ROOM.minZ, z)),
  };
}

// Karakter yarıçapı (çarpışma payı). Engeller çember ({x, z, r}) ya da mesh'in dünya
// sınırlarından üretilen eksen hizalı kutudur ({box: [minX, minZ, maxX, maxZ]}, blockFrom).
const BODY_RADIUS = 0.22;

// Pozitifse karakter engelin içine o kadar girmiştir.
function obstacleDepth(item, x, z) {
  if (item.box) {
    const [minX, minZ, maxX, maxZ] = item.box;
    const dx = Math.max(minX - x, 0, x - maxX);
    const dz = Math.max(minZ - z, 0, z - maxZ);
    if (!dx && !dz) return BODY_RADIUS + Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
    return BODY_RADIUS - Math.hypot(dx, dz);
  }
  return item.r + BODY_RADIUS - Math.hypot(x - item.x, z - item.z);
}

// Görsel mesh'in dünya sınır kutusundan (Box3) çarpışma kutusu: görünen boyutla birebir.
const blockBox = new THREE.Box3();
function blockFrom(object, tags, shrink = 0) {
  object.updateWorldMatrix(true, true);
  blockBox.setFromObject(object);
  const item = Object.assign({
    box: [blockBox.min.x + shrink, blockBox.min.z + shrink, blockBox.max.x - shrink, blockBox.max.z - shrink],
    x: (blockBox.min.x + blockBox.max.x) / 2,
    z: (blockBox.min.z + blockBox.max.z) / 2,
    r: 0,
  }, tags || {});
  obstacles.push(item);
  return item;
}

function hitsBlock(x, z) {
  const blocked = obstacles.some((item) => !item.off && obstacleDepth(item, x, z) > 0);
  if (blocked) return true;
  for (const entry of remotes.values()) {
    const dx = x - entry.group.position.x;
    const dz = z - entry.group.position.z;
    if (dx * dx + dz * dz < 0.42 * 0.42) return true;
  }
  return false;
}

// Engel çemberlerine en derin giriş miktarı; 0 ise karakter serbesttir.
function overlapDepth(x, z) {
  let depth = 0;
  obstacles.forEach((item) => {
    if (item.off) return;
    depth = Math.max(depth, obstacleDepth(item, x, z));
  });
  return depth;
}

function tryStep(x, z, nx, nz) {
  const next = clampRoom(nx, nz);
  if (!hitsBlock(next.x, next.z)) return next;
  const slideX = clampRoom(nx, z);
  if (!hitsBlock(slideX.x, slideX.z)) return slideX;
  const slideZ = clampRoom(x, nz);
  if (!hitsBlock(slideZ.x, slideZ.z)) return slideZ;
  // Karakter zaten bir engelin içindeyse (ör. sandalyeden yeni kalktıysa) engelden
  // uzaklaştıran adımlara izin verilir; güvenli mesafeye çıkınca normal çarpışma geri gelir.
  const inside = overlapDepth(x, z);
  if (inside > 0 && overlapDepth(next.x, next.z) < inside) return next;
  // Spawn sonrası ilk 0.5 sn: engelin içinde doğduysa tek tuşla serbestçe çıkılır.
  if (inside > 0 && performance.now() < spawnGraceUntil) return next;
  return null;
}

// Oturmadan önceki son serbest konum ve kalkışta kullanılacak güvenli nokta.
let previousSafePosition = null;
const SEAT_EXIT_DISTANCE = 1.1;

function rememberSafePosition() {
  if (!founder || pose === "sit") return;
  if (!hitsBlock(founder.position.x, founder.position.z)) {
    previousSafePosition = { x: founder.position.x, z: founder.position.z };
  }
}

function seatExitPoint() {
  const yaw = founder.rotation.y;
  const base = { x: founder.position.x, z: founder.position.z };
  const candidates = [0, Math.PI / 2, -Math.PI / 2].map((turn) => clampRoom(
    base.x + Math.sin(yaw + turn) * SEAT_EXIT_DISTANCE,
    base.z + Math.cos(yaw + turn) * SEAT_EXIT_DISTANCE,
  ));
  if (previousSafePosition) candidates.push(clampRoom(previousSafePosition.x, previousSafePosition.z));
  candidates.push(clampRoom(base.x - Math.sin(yaw) * SEAT_EXIT_DISTANCE, base.z - Math.cos(yaw) * SEAT_EXIT_DISTANCE));
  return candidates.find((spot) => !hitsBlock(spot.x, spot.z)) || candidates[0];
}

function dampAngle(current, target, amount) {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return current + delta * amount;
}

/** En fazla maxRad radyan yaklaş (A/D ve yürüyüş yüzü için). */
function turnToward(current, target, maxRad) {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  if (Math.abs(delta) <= maxRad) return target;
  return current + Math.sign(delta) * maxRad;
}

const TURN_SPEED = 1.6; // rad/sn — A/D ve yüz dönüşü

function showRipple(x, z) {
  if (!ripple) return;
  ripple.visible = true;
  ripple.position.set(x, 0.035, z);
  ripple.userData.life = 0;
}

function ownerOf(object) {
  let node = object;
  while (node) {
    if (node.userData && node.userData.kind) return node;
    node = node.parent;
  }
  return null;
}

function indexSeats() {
  SEAT_POSITIONS.length = 0;
  seats.forEach((group, index) => {
    group.updateWorldMatrix(true, false);
    const sit = new THREE.Vector3();
    group.getWorldPosition(sit);
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(group.getWorldQuaternion(new THREE.Quaternion()));
    const yaw = Math.atan2(forward.x, forward.z);
    const record = { id: "seat-" + index, x: sit.x, z: sit.z, yaw, occupiedBy: "" };
    SEAT_POSITIONS.push(record);
    group.userData.seatId = record.id;
  });
}

function closestSeat(x, z) {
  let best = null;
  let bestDist = Infinity;
  SEAT_POSITIONS.forEach((seat) => {
    const dist = Math.hypot(seat.x - x, seat.z - z);
    if (dist < bestDist) {
      best = seat;
      bestDist = dist;
    }
  });
  return best;
}

// Armut koltuk (lounge) oturma noktası: kendi oturduğumuz koltuk lounge ise döner.
function ownLoungeSeat() {
  if (!ownSeatId) return null;
  const seat = seats.find((item) => item.userData && item.userData.seatId === ownSeatId);
  return seat && seat.userData.lounge ? seat : null;
}

// Oturan (ya da koltuğa giden) oyuncu için o koltuğun çarpışması kapanır: karakter engelin içinde titremez.
// Kalkınca açılır ve standUp güvenli çıkış noktasını açık engele göre seçer.
function updateLoungeColliders() {
  seats.forEach((seat) => {
    const item = seat.userData && seat.userData.collider;
    if (!item) return;
    item.off = Boolean(ownSeatId) && seat.userData.seatId === ownSeatId && (pose === "sit" || Boolean(travel && travel.seat));
  });
}

function syncSeatOwners() {
  const taken = new Map();
  if ((pose === "sit" || (travel && travel.seat)) && ownSeatId) taken.set(ownSeatId, "self");
  remotes.forEach((entry) => {
    const goal = entry.goal || {};
    if (!(goal.sitting || goal.state === "sit")) return;
    const seat = closestSeat(goal.x || 0, goal.z || 0);
    if (seat && !taken.has(seat.id)) taken.set(seat.id, goal.id || "remote");
  });
  SEAT_POSITIONS.forEach((seat) => {
    seat.occupiedBy = taken.get(seat.id) || "";
  });
}

function nearestEmptySeat() {
  if (!founder) return null;
  let best = null;
  let bestDist = Infinity;
  SEAT_POSITIONS.forEach((seat) => {
    if (seat.occupiedBy && seat.occupiedBy !== "self") return;
    const dist = Math.hypot(seat.x - founder.position.x, seat.z - founder.position.z);
    if (dist < bestDist) {
      best = seat;
      bestDist = dist;
    }
  });
  return best;
}

function releaseOwnSeat() {
  ownSeatId = "";
  SEAT_POSITIONS.forEach((seat) => {
    if (seat.occupiedBy === "self") seat.occupiedBy = "";
  });
}

function standUp() {
  const wasSitting = pose === "sit";
  if (tableCamActive) {
    resetTableScene(tableCam ? tableCam.slotId : "");
    tableCamActive = false;
    tableCam = null;
    setLeaveTableVisible(false);
    setFounderFirstPerson(false);
    if (camMode === "table") {
      camMode = "third";
      charMode = "third";
      thirdGoal = null;
      if (controls) controls.enabled = true;
    }
  }
  releaseOwnSeat();
  travel = null;
  pendingRace = false;
  pose = "stand";
  updateLoungeColliders();
  refreshGameOffer();
  if (!founder) return;
  founder.position.y = 0;
  if (wasSitting) {
    const exit = seatExitPoint();
    founder.position.x = exit.x;
    founder.position.z = exit.z;
    previousSafePosition = { x: exit.x, z: exit.z };
  }
}

// ---- Oyun Odası bilgisayarları (static/minigames.js) ----
function ownPcSeat() {
  if (!ownSeatId) return null;
  const seat = seats.find((item) => item.userData && item.userData.seatId === ownSeatId);
  return seat && seat.userData.pc ? seat : null;
}

// Mini oyun masadaki çift monitörde oynanır: oyun canvas'ı iki monitöre doku olarak bölünür
// (sol yarı sol monitör, sağ yarı sağ monitör), kamera yumuşakça monitörlere odaklanır.
let monitor = null; // { group, faces, originals, textures, prevMode }
const monitorCanvas = document.createElement("canvas");

function openComputer() {
  const seat = ownPcSeat();
  if (!seat || !window.bcdMiniGames || window.bcdMiniGameOpen || !camera) return;
  const group = seat.userData.pcGroup;
  const faces = (group && group.userData.faces) || [];
  if (!faces.length) return;
  if (pointerLocked()) releaseLook();
  resetHeldKeys();
  travel = null;
  const base = new THREE.CanvasTexture(monitorCanvas);
  base.colorSpace = THREE.SRGBColorSpace;
  const textures = faces.map((face, index) => {
    const tex = base.clone();
    tex.repeat.set(0.5, 1);
    tex.offset.set(index * 0.5, 0);
    return tex;
  });
  const originals = faces.map((face) => face.material);
  faces.forEach((face, index) => { face.material = new THREE.MeshBasicMaterial({ map: textures[index], toneMapped: false }); });
  const position = group.localToWorld(new THREE.Vector3(0, 1.38, 1.3));
  const target = group.localToWorld(new THREE.Vector3(0, 1.12, -0.17));
  monitor = { group, faces, originals, textures, prevMode: camMode === "monitor" ? "third" : camMode, position, target };
  glide = null;
  followFounder = false;
  if (controls) controls.enabled = false;
  setFounderFirstPerson(true);
  // Kamera karakterin başının arkasında; gövde görüşü kapatmasın diye karakter gizlenir.
  if (founder) founder.visible = false;
  seat.visible = false; // koltuk sırtı da kameranın önünde kalır
  monitor.seat = seat;
  camMode = "monitor";
  camBlend = { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 };
  document.body.classList.add("is-monitor-mode");
  let sentAt = 0;
  const desk = group.userData.desk;
  window.bcdMiniGames.open({
    canvas: monitorCanvas,
    onFrame: () => {
      textures.forEach((tex) => { tex.needsUpdate = true; });
      // Odadakilere canlı yayın: ~16 kare/sn, yalnız bu masanın kimliğiyle.
      const now = performance.now();
      if (now - sentAt >= 60 && typeof window.onOfficePcGame === "function") {
        sentAt = now;
        window.onOfficePcGame({ desk, scene: currentScene(), view: window.bcdMiniGames.snapshot() });
      }
    },
    onClose: closeMonitor,
    onStand: () => { standUp(); paintActionPill(); },
    onRecord: announceRecord,
  });
  paintCameraHud();
  paintActionPill();
}

// Atari makinesi: oyun tek (kare) CRT ekranda oynanır; motorun 2048x560 tuvalinin sol yarısı (oyun / menü) üstte,
// sağ yarısı (skor / bilgi) altta olacak şekilde 640x700 tuvale kopyalanır. Kamera ekrana yaklaşır.
const arcadeCanvas = document.createElement("canvas");
arcadeCanvas.width = 640;
arcadeCanvas.height = 700;

// Rekor duyurusu: oda sohbetine "<Oyun>'da N puana ulaştı!" (yoksa bildirim).
function announceRecord(record) {
  if (!record) return;
  const text = "🏆 " + record.name + "'da " + Number(record.score).toLocaleString("tr-TR") + " puana ulaştı!";
  if (typeof window.bcdRoomSay === "function") window.bcdRoomSay(text);
  else if (window.bcdToast) window.bcdToast(text, "success");
}

function openArcade() {
  if (!window.bcdMiniGames || window.bcdMiniGameOpen || !camera || !founder) return;
  const machine = nearestArcade(arcadeMachines, founder.position.x, founder.position.z);
  if (!machine || !machine.screen) return;
  if (pointerLocked()) releaseLook();
  resetHeldKeys();
  travel = null;
  const tex = new THREE.CanvasTexture(arcadeCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // atari ekran UV'leri v=0 üstte
  const face = machine.screen;
  const originals = [face.material];
  face.material = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const group = machine.group;
  const position = group.localToWorld(new THREE.Vector3(0, ARCADE_SCREEN.y + 0.02, ARCADE_SCREEN.front + 1.05));
  const target = group.localToWorld(new THREE.Vector3(0, ARCADE_SCREEN.y, ARCADE_SCREEN.front));
  monitor = { group, faces: [face], originals, textures: [tex], prevMode: camMode === "monitor" ? "third" : camMode, position, target, arcade: true };
  glide = null;
  followFounder = false;
  if (controls) controls.enabled = false;
  setFounderFirstPerson(true);
  if (founder) founder.visible = false;
  camMode = "monitor";
  camBlend = { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 };
  document.body.classList.add("is-monitor-mode");
  const ctx = arcadeCanvas.getContext("2d");
  let sentAt = 0;
  const desk = group.userData.desk;
  window.bcdMiniGames.open({
    canvas: monitorCanvas,
    game: machine.game,
    onFrame: () => {
      ctx.drawImage(monitorCanvas, 0, 0, 1024, 560, 0, 0, 640, 350);
      ctx.drawImage(monitorCanvas, 1024, 0, 1024, 560, 0, 350, 640, 350);
      tex.needsUpdate = true;
      // Odadakilere canlı yayın (~16 kare/sn): makinenin ekranında herkes görür.
      const now = performance.now();
      if (now - sentAt >= 60 && typeof window.onOfficePcGame === "function") {
        sentAt = now;
        window.onOfficePcGame({ desk, scene: currentScene(), view: window.bcdMiniGames.snapshot() });
      }
    },
    onClose: closeMonitor,
    onStand: () => paintActionPill(),
    onRecord: announceRecord,
  });
  paintCameraHud();
  paintActionPill();
}


// Konsol rafının üstündeki duvar TV'si: bekleme ekranı + yarış. userData.desk = 13 (yayın kimliği).
function consoleIdleTexture() {
  return canvasTexture(1024, 560, (ctx, width, height) => {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, "#1b0b2e");
    g.addColorStop(1, "#06060d");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "rgba(251,113,133,0.9)";
    ctx.beginPath();
    ctx.moveTo(0, height * 0.72); ctx.lineTo(width, height * 0.6); ctx.lineTo(width, height); ctx.lineTo(0, height);
    ctx.fill();
    ctx.fillStyle = "#2a2540";
    ctx.beginPath();
    ctx.moveTo(width * 0.46, height * 0.6); ctx.lineTo(width * 0.54, height * 0.6); ctx.lineTo(width * 0.9, height); ctx.lineTo(width * 0.1, height);
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = "#fb7185";
    ctx.font = "900 92px Inter, 'Segoe UI', sans-serif";
    ctx.fillText("BCD RACING", width / 2, 180);
    ctx.fillStyle = "#e9d5ff";
    ctx.font = "600 34px Inter, 'Segoe UI', sans-serif";
    ctx.fillText("4 pist · 4 araba · nitro · rakipler", width / 2, 238);
    ctx.fillStyle = "#fde68a";
    ctx.font = "800 40px Inter, 'Segoe UI', sans-serif";
    ctx.fillText("[E] ile yarışa başla", width / 2, 330);
  });
}

function makeConsoleTv(parent, x) {
  const group = new THREE.Group();
  group.position.set(x, 0, 8.78);
  group.rotation.y = Math.PI;
  const bezel = standard(0x0c0a12, { roughness: 0.4, metalness: 0.3 });
  addMesh(group, new THREE.BoxGeometry(3.12, 1.8, 0.08), bezel, 0, 1.95, 0.02, false);
  const idle = new THREE.MeshBasicMaterial({ map: consoleIdleTexture(), toneMapped: false });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2.96, 1.64), idle);
  screen.position.set(0, 1.95, 0.065);
  group.add(screen);
  addMesh(group, new THREE.BoxGeometry(3.12, 0.02, 0.02), standard(0xfb7185, { emissive: 0xfb7185, emissiveIntensity: 1.4 }), 0, 1.03, 0.05, false);
  const glow = new THREE.PointLight(0xfb7185, 0.9, 5, 1.6);
  glow.position.set(0, 1.9, 1.1);
  group.add(glow);
  group.userData.kind = "console";
  group.userData.desk = 13;
  const tag = document.createElement("div");
  tag.className = "game-table-label";
  tag.textContent = "🏎️ BCD Racing";
  const label = new HudLabel(tag);
  label.position.set(0, 3.25, 0.3);
  group.add(label);
  parent.add(group);
  consoleTv = { group, screen };
}

function nearConsole() {
  if (!consoleTv || !founder || !gameRoomGroup || !gameRoomGroup.parent) return false;
  return Math.hypot(founder.position.x - CONSOLE_X, founder.position.z - CONSOLE_Z) < 3.8;
}

const consoleCanvas = document.createElement("canvas");
consoleCanvas.width = 1024;
consoleCanvas.height = 560;

function openConsole() {
  if (!window.bcdMiniGames || window.bcdMiniGameOpen || !camera || !founder || !consoleTv) return;
  if (pointerLocked()) releaseLook();
  resetHeldKeys();
  travel = null;
  const tex = new THREE.CanvasTexture(consoleCanvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const face = consoleTv.screen;
  const originals = [face.material];
  face.material = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
  const group = consoleTv.group;
  const position = group.localToWorld(new THREE.Vector3(0, 1.75, 2.75));
  const target = group.localToWorld(new THREE.Vector3(0, 1.95, 0.065));
  monitor = { group, faces: [face], originals, textures: [tex], prevMode: camMode === "monitor" ? "third" : camMode, position, target, arcade: true };
  glide = null;
  followFounder = false;
  if (controls) controls.enabled = false;
  setFounderFirstPerson(true);
  if (founder) founder.visible = false;
  camMode = "monitor";
  camBlend = { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 };
  document.body.classList.add("is-monitor-mode");
  const ctx = consoleCanvas.getContext("2d");
  let sentAt = 0;
  window.bcdMiniGames.open({
    canvas: monitorCanvas,
    game: "racing",
    onFrame: () => {
      ctx.drawImage(monitorCanvas, 0, 0, 1024, 560, 0, 0, 1024, 560);
      tex.needsUpdate = true;
      const now = performance.now();
      if (now - sentAt >= 60 && typeof window.onOfficePcGame === "function") {
        sentAt = now;
        window.onOfficePcGame({ desk: 13, scene: currentScene(), view: window.bcdMiniGames.snapshot() });
      }
    },
    onClose: closeMonitor,
    onStand: () => paintActionPill(),
    onRecord: announceRecord,
  });
  paintCameraHud();
  paintActionPill();
}

let lastMonitorClose = 0;
function closeMonitor() {
  const job = monitor;
  monitor = null;
  lastMonitorClose = performance.now();
  if (job && typeof window.onOfficePcGame === "function") window.onOfficePcGame({ desk: job.group.userData.desk, scene: currentScene(), view: null });
  document.body.classList.remove("is-monitor-mode");
  if (founder) founder.visible = true;
  if (job && job.seat) job.seat.visible = true;
  resetHeldKeys();
  if (job) {
    job.faces.forEach((face, index) => {
      if (face.material && face.material.dispose) face.material.dispose();
      face.material = job.originals[index];
    });
    job.textures.forEach((tex) => tex.dispose());
    // Kamera eski görüş moduna yumuşakça döner.
    if (camMode === "monitor") {
      camMode = "monitor-exit";
      setCameraMode(job.prevMode && job.prevMode !== "table" ? job.prevMode : "third");
    }
  }
  paintCameraHud();
  paintActionPill();
}

// ---- Başkasının oyununu izleme: masadaki monitörler yayını kendi dokusunda çizer ----
const spectated = new Map(); // masa -> { canvas, textures, originals, faces, peer, at }
function stopSpectate(desk) {
  const entry = spectated.get(desk);
  if (!entry) return;
  spectated.delete(desk);
  entry.faces.forEach((face, index) => {
    if (face.material && face.material.dispose) face.material.dispose();
    face.material = entry.originals[index];
  });
  entry.textures.forEach((tex) => tex.dispose());
}
function spectate(payload) {
  const desk = Number(payload && payload.desk);
  const arcade = arcadeMachines.find((item) => item.group.userData.desk === desk);
  const tv = consoleTv && consoleTv.group.userData.desk === desk ? consoleTv : null;
  const group = arcade ? arcade.group : tv ? tv.group : pcGroups.find((item) => item.userData.desk === desk);
  if (!group || !window.bcdMiniGames) return;
  // Kendi oynadığımız masa/makine ya da farklı sahne: çizilmez.
  if ((monitor && monitor.group === group) || (payload.scene || "default") !== currentScene()) return;
  if (!payload.view) {
    stopSpectate(desk);
    return;
  }
  let entry = spectated.get(desk);
  if (!entry) {
    const canvas = document.createElement("canvas");
    if (tv) {
      // Konsol TV'si: motor tuvalinin sol yarısı (oyun) ekranda görünür.
      const shown = document.createElement("canvas");
      shown.width = 1024;
      shown.height = 560;
      const tex = new THREE.CanvasTexture(shown);
      tex.colorSpace = THREE.SRGBColorSpace;
      const originals = [tv.screen.material];
      tv.screen.material = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      entry = { canvas, shown, textures: [tex], originals, faces: [tv.screen], tv: true };
    } else if (arcade) {
      // Atari: tek kare ekran; motor tuvalinin sol yarısı üstte, sağ yarısı altta (openArcade ile aynı düzen).
      if (!arcade.screen) return;
      const shown = document.createElement("canvas");
      shown.width = 640;
      shown.height = 700;
      const tex = new THREE.CanvasTexture(shown);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = false;
      const originals = [arcade.screen.material];
      arcade.screen.material = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
      entry = { canvas, shown, textures: [tex], originals, faces: [arcade.screen] };
    } else {
      const base = new THREE.CanvasTexture(canvas);
      base.colorSpace = THREE.SRGBColorSpace;
      const faces = group.userData.faces;
      const textures = faces.map((face, index) => {
        const tex = base.clone();
        tex.repeat.set(0.5, 1);
        tex.offset.set(index * 0.5, 0);
        return tex;
      });
      const originals = faces.map((face) => face.material);
      faces.forEach((face, index) => { face.material = new THREE.MeshBasicMaterial({ map: textures[index], toneMapped: false }); });
      entry = { canvas, textures, originals, faces };
    }
    spectated.set(desk, entry);
  }
  entry.peer = payload.id;
  entry.at = performance.now();
  window.bcdMiniGames.renderRemote(entry.canvas, payload.view);
  if (entry.shown) {
    const sc = entry.shown.getContext("2d");
    if (entry.tv) {
      sc.drawImage(entry.canvas, 0, 0, 1024, 560, 0, 0, 1024, 560);
    } else {
      sc.drawImage(entry.canvas, 0, 0, 1024, 560, 0, 0, 640, 350);
      sc.drawImage(entry.canvas, 1024, 0, 1024, 560, 0, 350, 640, 350);
    }
  }
  entry.textures.forEach((tex) => { tex.needsUpdate = true; });
}
window.officePcGame = spectate;
// Yayın kesilirse (oyuncu ayrıldı / bağlantı koptu) monitör 3 sn sonra bekleme ekranına döner.
window.setInterval(() => {
  const now = performance.now();
  spectated.forEach((entry, desk) => { if (now - entry.at > 3000) stopSpectate(desk); });
}, 1000);

// ---- Bağlamsal aksiyon rozeti: aynı anda tek ipucu (öncelik sırasıyla) ----
let actionPill = null;
let actionKey = "";
function nearSeat() {
  if (!founder || pose === "sit" || !SEAT_POSITIONS.length) return null;
  let found = null;
  SEAT_POSITIONS.forEach((seat) => {
    if (seat.occupiedBy && seat.occupiedBy !== "self") return;
    if (Math.hypot(seat.x - founder.position.x, seat.z - founder.position.z) < 1.6) found = seat;
  });
  return found;
}
function actionState() {
  if (!officeVisible() || tableCamActive || camMode === "free") return "";
  if (window.bcdMiniGameOpen) return "monitor";
  if (pose === "sit" && ownPcSeat()) return "pc";
  if (pose === "sit" && ownLoungeSeat()) return "lounge";
  if (pose === "sit") return "sit";
  if (nearSeat()) return "near";
  if (coffeeCorner && founder && meetingGroup && meetingGroup.parent && coffeeCorner.near(founder.position.x, founder.position.z)) return "coffee";
  if (nearConsole()) return "console";
  if (founder && gameRoomGroup && gameRoomGroup.parent && nearestArcade(arcadeMachines, founder.position.x, founder.position.z)) return "arcade";
  if (nearLibrary()) return "library";
  return "";
}
function paintActionPill() {
  const state = actionState();
  if (state === actionKey && (actionPill || !state)) return;
  actionKey = state;
  if (!actionPill) {
    actionPill = document.createElement("div");
    actionPill.className = "action-pill";
    actionPill.setAttribute("role", "status");
    (document.getElementById("office-floor") || document.body).appendChild(actionPill);
  }
  actionPill.hidden = !state;
  if (!state) return;
  const chip = (key, label, handler) => {
    const node = document.createElement(handler ? "button" : "span");
    node.className = "action-pill-item";
    if (handler) {
      node.type = "button";
      node.addEventListener("click", handler);
    }
    const kbd = document.createElement("kbd");
    kbd.textContent = key;
    node.append(kbd, document.createTextNode(" " + label));
    return node;
  };
  const items = {
    monitor: [chip("ESC", "Kapat", () => window.bcdMiniGames && window.bcdMiniGames.close(false))],
    pc: [chip("F", "Bilgisayarı Kullan", openComputer), chip("E", "Kalk", () => toggleSit())],
    sit: [chip("E", "Kalk", () => toggleSit())],
    lounge: [chip("E", "Yarış Oyna", () => openConsole()), chip("ESC", "Kalk", () => standUp())],
    near: [chip("E", "Otur", () => toggleSit())],
    coffee: [chip("E", "Kahve Al", () => takeCoffee())],
    console: [chip("E", "Yarış Oyna", () => startRace())],
    arcade: [chip("E", "Atari Oyna", () => openArcade())],
    library: [chip("E", "Kitap Oku", () => openLibraryReader())],
  }[state];
  actionPill.replaceChildren(...items);
}

function takeCoffee() {
  if (!coffeeCorner || !founder || pose === "sit") return;
  coffeeCorner.brew(founder);
  playAvatarOnce(founder, "Interact");
}

function toggleSit() {
  if (!founder || !officeVisible()) return;
  if (!SEAT_POSITIONS.length) indexSeats();
  if (pose === "sit" || (travel && travel.seat)) {
    standUp();
    return;
  }
  syncSeatOwners();
  const seat = nearestEmptySeat();
  if (!seat) return;
  ownSeatId = seat.id;
  seat.occupiedBy = "self";
  const spot = clampRoom(seat.x + Math.sin(seat.yaw) * 0.05, seat.z + Math.cos(seat.yaw) * 0.05);
  travel = { x: spot.x, z: spot.z, meet: null, seat: { x: seat.x, z: seat.z, yaw: seat.yaw } };
  pose = "walk";
  updateLoungeColliders();
  showRipple(spot.x, spot.z);
}

// TV'nin önündeki en yakın boş armut koltuğa oturur; oturunca yarışı açar (pendingRace). Boş koltuk yoksa false.
let pendingRace = false;
function sitOnFreeLounge() {
  if (!founder || !officeVisible()) return false;
  if (!SEAT_POSITIONS.length) indexSeats();
  syncSeatOwners();
  const loungeIds = new Set(seats.filter((item) => item.userData && item.userData.lounge).map((item) => item.userData.seatId));
  let best = null;
  let bestDist = Infinity;
  SEAT_POSITIONS.forEach((seat) => {
    if (!loungeIds.has(seat.id) || (seat.occupiedBy && seat.occupiedBy !== "self")) return;
    const dist = Math.hypot(seat.x - founder.position.x, seat.z - founder.position.z);
    if (dist < bestDist) {
      best = seat;
      bestDist = dist;
    }
  });
  if (!best) return false;
  if (pose === "sit" || ownSeatId) standUp();
  ownSeatId = best.id;
  best.occupiedBy = "self";
  const spot = clampRoom(best.x + Math.sin(best.yaw) * 0.05, best.z + Math.cos(best.yaw) * 0.05);
  travel = { x: spot.x, z: spot.z, meet: null, seat: { x: best.x, z: best.z, yaw: best.yaw } };
  pose = "walk";
  pendingRace = true;
  updateLoungeColliders();
  showRipple(spot.x, spot.z);
  return true;
}

// Yarış: koltukta oturuyorsak hemen, değilsek önce boş armut koltuğa oturup; koltuk yoksa ayakta açılır.
function startRace() {
  if (pose === "sit" && ownLoungeSeat()) openConsole();
  else if (!sitOnFreeLounge()) openConsole();
}

function walkTo(point) {
  if (pose === "sit" || ownSeatId) standUp();
  releaseOwnSeat();
  const spot = clampRoom(point.x, point.z);
  travel = { x: spot.x, z: spot.z, meet: null, seat: null };
  pose = "walk";
  if (founder) founder.position.y = 0;
  showRipple(spot.x, spot.z);
}

function sitOn(group) {
  const sit = new THREE.Vector3();
  const forward = new THREE.Vector3(0, 0, 1);
  group.updateWorldMatrix(true, false);
  group.getWorldPosition(sit);
  forward.applyQuaternion(group.getWorldQuaternion(new THREE.Quaternion()));
  const yaw = Math.atan2(forward.x, forward.z);
  if (!SEAT_POSITIONS.length) indexSeats();
  ownSeatId = group.userData.seatId || "";
  const spot = clampRoom(sit.x + Math.sin(yaw) * 0.72, sit.z + Math.cos(yaw) * 0.72);
  travel = {
    x: spot.x,
    z: spot.z,
    meet: null,
    seat: { x: sit.x, z: sit.z, yaw },
  };
  pose = "walk";
  showRipple(travel.x, travel.z);
}

function frameMeeting(agentId, stand) {
  const agentPos = new THREE.Vector3();
  people[agentId].getWorldPosition(agentPos);
  const mid = stand.clone().lerp(agentPos, 0.5);
  mid.y = 1.15;
  const cam = mid.clone();
  cam.x += 1.8;
  cam.y = 2.7;
  cam.z += 2.6;
  animateCamera(cam, mid);
}

function meetOfficeAgent(agentId) {
  const person = people[agentId];
  if (!person || !founder) return;
  setOfficeFollow(false);
  const agentPos = new THREE.Vector3();
  person.getWorldPosition(agentPos);
  const dir = new THREE.Vector3(0, 0, 0.6).sub(agentPos);
  dir.y = 0;
  if (dir.length() < 0.2) dir.set(0, 0, 1);
  dir.normalize();
  let spot = clampRoom(agentPos.x + dir.x * 1.05, agentPos.z + dir.z * 1.05);
  for (let step = 0; step < 8 && hitsBlock(spot.x, spot.z); step += 1) {
    spot = clampRoom(spot.x + dir.x * 0.18, spot.z + dir.z * 0.18);
  }
  releaseOwnSeat();
  travel = { x: spot.x, z: spot.z, meet: agentId, seat: null };
  pose = "walk";
  showRipple(spot.x, spot.z);
  frameMeeting(agentId, new THREE.Vector3(spot.x, 0, spot.z));
}

function finishTravel() {
  const job = travel;
  travel = null;
  if (!founder || !job) return;
  if (job.seat) {
    rememberSafePosition();
    founder.position.set(job.seat.x, 0, job.seat.z);
    founder.rotation.y = job.seat.yaw;
    pose = "sit";
    refreshGameOffer();
    if (pendingRace) {
      pendingRace = false;
      if (ownLoungeSeat()) openConsole();
    }
    return;
  }
  if (job.meet && people[job.meet]) {
    const face = new THREE.Vector3();
    people[job.meet].getWorldPosition(face);
    founder.rotation.y = Math.atan2(face.x - founder.position.x, face.z - founder.position.z);
  }
  pose = "stand";
}

function poseFounder(time, moving) {
  paintActionPill();
  paintBarCenter();
  founder.position.y = 0;
  updateLoungeColliders();
  animateAvatar(founder, pose === "sit" ? (ownLoungeSeat() ? "lounge" : "sit") : moving ? "walk" : "idle", time);
}

function moveFounder(dx, dz, dt, steer = false) {
  const length = Math.hypot(dx, dz) || 1;
  const step = Math.min(1.85 * controlSettings.moveSpeed * dt, Math.hypot(dx, dz));
  const nx = founder.position.x + (dx / length) * step;
  const nz = founder.position.z + (dz / length) * step;
  const next = tryStep(founder.position.x, founder.position.z, nx, nz);
  if (!next) return 0;
  const moved = Math.hypot(next.x - founder.position.x, next.z - founder.position.z);
  if (moved > 0.0001) {
    const face = Math.atan2(next.x - founder.position.x, next.z - founder.position.z);
    // Doğrudan hareket yönüne akıcı dönüş (üstel yumuşatma, ~0.15 sn'de oturur); kameradan bağımsız.
    if (!steer) founder.rotation.y = dampAngle(founder.rotation.y, face, 1 - Math.exp(-dt / 0.045));
    founder.position.x = next.x;
    founder.position.z = next.z;
  }
  return moved;
}

// Fare yönelimi: imleç kilitliyken (3. ve 1. şahıs) karakter yüzünü kameranın baktığı yöne çevirir.
// İstisnalar: orta tuş / Alt ile serbest bakış, otururken, tıkla-yürü yolculuğu.
function mouseSteering() {
  if (!founder || orbitHold || pose === "sit" || travel) return false;
  if (camMode === "first") return true;
  return camMode === "third" && pointerLocked();
}

function officeVisible() {
  const view = document.getElementById("view-office");
  return Boolean(view && !view.classList.contains("hidden"));
}

function updateFounder(time, reduced, dt) {
  if (!founder || !officeVisible()) return;
  if (tableCamActive || (typeof window.bcdOkeyBoardOpen === "function" && window.bcdOkeyBoardOpen())) {
    held.f = held.b = held.l = held.r = false;
    travel = null;
    poseFounder(time, false);
    publishPose();
    return;
  }
  const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  const keyMove = !typing && camMode !== "free" && (held.f || held.b || held.l || held.r);
  let moving = false;
  if (keyMove) {
    if (pose === "sit" || ownSeatId) standUp();
    travel = null;
    pose = "walk";
    founder.position.y = 0;
    // "Hareketi azalt" (prefers-reduced-motion) açıkken adım 0.35 sn sayılıyordu: karakter ~40 m/sn ile uçuyordu.
    // Yürüme hızı hiçbir zaman animasyon tercihine bağlı değildir; yalnız gerçek kare süresi kullanılır.
    const stepDt = Math.min(dt, 0.05);
    // Kameraya göre hareket: W ileri (kameranın baktığı yön), S geri, A sola, D sağa.
    // 3. şahısta kamera karakterin camYaw yönünde durur; bakış yönü bunun tersidir.
    const yaw = camMode === "first" ? viewYaw : viewYaw + Math.PI;
    const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const right = new THREE.Vector3(-Math.cos(yaw), 0, Math.sin(yaw));
    const wish = new THREE.Vector3();
    if (held.f) wish.add(forward);
    if (held.b) wish.sub(forward);
    if (held.r) wish.add(right);
    if (held.l) wish.sub(right);
    if (wish.lengthSq() > 0) {
      // Çaprazda hız artmasın: yön vektörü birim uzunlukta.
      wish.normalize();
      // Fare yönelimi açıkken gövde kameraya bakar (strafe / geri yürüme dönmez); orbit sırasında eski davranış.
      moving = moveFounder(wish.x, wish.z, stepDt, mouseSteering()) > 0.0001;
    }
  } else if (travel) {
    const dx = travel.x - founder.position.x;
    const dz = travel.z - founder.position.z;
    const dist = Math.hypot(dx, dz);
    // Oturma yerine giderken koltuğun çarpışma çemberine varınca yerleşilir (koltuğun önünde
    // kayarak takılı kalmaz); koltuk engeli + karakter payı ≈ 0.6 m.
    if (dist < 0.12 || (travel.seat && dist < SEAT_REACH)) {
      finishTravel();
    } else {
      const moved = moveFounder(dx, dz, dt);
      moving = moved > 0.0001;
      const left = Math.hypot(travel.x - founder.position.x, travel.z - founder.position.z);
      if (!moving) {
        if ((travel.seat && left < 0.9) || left < 0.45) finishTravel();
        else {
          travel = null;
          pose = "stand";
        }
      }
    }
  }
  if (ripple && ripple.visible) {
    ripple.userData.life += reduced ? 1 : dt;
    const life = ripple.userData.life;
    ripple.scale.setScalar(1 + life * 2.4);
    ripple.material.opacity = Math.max(0, 0.9 - life * 1.4);
    if (life > 0.7) ripple.visible = false;
  }
  poseFounder(time, moving);
  publishPose();
  updateSitRings(time);
}

// ---- Kamera modları ----
// third = Takip · first = 1. Şahıs · free = Serbest · table = masa üstü
const CAMERA_LABELS = { third: "Takip Kamerası", first: "1. Şahıs", free: "Serbest Kamera", table: "Masa Üstü" };
const CAMERA_CYCLE = ["third", "first", "free"];
let camMode = "third";
let charMode = "third";
/** Tüm bakış modlarında ortak yaw/pitch (PointerLock + sürükleme). */
let camYaw = 0;
let camPitch = 0.28;
// camYaw / camPitch = HEDEF açılar (fare girdisi); viewYaw / viewPitch = kare hızından bağımsız
// üstel sönümle (damp) hedefe yaklaşan anlık açılar. Kamera, yön ve karakter dönüşü anlık açıları kullanır.
let viewYaw = 0;
let viewPitch = 0.28;
const LOOK_DAMP = 16; // λ: 14–18 arası ipeksi, 60 ve 144 Hz'de aynı his
const BODY_DAMP = 16; // gövde dönüşü λ
const CAM_POS_DAMP = 20; // kamera konumu / bakış noktası λ
let orbitHold = false; // orta tuş / Alt basılı: yalnız kamera döner, karakter sabit kalır
function snapView() {
  viewYaw = camYaw;
  viewPitch = camPitch;
}
const freePos = new THREE.Vector3();
const freeHeld = { up: false, down: false };
let camBlend = null;
let savedOrbit = null;
let thirdGoal = null;
let followLookDragging = false;
let lookGestureActive = false;
const FOLLOW_LERP = 0.14;
const ORBIT_DIST = 3.0;
// Sağ omuz üstü takip kamerası: sağa kaydırma, baş/omuz yüksekliği, bakış noktasının öne ofseti.
const SHOULDER_OFFSET = 0.5;
let SHOULDER_HEIGHT = 1.7;
const SHOULDER_LOOK_AHEAD = 2.2;
const CAM_WALL_MARGIN = 0.3;
// 3. şahıs yakınlaştırma (fare tekerleği) sınırları.
const ORBIT_MIN = 1.8;
const ORBIT_MAX = 7.5;
let orbitDist = ORBIT_DIST;
// Dikey bakış sınırları: kamera zemine girmesin, baş aşağı dönmesin.
const PITCH_LIMITS = { third: [-0.611, 1.134], first: [-1.2, 1.2], free: [-1.45, 1.45] };
const followFocus = new THREE.Vector3();
const followDesired = new THREE.Vector3();
const rigPos = new THREE.Vector3();
const rigQuat = new THREE.Quaternion();
const rigEuler = new THREE.Euler(0, 0, 0, "YXZ");
const rigMatrix = new THREE.Matrix4();

function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(target.isContentEditable);
}

function lookQuaternion(yaw, pitch, out) {
  rigEuler.set(pitch, yaw + Math.PI, 0, "YXZ");
  return out.setFromEuler(rigEuler);
}

function eyePosition(out) {
  founder.userData.avatar.head.getWorldPosition(out);
  out.y += founder.userData.avatar.glb ? 0.13 : 0.03;
  out.x += Math.sin(viewYaw) * 0.13;
  out.z += Math.cos(viewYaw) * 0.13;
  return out;
}

function followCameraPose(outPos, outTarget) {
  // Sağ omuz üstü: pivot = baş/omuz hizası + kamera sağına ~0.52 m; kamera pivotun arkasında (camYaw orbit),
  // bakış noktası gövdenin hafif sağında ve ilerisinde → karakter ekranın solunda kalır.
  const hipY = pose === "sit" ? 0.35 : 0;
  const sy = Math.sin(viewYaw);
  const cy = Math.cos(viewYaw);
  const rightX = cy;
  const rightZ = -sy; // kameranın sağ vektörü (yatay)
  const px = THREE.MathUtils.clamp(founder.position.x + rightX * SHOULDER_OFFSET, ROOM.minX + CAM_WALL_MARGIN, ROOM.maxX - CAM_WALL_MARGIN);
  const pz = THREE.MathUtils.clamp(founder.position.z + rightZ * SHOULDER_OFFSET, ROOM.minZ + CAM_WALL_MARGIN, ROOM.maxZ - CAM_WALL_MARGIN);
  const py = founder.position.y + hipY + SHOULDER_HEIGHT;
  outTarget.set(px - sy * SHOULDER_LOOK_AHEAD, py - 0.25, pz - cy * SHOULDER_LOOK_AHEAD);
  const pitch = THREE.MathUtils.clamp(viewPitch, PITCH_LIMITS.third[0], PITCH_LIMITS.third[1]);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  let dx = sy * cp * orbitDist;
  const dy = sp * orbitDist;
  let dz = cy * cp * orbitDist;
  // Duvar çarpışma sınırı: kamera ışını pivottan duvara çarparsa mesafe kısalır (duvarın arkasına geçmez).
  let t = 1;
  const limit = (delta, origin, min, max) => {
    if (delta > 1e-6) t = Math.min(t, (max - CAM_WALL_MARGIN - origin) / delta);
    else if (delta < -1e-6) t = Math.min(t, (min + CAM_WALL_MARGIN - origin) / delta);
  };
  limit(dx, px, ROOM.minX, ROOM.maxX);
  limit(dz, pz, ROOM.minZ, ROOM.maxZ);
  // Zemin / tavan: kamera yere veya tavana gömülmez.
  if (dy < -1e-6) t = Math.min(t, (0.25 - py) / dy);
  else if (dy > 1e-6) t = Math.min(t, (WALL_HEIGHT - 0.25 - py) / dy);
  t = THREE.MathUtils.clamp(t, 0.18, 1);
  dx *= t;
  dz *= t;
  outPos.set(px + dx, py + dy * t, pz + dz);
  return { position: outPos, target: outTarget };
}

function behindFounder() {
  followCameraPose(followDesired, followFocus);
  return { position: followDesired.clone(), target: followFocus.clone() };
}

function setFounderFirstPerson(on) {
  if (!founder) return;
  // 1. şahısta baş, saç ve kulaklık görüşü kapatmasın diye gizlenir.
  hideHead(founder, on);
  if (founderLabel) founderLabel.classList.toggle("is-first-person", on);
}

function setCameraMode(next, options = {}) {
  if (!camera || !controls || !founder || next === camMode) return;
  if (tableCamActive && next !== "table") {
    tableCamActive = false;
    tableCam = null;
    setLeaveTableVisible(false);
  }
  const prev = camMode;
  if (prev === "third") savedOrbit = { position: camera.position.clone(), target: controls.target.clone() };
  if (next === "first") {
    // Orbit azimutundan bakış yönüne: karakter yüzü
    camYaw = founder.rotation.y;
    camPitch = THREE.MathUtils.clamp(camPitch * 0.35, -0.35, 0.2);
    snapView();
    charMode = "first";
  }
  if (next === "third") {
    lookOptOut = false;
    charMode = "third";
    // Bakıştan arkaya orbit: kamera karakterin arkasında başlasın (mevcut yaw korunur mümkünse)
    if (prev === "first") camYaw = founder.rotation.y + Math.PI;
    else if (prev === "free") {
      /* camYaw zaten bakış azimutu — orbit için aynı */
    } else if (prev !== "third") {
      camYaw = founder.rotation.y + Math.PI;
      camPitch = 0.28;
    }
    snapView();
    thirdGoal = behindFounder();
    followFounder = true;
  }
  if (next === "free") {
    const dir = camera.getWorldDirection(new THREE.Vector3());
    freePos.copy(camera.position);
    camYaw = Math.atan2(dir.x, dir.z);
    camPitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    snapView();
    freeHeld.up = false;
    freeHeld.down = false;
    followFounder = false;
  }
  glide = null;
  if (next !== "third") followFounder = false;
  camMode = next;
  controls.enabled = false;
  setFounderFirstPerson(next === "first" || next === "table");
  // Bakış modları arasında PointerLock sürsün; yalnız masa / çıkışta bırak
  if (next === "table") releaseLook();
  camBlend = options.instant ? null : { fromPos: camera.position.clone(), fromQuat: camera.quaternion.clone(), t: 0 };
  if (!camBlend) finishCameraBlend();
  paintCameraHud();
  syncCameraModeToggle();
}

function forceThirdCamera() {
  if (camMode === "third" && !camBlend) return;
  camMode = "third";
  charMode = "third";
  followFounder = true;
  camBlend = null;
  setFounderFirstPerson(false);
  releaseLook();
  if (controls) controls.enabled = false;
  paintCameraHud();
  syncCameraModeToggle();
}

function cycleCameraMode() {
  if (tableCamActive || camMode === "table" || camMode === "monitor") return;
  const idx = CAMERA_CYCLE.indexOf(camMode);
  const next = CAMERA_CYCLE[(idx < 0 ? 0 : idx + 1) % CAMERA_CYCLE.length];
  setCameraMode(next);
}

function toggleFirstPerson() {
  if (camMode === "first") setCameraMode("third");
  else if (camMode === "free") setCameraMode(charMode === "first" ? "first" : "first");
  else setCameraMode("first");
}

function toggleFreeCam() {
  setCameraMode(camMode === "free" ? charMode : "free");
}

// ---- Masada serbest bakış (sağ tık sürükle / Q-E / oklar; C = ıstakaya dön) ----
const TABLE_LOOK_YAW = THREE.MathUtils.degToRad(110);
const TABLE_LOOK_PITCH_MIN = THREE.MathUtils.degToRad(-45);
const TABLE_LOOK_PITCH_MAX = THREE.MathUtils.degToRad(60);
const tableLookKeys = { l: false, r: false, u: false, d: false };
let tableLookDrag = null;
let tableLookTick = 0;
const _lookYawQ = new THREE.Quaternion();
const _lookPitchQ = new THREE.Quaternion();
const _AXIS_Y = new THREE.Vector3(0, 1, 0);
const _AXIS_X = new THREE.Vector3(1, 0, 0);

function nudgeTableLook(dyaw, dpitch) {
  if (!tableCam || !tableCam.look) return;
  const l = tableCam.look;
  l.ty = THREE.MathUtils.clamp(l.ty + dyaw, -TABLE_LOOK_YAW, TABLE_LOOK_YAW);
  l.tp = THREE.MathUtils.clamp(l.tp + dpitch, TABLE_LOOK_PITCH_MIN, TABLE_LOOK_PITCH_MAX);
}

function recenterTableLook() {
  if (!tableCam || !tableCam.look) return;
  tableCam.look.ty = 0;
  tableCam.look.tp = 0; // lerp ile yumuşakça ıstakaya döner
}

function applyTableLook(outQuat) {
  const l = tableCam && tableCam.look;
  if (!l) return;
  const now = performance.now();
  const dt = Math.min(0.05, tableLookTick ? (now - tableLookTick) / 1000 : 0.016);
  tableLookTick = now;
  const k = tableLookKeys;
  if (k.l || k.r || k.u || k.d) nudgeTableLook(((k.l ? 1 : 0) - (k.r ? 1 : 0)) * 1.4 * dt, ((k.u ? 1 : 0) - (k.d ? 1 : 0)) * 1.0 * dt);
  const a = 1 - Math.exp(-12 * dt);
  l.yaw += (l.ty - l.yaw) * a;
  l.pitch += (l.tp - l.pitch) * a;
  if (Math.abs(l.yaw) < 1e-4 && Math.abs(l.pitch) < 1e-4) return;
  _lookYawQ.setFromAxisAngle(_AXIS_Y, l.yaw);
  _lookPitchQ.setFromAxisAngle(_AXIS_X, l.pitch);
  outQuat.premultiply(_lookYawQ).multiply(_lookPitchQ);
}

window.addEventListener("keydown", (event) => {
  if (!tableCamActive || !tableCam || !officeVisible() || event.metaKey || event.ctrlKey || event.altKey) return;
  if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
  const map = { KeyQ: "l", ArrowLeft: "l", KeyE: "r", ArrowRight: "r", ArrowUp: "u", ArrowDown: "d" };
  if (event.code === "KeyC") { recenterTableLook(); event.preventDefault(); return; }
  const key = map[event.code];
  if (!key) return;
  tableLookKeys[key] = true;
  event.preventDefault();
}, true);
window.addEventListener("keyup", (event) => {
  const map = { KeyQ: "l", ArrowLeft: "l", KeyE: "r", ArrowRight: "r", ArrowUp: "u", ArrowDown: "d" };
  if (map[event.code]) tableLookKeys[map[event.code]] = false;
});
window.addEventListener("blur", () => { tableLookKeys.l = tableLookKeys.r = tableLookKeys.u = tableLookKeys.d = false; tableLookDrag = null; });
window.addEventListener("pointermove", (event) => {
  if (!tableLookDrag || !tableCamActive) return;
  const dx = event.clientX - tableLookDrag.x;
  const dy = event.clientY - tableLookDrag.y;
  tableLookDrag.x = event.clientX;
  tableLookDrag.y = event.clientY;
  nudgeTableLook(-dx * 0.0045, -dy * 0.0045);
});
window.addEventListener("pointerup", (event) => {
  if (tableLookDrag && event.button === 2) tableLookDrag = null;
});

function cameraGoal(outPos, outQuat) {
  if (camMode === "monitor" && monitor) {
    outPos.copy(monitor.position);
    rigMatrix.lookAt(monitor.position, monitor.target, camera.up);
    outQuat.setFromRotationMatrix(rigMatrix);
    return;
  }
  if (camMode === "table" && tableCam) {
    const zoom = Math.min(1.35, Math.max(0.72, tableCam.zoom || 1));
    const base = tableCam.basePos || tableCam.position;
    outPos.lerpVectors(tableCam.target, base, zoom);
    tableCam.position.copy(outPos);
    rigMatrix.lookAt(outPos, tableCam.target, camera.up);
    outQuat.setFromRotationMatrix(rigMatrix);
    applyTableLook(outQuat);
    return;
  }
  if (camMode === "first") {
    eyePosition(outPos);
    lookQuaternion(viewYaw, viewPitch, outQuat);
    return;
  }
  if (camMode === "free") {
    outPos.copy(freePos);
    lookQuaternion(viewYaw, viewPitch, outQuat);
    return;
  }
  followCameraPose(followDesired, followFocus);
  const goal = thirdGoal || { position: followDesired, target: followFocus };
  outPos.copy(goal.position);
  rigMatrix.lookAt(goal.position, goal.target, camera.up);
  outQuat.setFromRotationMatrix(rigMatrix);
}

function finishCameraBlend() {
  camBlend = null;
  if (camMode === "table") return;
  if (camMode === "monitor") {
    cameraGoal(rigPos, rigQuat);
    camera.position.copy(rigPos);
    camera.quaternion.copy(rigQuat);
    return;
  }
  if (camMode === "first" || camMode === "free") {
    cameraGoal(rigPos, rigQuat);
    camera.position.copy(rigPos);
    camera.quaternion.copy(rigQuat);
    return;
  }
  if (camMode !== "third") return;
  const goal = thirdGoal || behindFounder();
  camera.position.copy(goal.position);
  controls.target.copy(goal.target);
  controls.enabled = false;
  rigMatrix.lookAt(goal.position, goal.target, camera.up);
  camera.quaternion.setFromRotationMatrix(rigMatrix);
}

function moveFreeCam(dt) {
  const speed = 4.2 * controlSettings.moveSpeed * dt;
  const pitch = THREE.MathUtils.clamp(camPitch, -1.45, 1.45);
  const forward = new THREE.Vector3(
    Math.sin(camYaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(camYaw) * Math.cos(pitch),
  );
  const right = new THREE.Vector3(-Math.cos(camYaw), 0, Math.sin(camYaw));
  const wish = new THREE.Vector3();
  if (held.f) wish.add(forward);
  if (held.b) wish.sub(forward);
  if (held.r) wish.add(right);
  if (held.l) wish.sub(right);
  if (freeHeld.up) wish.y += 1;
  if (freeHeld.down) wish.y -= 1;
  if (wish.lengthSq() > 0) freePos.addScaledVector(wish.normalize(), speed);
  freePos.x = THREE.MathUtils.clamp(freePos.x, -10.6, 10.6);
  freePos.y = THREE.MathUtils.clamp(freePos.y, 0.35, WALL_HEIGHT - 0.3);
  freePos.z = THREE.MathUtils.clamp(freePos.z, -8.7, 8.7);
}

function updateCameraRig(dt, reduced) {
  consumeLook(dt);
  if (camMode === "free") moveFreeCam(Math.min(dt, 0.05));
  // Hedef açılardan anlık açılara kare hızından bağımsız sönümleme.
  const lookK = reduced ? 1 : 1 - Math.exp(-LOOK_DAMP * Math.min(dt, 0.1));
  viewYaw += wrapAngle(camYaw - viewYaw) * lookK;
  viewPitch += (camPitch - viewPitch) * lookK;
  if (camMode === "first" && founder && travel) {
    camYaw = dampAngle(camYaw, founder.rotation.y, 0.12);
  }
  if (founder && mouseSteering()) {
    // Gövde, kameranın baktığı yöne akıcı döner (3. şahısta bakış = kamera azimutunun tersi).
    const face = camMode === "first" ? viewYaw : viewYaw + Math.PI;
    founder.rotation.y = dampAngle(founder.rotation.y, face, reduced ? 1 : 1 - Math.exp(-BODY_DAMP * Math.min(dt, 0.1)));
  }
  if (camBlend) {
    cameraGoal(rigPos, rigQuat);
    camBlend.t = Math.min(1, camBlend.t + (reduced ? 1 : dt / 0.45));
    const eased = camBlend.t * camBlend.t * (3 - 2 * camBlend.t);
    camera.position.lerpVectors(camBlend.fromPos, rigPos, eased);
    camera.quaternion.slerpQuaternions(camBlend.fromQuat, rigQuat, eased);
    if (camBlend.t >= 1) finishCameraBlend();
    return;
  }
  if (camMode === "third" && founder && !glide) {
    // Fare bırakılınca / yürürken zorla arkaya dönme yok — camYaw/camPitch kalır
    followCameraPose(followDesired, followFocus);
    // Konum ve bakış noktası delta tabanlı damp: yürürken / dönerken titreme yok.
    const blend = reduced ? 1 : 1 - Math.exp(-CAM_POS_DAMP * Math.min(dt, 0.1));
    camera.position.lerp(followDesired, blend);
    controls.target.lerp(followFocus, blend);
    rigMatrix.lookAt(camera.position, controls.target, camera.up);
    rigQuat.setFromRotationMatrix(rigMatrix);
    camera.quaternion.copy(rigQuat);
    clampCameraInside();
    return;
  }
  cameraGoal(rigPos, rigQuat);
  camera.position.copy(rigPos);
  camera.quaternion.copy(rigQuat);
}

function ensureCameraHud() {
  const host = document.getElementById("office-floor");
  if (!host || document.getElementById("camera-hud")) return;
  const hud = document.createElement("div");
  hud.id = "camera-hud";
  hud.className = "camera-hud";
  hud.setAttribute("aria-live", "polite");
  host.appendChild(hud);
  paintCameraHud();
}

function hint(key, text) {
  const row = document.createElement("span");
  row.className = "camera-hud-hint";
  const kbd = document.createElement("kbd");
  kbd.textContent = key;
  row.append(kbd, document.createTextNode(" " + text));
  return row;
}

function syncCameraModeToggle() {
  const btn = document.getElementById("camera-mode-toggle");
  if (!btn) return;
  const atTable = camMode === "table" || tableCamActive;
  btn.hidden = atTable;
  btn.textContent = CAMERA_LABELS[camMode] || "Takip Kamerası";
  btn.setAttribute("aria-pressed", camMode === "third" ? "true" : "false");
  btn.dataset.mode = camMode === "third" ? "follow" : camMode;
  btn.classList.toggle("is-follow", camMode === "third");
  btn.classList.toggle("is-first", camMode === "first");
  btn.classList.toggle("is-free", camMode === "free");
}

function toggleFollowFreeCam() {
  cycleCameraMode();
}

function paintCameraHud() {
  const hud = document.getElementById("camera-hud");
  if (!hud) return;
  const open = hud.classList.contains("is-open");
  hud.dataset.mode = camMode === "third" ? "follow" : camMode;
  const mkBtn = (id, cls, text, title, handler) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = id;
    btn.className = "hud-btn " + cls;
    btn.textContent = text;
    if (title) { btn.title = title; btn.setAttribute("aria-label", title); }
    btn.addEventListener("click", (event) => { event.preventDefault(); event.stopPropagation(); handler(); });
    return btn;
  };
  const exit = mkBtn("camera-hud-exit", "hud-exit", "← Odadan Çık", "3D odadan çık", () => {
    const real = document.getElementById("office-exit");
    if (real) real.click();
  });
  const short = { third: "Takip", first: "1. Şahıs", free: "Serbest", table: "Masa Üstü" }[camMode] || "Takip";
  const mode = mkBtn("camera-hud-toggle", "hud-mode", "Kamera: " + short + " (V)", "Kamera modunu değiştir (V)", () => cycleCameraMode());
  if (camMode === "table") {
    hud.replaceChildren(exit, mode);
    mode.disabled = true;
    paintLookVeil();
    syncCameraModeToggle();
    return;
  }
  const help = mkBtn("camera-hud-help", "hud-help", "?", "Kısayollar", () => {
    hud.classList.toggle("is-open");
    help.setAttribute("aria-expanded", hud.classList.contains("is-open") ? "true" : "false");
  });
  help.setAttribute("aria-expanded", open ? "true" : "false");
  // Yalnız gerçekten çalışan kısayollar listelenir.
  const rows = [hint("V", "Kamera modu"), hint("Fare", camMode === "third" ? "Kilitli: etrafa bak (L / ESC bırak)" : "Sürükle: etrafa bak")];
  if (camMode === "free") rows.push(hint("WASD", "Baktığın yöne uç"), hint("Q / E", "Alçal / Yüksel"), hint("Tekerlek", "İleri / geri"));
  else {
    rows.push(hint("WASD", "Yürü"), hint("E", "Otur / Kalk"), hint("F", "Bilgisayarı kullan"));
    if (camMode === "third") rows.push(hint("Tekerlek", "Yakınlaş / uzaklaş"));
  }
  if (lookModeActive()) rows.push(pointerLocked() ? hint("L / ESC", "Fareyi bırak") : hint("L", "Fareyi kilitle"));
  rows.push(hint("ESC", "Ekranı kapat"));
  const vol = document.createElement("label");
  vol.className = "camera-hud-hint camera-hud-vol";
  vol.append(document.createTextNode("Ses"));
  const slider = document.createElement("input");
  slider.type = "range";
  slider.min = "0";
  slider.max = "100";
  slider.value = String(audio.volume);
  slider.setAttribute("aria-label", "Oda sesi");
  slider.addEventListener("input", () => {
    const volume = Number(slider.value) || 0;
    setAudio({ volume, muted: volume === 0, blocked: false });
  });
  vol.append(slider);
  const pop = document.createElement("div");
  pop.className = "camera-hud-pop";
  pop.setAttribute("role", "tooltip");
  pop.append(...rows, vol);
  hud.replaceChildren(exit, mode, help, pop);
  paintLookVeil();
  syncCameraModeToggle();
}

// ---- Kontrol ayarları (localStorage) ----
const CONTROL_KEY = "bcd-3d-controls";
const CONTROL_DEFAULTS = { sensitivity: 1, moveSpeed: 1, invertY: false };
const controlSettings = { ...CONTROL_DEFAULTS };

function loadControlSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(CONTROL_KEY) || "{}");
    if (Number.isFinite(saved.sensitivity)) controlSettings.sensitivity = THREE.MathUtils.clamp(saved.sensitivity, 0.2, 3);
    if (Number.isFinite(saved.moveSpeed)) controlSettings.moveSpeed = THREE.MathUtils.clamp(saved.moveSpeed, 0.5, 2);
    controlSettings.invertY = Boolean(saved.invertY);
  } catch (error) {
    Object.assign(controlSettings, CONTROL_DEFAULTS);
  }
}

function saveControlSettings() {
  try { localStorage.setItem(CONTROL_KEY, JSON.stringify(controlSettings)); } catch (error) { /* depolama kapalı */ }
}

loadControlSettings();

// Fare kilidinde bazı tarayıcı/sürücülerde tek olayda devasa movementX/Y sıçramaları gelir; bunlar
// elenir, kalanlar kare başına birikip yumuşatılarak uygulanır (hızlı çevirmede kontrolsüz fırlama yok).
const LOOK_SPIKE_PX = 400; // tek olayda bundan büyük hareket = sensör sıçraması, yok sayılır
const LOOK_EVENT_CLAMP = 120; // tek olayda en fazla bu kadar piksel
const LOOK_FRAME_MAX_RAD = 0.2; // bir karede en fazla ~11° dönüş
let lookAccX = 0;
let lookAccY = 0;

function queueLook(dx, dy) {
  if (Math.abs(dx) > LOOK_SPIKE_PX || Math.abs(dy) > LOOK_SPIKE_PX) return;
  lookAccX += THREE.MathUtils.clamp(dx, -LOOK_EVENT_CLAMP, LOOK_EVENT_CLAMP);
  lookAccY += THREE.MathUtils.clamp(dy, -LOOK_EVENT_CLAMP, LOOK_EVENT_CLAMP);
}

function consumeLook(dt) {
  if (!lookAccX && !lookAccY) return;
  if (camMode === "table" || !pointerLocked()) { lookAccX = lookAccY = 0; return; }
  let ax = lookAccX;
  let ay = lookAccY;
  const maxPx = LOOK_FRAME_MAX_RAD / Math.max(0.0001, controlSettings.sensitivity * 0.0024);
  ax = THREE.MathUtils.clamp(ax, -maxPx, maxPx);
  ay = THREE.MathUtils.clamp(ay, -maxPx, maxPx);
  lookAccX -= ax;
  lookAccY -= ay;
  if (Math.abs(lookAccX) < 0.05) lookAccX = 0;
  if (Math.abs(lookAccY) < 0.05) lookAccY = 0;
  applyLook(ax, ay, 0.0024);
}

function applyLook(dx, dy, scale) {
  if (camMode === "table") return;
  const sens = controlSettings.sensitivity * scale;
  // Takip kamerasında dikey eksen varsayılan olarak ters (fareyi yukarı = kamera aşağı); ayardaki "Y ters" bunu geri çevirir.
  const flipY = camMode === "third" ? !controlSettings.invertY : controlSettings.invertY;
  const vertical = (flipY ? -dy : dy) * 0.86;
  // Ortak serbest bakış: Takip / 1. Şahıs / Serbest
  camYaw -= dx * sens;
  const [pitchMin, pitchMax] = PITCH_LIMITS[camMode] || PITCH_LIMITS.third;
  camPitch = THREE.MathUtils.clamp(camPitch - vertical * sens, pitchMin, pitchMax);
}

// ---- Birinci şahıs: imleç kilidi ----
let officeCanvas = null;
let lookVeil = null;
let lookFailed = false;
let lookPendingUntil = 0;
// Takip kamerasında fare varsayılan olarak kilitlenir (tıkla → etrafa bak); L / ESC ile bırakılınca
// kullanıcı yeniden kilitleyene (L) kadar normal imleç (tıkla-yürü, kişi kartı) kullanılır.
let lookOptOut = false;
let lookProgrammaticRelease = false;

function pointerLocked() {
  return Boolean(officeCanvas) && document.pointerLockElement === officeCanvas;
}

function settingsOpen() {
  const panel = document.getElementById("control-settings");
  return Boolean(panel && !panel.hidden);
}

// İmleç kilidi kullanıcı etkileşimi ister. V tuşu çoğu tarayıcıda yeterlidir; ESC'den hemen
// sonra ya da masaüstü kabuğunda reddedilirse tuvalin ortasında "tıkla ve kilitle" katmanı çıkar.
function lookModeActive() {
  return camMode === "first" || camMode === "third" || camMode === "free";
}

function requestLook() {
  if (!officeCanvas || !lookModeActive() || settingsOpen() || pointerLocked() || !officeVisible() || tableCamActive) return;
  if (!officeCanvas.requestPointerLock) {
    paintLookVeil(true);
    return;
  }
  const fail = () => paintLookVeil(true);
  lookPendingUntil = Date.now() + 1200;
  window.setTimeout(() => paintLookVeil(), 1250);
  try {
    const result = officeCanvas.requestPointerLock({ unadjustedMovement: true });
    if (result && typeof result.catch === "function") {
      result.catch(() => {
        try {
          const plain = officeCanvas.requestPointerLock();
          if (plain && typeof plain.catch === "function") plain.catch(fail);
        } catch (error) {
          fail();
        }
      });
    }
  } catch (error) {
    fail();
  }
}


function paintLookVeil(failed) {
  if (failed !== undefined) lookFailed = Boolean(failed);
  if (!lookVeil) return;
  // Tam ekran veil yalnız 1. şahısta (3. şahıs/serbest tıklamayı engellemesin); PointerLock tüm modlarda aktif
  const wantsLock = camMode === "first" || (camMode === "third" && !lookOptOut);
  const show = wantsLock && !pointerLocked() && officeVisible() && !settingsOpen() && Date.now() >= lookPendingUntil;
  lookVeil.hidden = !show;
  lookVeil.textContent = lookFailed ? "Fareyi kilitlemek için tekrar tıklayın" : "Etrafa bakmak için tıklayın";
}

function releaseLook() {
  if (pointerLocked() && document.exitPointerLock) {
    lookProgrammaticRelease = true; // oda geçişi / yazı alanı odağı: kullanıcı vazgeçmiş sayılmaz
    document.exitPointerLock();
  }
}

function bindCameraInput(canvas) {
  if (controls) {
    controls.mouseButtons.MIDDLE = null;
    controls.mouseButtons.LEFT = -1;
    controls.mouseButtons.RIGHT = -1;
    controls.enabled = false;
  }
  officeCanvas = canvas;
  let look = null;
  // Birinci şahısta kilit yokken tuvali örten şeffaf katman: tek tık kilidi başlatır.
  lookVeil = document.createElement("button");
  lookVeil.type = "button";
  lookVeil.className = "look-veil";
  lookVeil.hidden = true;
  lookVeil.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    requestLook();
  });
  if (canvas.parentElement) canvas.parentElement.appendChild(lookVeil);
  canvas.addEventListener("contextmenu", (event) => {
    if (officeVisible() && lookModeActive()) event.preventDefault();
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button === 1) {
      // Orta tuş basılı: serbest bakış (karakter sabit, yalnız kamera döner); bırakınca fare yönelimi sürer.
      event.preventDefault();
      orbitHold = true;
      return;
    }
    const canLookDrag = !tableCamActive && lookModeActive();
    if ((event.button === 0 || event.button === 2) && canLookDrag) {
      if (event.button === 2) event.preventDefault();
      if (pointerLocked()) return;
      followLookDragging = true;
      lookGestureActive = false;
      look = { x: event.clientX, y: event.clientY, follow: true, button: event.button };
      try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
      return;
    }
  });
  document.addEventListener("mousemove", (event) => {
    if (pointerLocked() && lookModeActive()) queueLook(event.movementX || 0, event.movementY || 0);
  });
  document.addEventListener("pointerlockchange", () => {
    canvas.classList.toggle("is-look-locked", pointerLocked());
    if (pointerLocked()) {
      lookFailed = false;
      lookOptOut = false;
    } else {
      // ESC ile kullanıcı bıraktıysa takip kamerasında otomatik kilit tekrar dayatılmaz.
      if (!lookProgrammaticRelease && camMode === "third") lookOptOut = true;
      lookProgrammaticRelease = false;
    }
    paintCameraHud();
  });
  document.addEventListener("pointerlockerror", () => {
    paintLookVeil(true);
    paintCameraHud();
  });
  document.addEventListener("focusin", (event) => {
    if (isTypingTarget(event.target)) releaseLook();
  });
  canvas.addEventListener("mousedown", (event) => {
    if (event.button === 1 || event.button === 2) event.preventDefault();
  });
  const releaseOrbit = () => { orbitHold = false; };
  document.addEventListener("mouseup", (event) => { if (event.button === 1) releaseOrbit(); }, true);
  document.addEventListener("pointerup", (event) => { if (event.button === 1) releaseOrbit(); }, true);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Alt" && officeVisible() && !isTypingTarget(event.target)) { orbitHold = true; event.preventDefault(); }
  });
  window.addEventListener("keyup", (event) => { if (event.key === "Alt") releaseOrbit(); });
  window.addEventListener("blur", releaseOrbit);
  canvas.addEventListener("auxclick", (event) => {
    if (event.button === 1) event.preventDefault();
  });
  window.addEventListener("pointermove", (event) => {
    if (!look || !followLookDragging || pointerLocked()) return;
    const dx = event.clientX - look.x;
    const dy = event.clientY - look.y;
    if (!lookGestureActive && Math.hypot(dx, dy) < 4) return;
    lookGestureActive = true;
    look = { x: event.clientX, y: event.clientY, follow: true, button: look.button };
    applyLook(THREE.MathUtils.clamp(dx, -LOOK_EVENT_CLAMP, LOOK_EVENT_CLAMP), THREE.MathUtils.clamp(dy, -LOOK_EVENT_CLAMP, LOOK_EVENT_CLAMP), 0.0048);
  });
  window.addEventListener("pointerup", () => {
    look = null;
    followLookDragging = false;
    // lookGestureActive ofis tıklamasında temizlenir
  });
  window.addEventListener("keydown", (event) => {
    if (!officeVisible() || isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code === "KeyG" && !event.repeat && !isTypingTarget(event.target) && pose !== "sit") {
      playAvatarOnce(founder, "Wave");
      return;
    }
    if (event.code === "KeyV" && !event.repeat) {
      event.preventDefault();
      cycleCameraMode();
      return;
    }
    if (event.code === "KeyL" && !event.repeat && lookModeActive()) {
      event.preventDefault();
      // L: fareyi kilitle / kilitliyse bırak.
      if (pointerLocked()) {
        lookOptOut = true;
        releaseLook();
      } else {
        lookOptOut = false;
        requestLook();
      }
      return;
    }
    if (event.code === "Escape" && settingsOpen()) {
      toggleControlSettings(false);
      return;
    }
    if (camMode !== "free") return;
    if (event.code === "KeyE") { freeHeld.up = true; event.preventDefault(); }
    if (event.code === "KeyQ") { freeHeld.down = true; event.preventDefault(); }
  });
  window.addEventListener("keyup", (event) => {
    if (event.code === "KeyE") freeHeld.up = false;
    if (event.code === "KeyQ") freeHeld.down = false;
  });
  ensureCameraHud();
  ensureControlSettings();
}

// ---- 3D kontrol ayar paneli ----
const GEAR_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.4-2.5 1a7.7 7.7 0 0 0-1.7-1L15 3.3h-4l-.3 2.7a7.7 7.7 0 0 0-1.7 1l-2.5-1-2 3.4L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.4 2.5-1a7.7 7.7 0 0 0 1.7 1l.3 2.7h4l.3-2.7a7.7 7.7 0 0 0 1.7-1l2.5 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>';

function settingRow(labelText, input, valueText) {
  const row = document.createElement("label");
  row.className = "control-row";
  const head = document.createElement("span");
  head.className = "control-row-head";
  const name = document.createElement("span");
  name.textContent = labelText;
  head.append(name);
  if (valueText) head.append(valueText);
  row.append(head, input);
  return row;
}

function slider(min, max, step) {
  const input = document.createElement("input");
  input.type = "range";
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  return input;
}

function ensureControlSettings() {
  const host = document.getElementById("office-floor");
  if (!host || document.getElementById("control-settings-toggle")) return;
  const button = document.createElement("button");
  button.id = "control-settings-toggle";
  button.className = "control-settings-toggle";
  button.type = "button";
  button.title = "3D kontrol ayarları";
  button.setAttribute("aria-label", "3D kontrol ayarları");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", "control-settings");
  button.innerHTML = GEAR_ICON;

  const panel = document.createElement("div");
  panel.id = "control-settings";
  panel.className = "control-settings";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "3D kontrol ayarları");
  const title = document.createElement("p");
  title.className = "control-settings-title";
  title.textContent = "Kontrol Ayarları";

  const sens = slider(0.2, 3, 0.1);
  const sensValue = document.createElement("output");
  const speed = slider(0.5, 2, 0.1);
  const speedValue = document.createElement("output");
  const invert = document.createElement("input");
  invert.type = "checkbox";
  invert.className = "control-switch";
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "control-reset";
  reset.textContent = "Varsayılanlara Sıfırla";

  const paint = () => {
    sens.value = String(controlSettings.sensitivity);
    sensValue.textContent = controlSettings.sensitivity.toFixed(1) + "x";
    speed.value = String(controlSettings.moveSpeed);
    speedValue.textContent = controlSettings.moveSpeed.toFixed(1) + "x";
    invert.checked = controlSettings.invertY;
  };
  sens.addEventListener("input", () => { controlSettings.sensitivity = Number(sens.value); saveControlSettings(); paint(); });
  speed.addEventListener("input", () => { controlSettings.moveSpeed = Number(speed.value); saveControlSettings(); paint(); });
  invert.addEventListener("change", () => { controlSettings.invertY = invert.checked; saveControlSettings(); paint(); });
  reset.addEventListener("click", () => { Object.assign(controlSettings, CONTROL_DEFAULTS); saveControlSettings(); paint(); });

  const invertRow = settingRow("Y Eksenini Ters Çevir", invert);
  invertRow.classList.add("is-toggle");
  panel.append(
    title,
    settingRow("Fare Hassasiyeti", sens, sensValue),
    settingRow("Hareket Hızı", speed, speedValue),
    invertRow,
    reset,
  );
  paint();
  button.addEventListener("click", () => toggleControlSettings());
  document.addEventListener("pointerdown", (event) => {
    if (!settingsOpen()) return;
    if (panel.contains(event.target) || button.contains(event.target)) return;
    toggleControlSettings(false);
  });
  host.append(button, panel);
}

function toggleControlSettings(force) {
  const panel = document.getElementById("control-settings");
  const button = document.getElementById("control-settings-toggle");
  if (!panel || !button) return;
  const open = typeof force === "boolean" ? force : panel.hidden;
  panel.hidden = !open;
  button.setAttribute("aria-expanded", open ? "true" : "false");
  button.classList.toggle("is-on", open);
  if (open) releaseLook();
}

function lockRoomCamera() {
  if (!controls) return;
  controls.minDistance = 2.2;
  controls.maxDistance = 13.5;
  controls.minPolarAngle = 0.2;
  controls.maxPolarAngle = Math.PI / 2.08;
  controls.minAzimuthAngle = -Infinity;
  controls.maxAzimuthAngle = Infinity;
}

function clampCameraTarget() {
  if (!controls) return;
  const target = controls.target;
  target.x = THREE.MathUtils.clamp(target.x, -8.5, 8.5);
  target.y = THREE.MathUtils.clamp(target.y, 0.6, 3.2);
  target.z = THREE.MathUtils.clamp(target.z, -6.5, 6.5);
}

function clampCameraInside() {
  if (!camera || camMode === "table") return;
  camera.position.x = THREE.MathUtils.clamp(camera.position.x, ROOM.minX + CAM_WALL_MARGIN, ROOM.maxX - CAM_WALL_MARGIN);
  camera.position.y = THREE.MathUtils.clamp(camera.position.y, 1.0, 4.8);
  camera.position.z = THREE.MathUtils.clamp(camera.position.z, ROOM.minZ + CAM_WALL_MARGIN, ROOM.maxZ - CAM_WALL_MARGIN);
}

function setOfficeFollow(on) {
  followFounder = Boolean(on);
  const button = document.getElementById("office-follow");
  if (button) button.setAttribute("aria-pressed", followFounder ? "true" : "false");
  if (followFounder) {
    glide = null;
    if (camMode !== "table" && camMode !== "first") setCameraMode("third", { instant: true });
  }
  lockRoomCamera();
  syncCameraModeToggle();
}

function handleHits(hits) {
  let floorHit = null;
  for (const hit of hits) {
    const owner = ownerOf(hit.object);
    if (!owner) continue;
    if (owner.userData.kind === "founder") continue;
    if (owner.userData.kind === "remote" && owner.userData.peerId) {
      openPeerCard(owner.userData.peerId, lastClick.x, lastClick.y);
      return;
    }
    if (playSurface && (String(owner.userData.kind || "").startsWith("okey-") || String(owner.userData.kind || "").startsWith("pisti-") || String(owner.userData.kind || "").startsWith("tavla-") || owner.userData.kind === "play-surface")) {
      return;
    }
    if (owner.userData.kind === "pc") {
      // Monitöre tıklama: o koltukta oturuyorsa bilgisayarı açar, değilse koltuğa oturur.
      if (pose === "sit" && ownPcSeat() === owner.userData.pcSeat) openComputer();
      else sitOn(owner.userData.pcSeat);
      return;
    }
    if (owner.userData.kind === "console") {
      if (pose === "sit" && ownLoungeSeat()) openConsole();
      else if (nearConsole()) startRace();
      else if (window.bcdToast) window.bcdToast("Yarış için TV'ye yaklaş ve E'ye bas.", "info");
      return;
    }
    if (owner.userData.kind === "bookshelf") {
      openLibraryReader();
      return;
    }
    if (owner.userData.kind === "agent") {
      if (window.openAgentCard) window.openAgentCard(owner.userData.agent);
      else meetOfficeAgent(owner.userData.agent);
      return;
    }
    if (owner.userData.kind === "game-table" || (owner.userData && owner.userData.gameSlot && owner.userData.kind !== "seat")) {
      if (playSurface) return;
      openGameTableSetup(owner.userData.gameSlot || owner.userData.gameTable, owner.userData.gameLabel);
      return;
    }
    if (owner.userData.kind === "seat") {
      if (owner.userData.gameTable && roomThemeName === "game") {
        if (playSurface) return;
        // Tıklanan sandalye = oturulacak koltuk (çok oyunculu masada herkes kendi sandalyesine oturur).
        openGameTableSetup(owner.userData.gameTable, owner.userData.gameLabel, owner.userData.gameSeat);
        return;
      }
      sitOn(owner);
      return;
    }
    if (owner.userData.kind === "screen") {
      // Yayın varken duvara tıklamak oynatıcıyı büyük, tamamen tıklanabilir sinema penceresinde açar.
      if ((screenMode === "youtube" && currentVideoId) || screenMode === "share" || ((screenMode === "web" || screenMode === "video" || screenMode === "embed" || screenMode === "webview") && currentWebUrl)) openTheater();
      else if (window.openScreenPanel) window.openScreenPanel();
      return;
    }
    if (owner.userData.kind === "floor" && !floorHit) floorHit = hit;
  }
  if (floorHit) walkTo(floorHit.point);
}

// ---- Odadaki diğer kişiler: üzerine gelince vurgu, tıklayınca profil kartı (static/peercard.js) ----
const lastClick = { x: 0, y: 0 };
const hoverRay = new THREE.Raycaster();
const hoverPointer = new THREE.Vector2();
let hoveredPeer = "";
let hoverStamp = 0;

function remoteUnder(hits) {
  for (const hit of hits) {
    const owner = ownerOf(hit.object);
    if (!owner) continue;
    if (owner.userData.kind === "remote" && owner.userData.peerId) return owner.userData.peerId;
    // Önde başka bir nesne (duvar, masa) varsa arkadaki kişi seçilmez.
    if (owner.userData.kind !== "founder") return "";
  }
  return "";
}

// Hafif vurgu: avatar malzemelerine kısa süreli ışıma.
function highlightRemote(peerId, on) {
  const entry = remotes.get(peerId);
  if (!entry) return;
  entry.group.traverse((node) => {
    if (!node.isMesh || !node.material || !node.material.emissive) return;
    const mat = node.material;
    if (mat.userData.baseEmissive === undefined) {
      mat.userData.baseEmissive = mat.emissive.getHex();
      mat.userData.baseIntensity = mat.emissiveIntensity;
    }
    if (on) {
      mat.emissive.setHex(0x5865f2);
      mat.emissiveIntensity = 0.28;
    } else {
      mat.emissive.setHex(mat.userData.baseEmissive);
      mat.emissiveIntensity = mat.userData.baseIntensity;
    }
  });
  entry.badge.classList.toggle("is-hover", on);
}

function hoverPeer(peerId) {
  if (peerId === hoveredPeer) return;
  if (hoveredPeer) highlightRemote(hoveredPeer, false);
  hoveredPeer = peerId || "";
  if (hoveredPeer) highlightRemote(hoveredPeer, true);
}

function hoverPeers(canvas, event) {
  if (!camera || document.pointerLockElement === canvas || !remotes.size) return;
  const now = performance.now();
  if (now - hoverStamp < 60) return;
  hoverStamp = now;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  hoverPointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  hoverPointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  hoverRay.setFromCamera(hoverPointer, camera);
  const peerId = remoteUnder(hoverRay.intersectObjects(scene.children, true));
  hoverPeer(peerId);
  canvas.style.cursor = peerId ? "pointer" : "";
}

function openPeerCard(peerId, x, y) {
  const entry = remotes.get(peerId);
  if (!entry || !window.bcdOpenPeerCard) return;
  // Kart açılırken fare kilidi bırakılır; imleç serbest kalır.
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  held.f = held.b = held.l = held.r = false;
  window.bcdOpenPeerCard(Object.assign({}, entry.goal || {}, { id: peerId }), x, y);
}

function bindOfficeInput(canvas) {
  let down = null;
  canvas.addEventListener("contextmenu", (event) => {
    if (tableCamActive) event.preventDefault();
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (tableCamActive && event.button === 2) {
      event.preventDefault();
      tableLookDrag = { x: event.clientX, y: event.clientY };
      try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
      return;
    }
    if (tableCamActive && event.button !== 0) return;
    if (tableCamActive && playSurface && handlePlayPointerDown(event)) {
      down = { x: event.clientX, y: event.clientY, play: true };
      try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
      return;
    }
    if (tableCamActive) {
      down = { x: event.clientX, y: event.clientY, play: true };
      return;
    }
    down = { x: event.clientX, y: event.clientY, lockClick: camMode === "first" && document.pointerLockElement !== canvas };
  });
  canvas.addEventListener("pointermove", (event) => {
    if (tableCamActive) handlePlayPointerMove(event);
    else if (playDrag) handlePlayPointerMove(event);
    else hoverPeers(canvas, event);
  });
  canvas.addEventListener("pointerleave", () => {
    hoverPeer(null);
    canvas.style.cursor = "";
  });
  canvas.addEventListener("pointerup", (event) => {
    if (playDrag || (down && down.play)) {
      handlePlayPointerUp(event);
      down = null;
      return;
    }
    if (lookGestureActive) {
      lookGestureActive = false;
      down = null;
      return;
    }
    if (!down || !camera) return;
    if (document.pointerLockElement === canvas) {
      // Fare kilitliyken ekranın ortasındaki kişiye tıklanırsa kilit bırakılır ve kartı açılır.
      down = null;
      pointer.set(0, 0);
      raycaster.setFromCamera(pointer, camera);
      const target = remoteUnder(raycaster.intersectObjects(scene.children, true));
      if (target) {
        if (document.exitPointerLock) document.exitPointerLock();
        const rect = canvas.getBoundingClientRect();
        openPeerCard(target, rect.left + rect.width / 2, rect.top + rect.height / 2);
      }
      return;
    }
    if (camMode === "first" && down.lockClick) {
      down = null;
      return;
    }
    const dx = event.clientX - down.x;
    const dy = event.clientY - down.y;
    down = null;
    if (dx * dx + dy * dy > 36) {
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    lastClick.x = event.clientX;
    lastClick.y = event.clientY;
    raycaster.setFromCamera(pointer, camera);
    handleHits(raycaster.intersectObjects(scene.children, true));
  });
  canvas.addEventListener("wheel", (event) => {
    if (tableCamActive && tableCam) {
      event.preventDefault();
      const next = (tableCam.zoom || 1) + (event.deltaY > 0 ? 0.06 : -0.06);
      tableCam.zoom = Math.min(1.35, Math.max(0.72, next));
      return;
    }
    if (camMode === "third") {
      // Takip kamerası: tekerlekle yaklaş / uzaklaş (sınırlı).
      event.preventDefault();
      orbitDist = THREE.MathUtils.clamp(orbitDist + (event.deltaY > 0 ? 0.45 : -0.45), ORBIT_MIN, ORBIT_MAX);
      thirdGoal = null;
    } else if (camMode === "free") {
      // Serbest kamera: tekerlekle baktığı yöne ilerle / geri çekil.
      event.preventDefault();
      const dir = camera.getWorldDirection(new THREE.Vector3());
      freePos.addScaledVector(dir, event.deltaY > 0 ? -0.6 : 0.6);
    }
  }, { passive: false });
}

function keyFlag(code) {
  if (code === "KeyW" || code === "ArrowUp") return "f";
  if (code === "KeyS" || code === "ArrowDown") return "b";
  if (code === "KeyA" || code === "ArrowLeft") return "l";
  if (code === "KeyD" || code === "ArrowRight") return "r";
  return "";
}

window.addEventListener("keydown", (event) => {
  const okeyOpen = typeof window.bcdOkeyBoardOpen === "function" && window.bcdOkeyBoardOpen();
  if (tableCamActive || okeyOpen) {
    const flagLock = keyFlag(event.code);
    if (flagLock) {
      held[flagLock] = false;
      event.preventDefault();
    }
    return;
  }
  if ((event.code === "KeyE" || event.code === "KeyF") && !event.repeat && officeVisible() && camMode !== "free") {
    if (!isTypingTarget(event.target) && !isTypingTarget(document.activeElement) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      // Tek standart: E = otur / kalk, F = bilgisayar / masa etkileşimi.
      if (event.code === "KeyF") {
        if (pose === "sit" && ownPcSeat()) openComputer();
        else playAvatarOnce(founder, "Interact");
      } else if (actionState() === "coffee") takeCoffee();
      else if (actionState() === "console") startRace();
      else if (actionState() === "lounge") openConsole();
      else if (actionState() === "arcade") openArcade();
      else if (actionState() === "library") openLibraryReader();
      else toggleSit();
      return;
    }
  }
  const flag = keyFlag(event.code);
  if (!flag || !officeVisible()) return;
  // Sohbet kutusu / herhangi bir giriş alanı odaktayken tuşlar karakteri yürütmez.
  if (isTypingTarget(event.target) || isTypingTarget(document.activeElement) || event.metaKey || event.ctrlKey || event.altKey) return;
  held[flag] = true;
  event.preventDefault();
});

// Takılı tuş olmasın: pencere odağı gidince, sekme gizlenince ya da 3D odadan çıkılınca
// basılı tuşlar sıfırlanır; odadan çıkarken fare kilidi de bırakılır.
function resetHeldKeys() {
  held.f = held.b = held.l = held.r = false;
  freeHeld.up = false;
  freeHeld.down = false;
}
window.addEventListener("blur", resetHeldKeys);
document.addEventListener("visibilitychange", () => { if (document.hidden) resetHeldKeys(); });
document.addEventListener("focusin", (event) => { if (isTypingTarget(event.target)) resetHeldKeys(); });
new MutationObserver(() => {
  if (officeVisible()) return;
  resetHeldKeys();
  releaseLook();
  if (lookVeil) lookVeil.hidden = true;
  // Odadan çıkınca bilgisayar ekranı da kapanır.
  if (window.bcdMiniGames && window.bcdMiniGameOpen) window.bcdMiniGames.close(false);
}).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });
window.addEventListener("keyup", (event) => {
  const flag = keyFlag(event.code);
  if (flag) held[flag] = false;
});
const officeReturn = document.getElementById("office-return");
if (officeReturn) officeReturn.addEventListener("click", () => leaveCinema());

window.addEventListener("keydown", (event) => {
  if (event.code !== "Escape" || !officeVisible()) return;
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (tableCamActive) {
    leaveGameTable();
    event.preventDefault();
    return;
  }
  // Armut koltukta ESC kalkar (yarış kapanırken aynı ESC koltuktan kaldırmasın diye kısa bir bekleme var).
  if (pose === "sit" && ownLoungeSeat() && !window.bcdMiniGameOpen && !monitor && performance.now() - lastMonitorClose > 300) {
    standUp();
    paintActionPill();
    event.preventDefault();
    return;
  }
  if (!cinemaFocus) return;
  leaveCinema();
  event.preventDefault();
});

function buildFounder() {
  founder = makeFounder();
  if (pendingLook || window.officeAppearance) applyAppearance(founder, pendingLook || window.officeAppearance);
  const spot = freeSpawn(selfSpawnKey());
  founder.position.set(spot.x, 0, spot.z);
  founder.rotation.y = Math.PI;
  pose = "stand";
  scene.add(founder);
  const badge = document.createElement("span");
  badge.className = "role-tag founder-tag";
  badge.textContent = "Barış (Kurucu)";
  const who = window.officeIdentity;
  setBadgeName(badge, who && who.name ? who.name + " (" + (who.title || "Kurucu") + ")" : "Barış (Kurucu)");
  attachNameLabel(badge, founder);
  founderLabel = badge;
  ripple = new THREE.Mesh(
    new THREE.RingGeometry(0.16, 0.28, 40),
    new THREE.MeshBasicMaterial({ color: 0xe8c99a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, toneMapped: false }),
  );
  ripple.rotation.x = -Math.PI / 2;
  ripple.visible = false;
  scene.add(ripple);
}

// Paylaşım pencerelerindeki (static/sharepop.js) durum satırı.
function screenNote(text) {
  document.querySelectorAll("[data-share-note]").forEach((note) => { note.textContent = text || ""; });
}

function youtubeId(input) {
  const text = String(input || "").trim();
  if (!text) return "";
  const clean = (value) => {
    const id = String(value || "").split(/[?&#/]/)[0];
    return /^[A-Za-z0-9_-]{6,16}$/.test(id) ? id : "";
  };
  if (/^[A-Za-z0-9_-]{6,16}$/.test(text)) return text;
  try {
    const url = new URL(text.includes("://") ? text : "https://" + text.replace(/^\/+/, ""), "https://www.youtube.com");
    const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
    if (host === "youtu.be") return clean(url.pathname.slice(1));
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com") || host === "music.youtube.com") {
      const watch = url.searchParams.get("v");
      if (watch) return clean(watch);
      const parts = url.pathname.split("/").filter(Boolean);
      const marker = parts.findIndex((part) => part === "embed" || part === "shorts" || part === "live" || part === "v");
      if (marker >= 0) return clean(parts[marker + 1]);
    }
  } catch (error) {
    /* regex yedek */
  }
  const match = text.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{6,16})/i);
  return match ? clean(match[1]) : "";
}

function normalizeHttpsUrl(input) {
  const text = String(input || "").trim();
  if (!text) return "";
  try {
    const url = new URL(text.includes("://") ? text : "https://" + text.replace(/^\/+/, ""));
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.protocol === "http:") url.protocol = "https:";
    return url.toString();
  } catch (error) {
    return "";
  }
}

function isElectronDesktop() {
  return Boolean(
    (window.bcdDesktop && window.bcdDesktop.isDesktop) ||
    (window.electronAPI && (window.electronAPI.isElectron || window.electronAPI.wallBrowserOpen)) ||
    /Electron/i.test(navigator.userAgent || ""),
  );
}

function isDirectVideoUrl(url) {
  try {
    const path = new URL(url).pathname.toLowerCase();
    const href = String(url || "").toLowerCase();
    return /\.(mp4|webm|ogg|ogv|m4v|m3u8)(?:$|\?)/i.test(path) || href.includes(".m3u8");
  } catch (error) {
    return false;
  }
}

function isHlsUrl(url) {
  const href = String(url || "").toLowerCase();
  return href.includes(".m3u8");
}

function loadHlsApi() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsApiPromise) return hlsApiPromise;
  hlsApiPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js";
    script.async = true;
    script.onload = () => (window.Hls ? resolve(window.Hls) : reject(new Error("hls.js yok")));
    script.onerror = () => reject(new Error("hls.js yüklenemedi"));
    document.head.appendChild(script);
  }).catch((error) => {
    hlsApiPromise = null;
    throw error;
  });
  return hlsApiPromise;
}

function destroyHls() {
  if (!hlsPlayer) return;
  try { hlsPlayer.destroy(); } catch (error) { /* yok */ }
  hlsPlayer = null;
}

async function playWallVideoUrl(url) {
  const video = wallVideoEl();
  if (!video) return false;
  destroyHls();
  video.hidden = false;
  if (!isHlsUrl(url)) {
    video.src = url;
    video.play().catch(() => {});
    return true;
  }
  try {
    const Hls = await loadHlsApi();
    if (Hls && Hls.isSupported()) {
      hlsPlayer = new Hls({ enableWorker: true, lowLatencyMode: true });
      hlsPlayer.loadSource(url);
      hlsPlayer.attachMedia(video);
      hlsPlayer.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      return true;
    }
    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = url;
      video.play().catch(() => {});
      return true;
    }
  } catch (error) {
    screenNote("HLS oynatıcı yüklenemedi.");
    return false;
  }
  screenNote("Bu tarayıcı HLS (.m3u8) desteklemiyor.");
  return false;
}

function wallScreenCssBounds() {
  if (!screenMesh || !camera || !renderer) return null;
  const canvas = renderer.domElement;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return null;
  const halfW = SCREEN_WIDTH / 2;
  const halfH = SCREEN_HEIGHT / 2;
  const local = [
    new THREE.Vector3(-halfW, halfH, 0.02),
    new THREE.Vector3(halfW, halfH, 0.02),
    new THREE.Vector3(halfW, -halfH, 0.02),
    new THREE.Vector3(-halfW, -halfH, 0.02),
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let visible = 0;
  local.forEach((point) => {
    const world = point.clone();
    screenMesh.localToWorld(world);
    world.project(camera);
    if (world.z < -1 || world.z > 1) return;
    visible += 1;
    const sx = rect.left + (world.x * 0.5 + 0.5) * rect.width;
    const sy = rect.top + (-world.y * 0.5 + 0.5) * rect.height;
    minX = Math.min(minX, sx);
    maxX = Math.max(maxX, sx);
    minY = Math.min(minY, sy);
    maxY = Math.max(maxY, sy);
  });
  if (visible < 3 || !Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  const pad = 2;
  const left = Math.max(0, Math.floor(minX - pad));
  const top = Math.max(0, Math.floor(minY - pad));
  const right = Math.min(window.innerWidth, Math.ceil(maxX + pad));
  const bottom = Math.min(window.innerHeight, Math.ceil(maxY + pad));
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  if (width < 40 || height < 40) return null;
  // Electron BrowserView content bounds: pencere içeriğine göre (getBoundingClientRect ≈ content).
  return { x: left, y: top, width, height };
}

function fallbackWallBounds() {
  const canvas = renderer && renderer.domElement;
  const rect = canvas ? canvas.getBoundingClientRect() : { left: 80, top: 80, width: window.innerWidth - 160, height: window.innerHeight - 160 };
  const width = Math.max(320, Math.floor(rect.width * 0.72));
  const height = Math.max(180, Math.floor(width * 9 / 16));
  const x = Math.max(0, Math.floor(rect.left + (rect.width - width) / 2));
  const y = Math.max(0, Math.floor(rect.top + (rect.height - height) / 2));
  return { x, y, width, height };
}

async function openWallBrowserLayer(url) {
  const api = window.bcdDesktop || window.electronAPI;
  if (!api || typeof api.wallBrowserOpen !== "function") return false;
  const bounds = wallScreenCssBounds() || fallbackWallBounds();
  try {
    const result = await api.wallBrowserOpen(url, bounds);
    wallBrowserOn = Boolean(result && result.ok !== false);
    wallBrowserUrl = wallBrowserOn ? url : "";
    lastWallBrowserBounds = JSON.stringify(bounds);
    if (wallBrowserOn) {
      // Birkaç kare sonra gerçek duvar projeksiyonuna oturt.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => syncWallBrowserBounds(true));
      });
    }
    return wallBrowserOn;
  } catch (error) {
    wallBrowserOn = false;
    wallBrowserUrl = "";
    return false;
  }
}

function syncWallBrowserBounds(force) {
  if (!wallBrowserOn) return;
  const api = window.bcdDesktop || window.electronAPI;
  if (!api || typeof api.wallBrowserSetBounds !== "function") return;
  if (!officeVisible() || screenMode !== "webview") {
    closeWallBrowserLayer();
    return;
  }
  // Theater açıkken BrowserView sinema penceresinin üzerine otursun.
  let bounds = null;
  if (theater) {
    const pip = document.getElementById("screen-pip");
    const frame = pip && pip.querySelector(".screen-pip-frame");
    if (frame) {
      const rect = frame.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        bounds = {
          x: Math.max(0, Math.floor(rect.left)),
          y: Math.max(0, Math.floor(rect.top)),
          width: Math.max(40, Math.floor(rect.width)),
          height: Math.max(40, Math.floor(rect.height)),
        };
      }
    }
  }
  if (!bounds) bounds = wallScreenCssBounds() || fallbackWallBounds();
  const key = JSON.stringify(bounds);
  if (!force && key === lastWallBrowserBounds) return;
  lastWallBrowserBounds = key;
  api.wallBrowserSetBounds(bounds).catch(() => {});
}

function closeWallBrowserLayer() {
  wallBrowserOn = false;
  wallBrowserUrl = "";
  lastWallBrowserBounds = "";
  const api = window.bcdDesktop || window.electronAPI;
  if (api && typeof api.wallBrowserClose === "function") {
    api.wallBrowserClose().catch(() => {});
  }
}

let wallPopoutBusy = false;
let lastWallPopoutUrl = "";
let lastWallPopoutAt = 0;

function resetWallPopoutGate() {
  wallPopoutBusy = false;
  lastWallPopoutUrl = "";
  lastWallPopoutAt = 0;
}

function closeWallPopout() {
  wallPopoutOn = false;
  resetWallPopoutGate();
  if (wallPopoutUnsub) {
    try { wallPopoutUnsub(); } catch (_) { /* yok */ }
    wallPopoutUnsub = null;
  }
  const api = window.bcdDesktop || window.electronAPI;
  if (api && typeof api.wallPopoutClose === "function") {
    api.wallPopoutClose().catch(() => {});
  }
}

function watchWallPopoutClosed() {
  const api = window.bcdDesktop || window.electronAPI;
  if (!api || typeof api.onWallPopoutClosed !== "function") return;
  if (wallPopoutUnsub) {
    try { wallPopoutUnsub(); } catch (_) { /* yok */ }
    wallPopoutUnsub = null;
  }
  wallPopoutUnsub = api.onWallPopoutClosed(() => {
    wallPopoutOn = false;
    resetWallPopoutGate();
    if (screenMode === "share" && shareStream) {
      showBoard("TV penceresi kapandı. Durum panosu açık.");
    }
  });
}

/** TV/duvar paylaşımı: ses izini düş — uzak tarafta kamera sanılmasın. */
function videoOnlyShareStream(stream) {
  if (!stream) return stream;
  try {
    stream.getAudioTracks().forEach((track) => {
      try { stream.removeTrack(track); } catch (_) { /* yok */ }
      try { track.stop(); } catch (_) { /* yok */ }
    });
  } catch (_) { /* yok */ }
  return stream;
}

async function captureDesktopSource(sourceId) {
  if (!sourceId || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error("no-source");
  }
  // Electron: chromeMediaSourceId ile seçici atlanır, doğrudan TV penceresi yakalanır.
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: String(sourceId),
          maxFrameRate: 30,
        },
      },
    });
  } catch (_) {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        chromeMediaSource: "desktop",
        chromeMediaSourceId: String(sourceId),
      },
    });
  }
}

async function applyShareStream(stream, opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  stopShare({ keepPopout: Boolean(options.keepPopout) });
  clearYoutube();
  closeWallBrowserLayer();
  // TV / ekran: yalnız video — odadaki diğerleri duvarda görür (kamera klasmanına düşmesin).
  shareStream = options.stripAudio === false ? stream : videoOnlyShareStream(stream);
  if (!shareVideo) {
    shareVideo = document.createElement("video");
    shareVideo.autoplay = true;
    shareVideo.muted = true;
    shareVideo.playsInline = true;
    shareVideo.style.display = "none";
    document.body.appendChild(shareVideo);
  }
  shareVideo.srcObject = stream;
  await shareVideo.play();
  shareTexture = new THREE.VideoTexture(shareVideo);
  shareTexture.colorSpace = THREE.SRGBColorSpace;
  screenMode = "share";
  miniScreenDismissed = false;
  applyScreenMap(shareTexture, true);
  syncMediaPointer();
  const track = stream.getVideoTracks()[0];
  if (track) {
    track.addEventListener("ended", () => {
      if (screenMode === "share") {
        closeWallPopout();
        showBoard("Ekran paylaşımı durdu. Durum panosu açık.");
      }
    });
  }
  focusMeetingView();
  screenNote(options.successNote || "Ekran paylaşımı duvarda. Paylaşımı durdurunca pano geri gelir.");
  if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "share" });
  mediaOwner = true;
  if (typeof window.onOfficeShare === "function") window.onOfficeShare(shareStream);
  // Sesli kanal yoksa WebRTC ile kimseye gitmez — açıkça söyle.
  const voiceOn = Boolean(window.bcdVoiceState && window.bcdVoiceState().on);
  if (!voiceOn && !applyingRemote) {
    screenNote((options.successNote || "Ekran duvarda.") + " Diğerlerinin görmesi için sesli kanala gir.");
  }
  announceMedia({
    mode: "share",
    youtubeId: "",
    url: options.shareUrl || currentWebUrl || "",
    title: options.shareTitle || "Ekran",
    isPlaying: true,
    playing: true,
  });
  // Küçük/sinema ekranına stream'i hemen bağla (sonra theater tekrar sync eder).
  ensureScreenPip(document.getElementById("office-floor") || document.body);
  syncPipMedia();
  paintPipRestore();
  window.requestAnimationFrame(() => {
    syncPipMedia();
    window.setTimeout(() => syncPipMedia(), 250);
  });
  return true;
}

function isSafeEmbedUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return (
      host === "player.vimeo.com" ||
      host === "www.dailymotion.com" ||
      host === "dailymotion.com" ||
      host === "geo.dailymotion.com" ||
      host === "streamable.com" ||
      host === "player.twitch.tv" ||
      host === "clips.twitch.tv"
    );
  } catch (error) {
    return false;
  }
}

function resolveEmbedUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const parts = parsed.pathname.split("/").filter(Boolean);

    if (host === "vimeo.com" || host === "player.vimeo.com") {
      const id = parts.filter((p) => /^\d{6,12}$/.test(p)).pop();
      if (!id) return "";
      return "https://player.vimeo.com/video/" + id + "?autoplay=1";
    }
    if (host === "dailymotion.com" || host === "dai.ly" || host === "geo.dailymotion.com") {
      let id = "";
      if (host === "dai.ly") id = parts[0] || "";
      else if (parts[0] === "video" || parts[0] === "embed") id = parts[1] || "";
      id = String(id).split("_")[0];
      if (!/^[a-zA-Z0-9]+$/.test(id)) return "";
      return "https://www.dailymotion.com/embed/video/" + id + "?autoplay=1";
    }
    if (host === "streamable.com") {
      const id = parts[0] === "e" ? parts[1] : parts[0];
      if (!id || !/^[a-zA-Z0-9]+$/.test(id)) return "";
      return "https://streamable.com/e/" + id + "?autoplay=1";
    }
    if (host === "twitch.tv" || host === "player.twitch.tv" || host === "clips.twitch.tv") {
      const parent = encodeURIComponent((window.location && window.location.hostname) || "localhost");
      if (parts[0] === "videos" && parts[1]) {
        return "https://player.twitch.tv/?video=" + encodeURIComponent(parts[1]) + "&parent=" + parent + "&autoplay=true";
      }
      if (host === "clips.twitch.tv" && parts[0]) {
        return "https://clips.twitch.tv/embed?clip=" + encodeURIComponent(parts[0]) + "&parent=" + parent + "&autoplay=true";
      }
      if (parts[0] === "clip" && parts[1]) {
        return "https://clips.twitch.tv/embed?clip=" + encodeURIComponent(parts[1]) + "&parent=" + parent + "&autoplay=true";
      }
    }
  } catch (error) {
    return "";
  }
  return "";
}

function resolveWallMedia(input) {
  const raw = String(input || "").trim();
  if (!raw) return null;
  const yt = youtubeId(raw);
  if (yt) {
    return {
      mode: "youtube",
      id: yt,
      url: /^https?:\/\//i.test(raw) ? normalizeHttpsUrl(raw) : "https://www.youtube.com/watch?v=" + yt,
      title: "YouTube",
    };
  }
  const url = normalizeHttpsUrl(raw);
  if (!url) return null;
  if (isDirectVideoUrl(url)) return { mode: "video", url, title: "Video" };
  const embed = resolveEmbedUrl(url);
  if (embed && isSafeEmbedUrl(embed)) {
    return { mode: "embed", url: embed, title: "Video", source: url };
  }
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    if (FRAME_BLOCKED.test(host)) {
      return { mode: "blocked", url, title: host, host };
    }
    return { mode: "page", url, title: host, host };
  } catch (error) {
    return null;
  }
}

function wallEmbedFrame() {
  if (!wallMount) return null;
  let frame = document.getElementById("wall-embed");
  if (!frame) {
    frame = document.createElement("iframe");
    frame.id = "wall-embed";
    frame.title = "Duvar video gömmesi";
    frame.allow = "autoplay; fullscreen; picture-in-picture";
    frame.setAttribute("allowfullscreen", "true");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation allow-popups");
    frame.referrerPolicy = "strict-origin-when-cross-origin";
    frame.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;background:#000;z-index:1;";
    wallMount.appendChild(frame);
  }
  return frame;
}

function wallWebCard() {
  if (!wallMount) return null;
  let card = document.getElementById("wall-web-card");
  if (!card) {
    card = document.createElement("div");
    card.id = "wall-web-card";
    card.style.cssText = "position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;padding:64px;background:linear-gradient(160deg,#10182b,#1a1030);color:#fff;text-align:center;box-sizing:border-box;";
    const title = document.createElement("div");
    title.id = "wall-web-card-title";
    title.style.cssText = "font:700 64px/1.15 system-ui,sans-serif;max-width:90%;word-break:break-word;";
    const hint = document.createElement("div");
    hint.id = "wall-web-card-hint";
    hint.style.cssText = "font:500 36px/1.35 system-ui,sans-serif;color:#b8c0d9;max-width:85%;";
    const shareBtn = document.createElement("button");
    shareBtn.id = "wall-web-card-share";
    shareBtn.type = "button";
    shareBtn.textContent = "Duvara Ekran Yansıt";
    shareBtn.style.cssText = "margin-top:12px;border:0;border-radius:18px;padding:22px 36px;background:#5865f2;color:#fff;font:700 34px system-ui,sans-serif;cursor:pointer;pointer-events:auto;";
    shareBtn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (window.officeStartShare) window.officeStartShare();
    });
    card.append(title, hint, shareBtn);
    wallMount.appendChild(card);
  }
  return card;
}

function wallVideoEl() {
  if (!wallMount) return null;
  let video = document.getElementById("wall-video");
  if (!video) {
    video = document.createElement("video");
    video.id = "wall-video";
    video.controls = true;
    video.playsInline = true;
    video.autoplay = true;
    video.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;background:#000;z-index:1;object-fit:contain;";
    wallMount.appendChild(video);
  }
  return video;
}

function clearWebSurface() {
  currentWebUrl = "";
  destroyHls();
  closeWallBrowserLayer();
  ["wall-web", "wall-embed"].forEach((id) => {
    const frame = document.getElementById(id);
    if (!frame) return;
    frame.src = "about:blank";
    frame.hidden = true;
    frame.remove();
  });
  const card = document.getElementById("wall-web-card");
  if (card) card.hidden = true;
  const video = document.getElementById("wall-video");
  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.hidden = true;
  }
  const pip = document.getElementById("screen-pip-web");
  if (pip) {
    pip.src = "about:blank";
    pip.hidden = true;
    pip.remove();
  }
  const ytSlot = document.getElementById("wall-youtube");
  if (ytSlot) ytSlot.hidden = false;
}

function faceScreen() {
  if (!founder || !screenMesh) return;
  travel = null;
  pose = "stand";
  const dx = screenMesh.position.x - founder.position.x;
  const dz = screenMesh.position.z - founder.position.z;
  founder.rotation.y = Math.atan2(dx, dz);
}

function relaxView() {
  setOfficeFollow(false);
  lockRoomCamera();
}

// Yeni yayında odayı ekrana çevirir. Kişi birinci şahısta ya da serbest kameradaysa
// bakışına ve imleç kilidine dokunulmaz.
function focusMeetingView() {
  if (camMode !== "third") return;
  faceScreen();
  focusMeeting();
}

function focusMeeting() {
  if (!camera || !controls) return;
  relaxView(4.2);
  animateCamera(new THREE.Vector3(2.4, 2.8, 5.2), new THREE.Vector3(-2.2, 1.7, 0.2));
}

let cinemaFocus = false;

function showRoomReturn(on) {
  cinemaFocus = Boolean(on);
  const button = document.getElementById("office-return");
  if (button) button.classList.toggle("hidden", !cinemaFocus);
}

function leaveCinema() {
  showRoomReturn(false);
  focusOffice("home");
}

// Sunum ekranı odak açısı: kamerayı duvara alır; tekrar çağrılınca karaktere döner.
function toggleScreenFocus() {
  if (cinemaFocus) leaveCinema();
  else focusCinema();
  return cinemaFocus;
}

// Sinema ışığı: ortam ışığı (pozlama) kısılır. Sunum ekranı ton eşlemesiz çizildiği için
// (toneMapped: false) ve YouTube oynatıcısı CSS katmanında olduğu için ekran parlak kalır.
const CINEMA_DIM = 0.42;
let cinemaLights = false;
let exposureBase = 1.15;
function setExposure(base) {
  exposureBase = base;
  if (renderer) renderer.toneMappingExposure = base * (cinemaLights ? CINEMA_DIM : 1);
}
function setCinemaLights(on) {
  cinemaLights = Boolean(on);
  setExposure(exposureBase);
  return cinemaLights;
}

function focusCinema() {
  if (!camera || !controls || !screenMesh) return;
  relaxView(2.2);
  const look = screenMesh.position.clone();
  look.x = Math.max(look.x, -8.5);
  animateCamera(new THREE.Vector3(-5.6, 2.25, -0.2), look);
  showRoomReturn(true);
}

function applyScreenMap(map, solid) {
  if (!screenMesh) return;
  const material = screenMesh.material;
  material.map = map;
  material.opacity = solid ? 1 : 0;
  material.transparent = !solid;
  material.depthWrite = solid;
  material.needsUpdate = true;
}

function stopShare(opts) {
  if (shareStream) {
    shareStream.getTracks().forEach((track) => track.stop());
    shareStream = null;
  }
  if (shareVideo) {
    shareVideo.pause();
    shareVideo.srcObject = null;
    shareVideo.removeAttribute("src");
    shareVideo.load();
  }
  if (shareTexture) {
    shareTexture.dispose();
    shareTexture = null;
  }
  // Pop-out yakalama akışında pencereyi açık tut (applyShareStream keepPopout).
  if (!(opts && opts.keepPopout) && wallPopoutOn) closeWallPopout();
}

function syncMediaPointer() {
  if (css3d) css3d.domElement.style.pointerEvents = "none";
  if (youtubeObject) youtubeObject.element.style.pointerEvents = "none";
  paintHostChrome();
}

function clearYoutube() {
  currentVideoId = "";
  window.officeWallVideoId = "";
  playerToken += 1;
  roomScreen = null;
  if (wallPlayer && wallPlayer.destroy) {
    try { wallPlayer.destroy(); } catch (error) { /* oynatıcı kapanmış */ }
  }
  wallPlayer = null;
  if (pipPlayer && pipPlayer.destroy) {
    try { pipPlayer.destroy(); } catch (error) { /* oynatıcı kapanmış */ }
  }
  pipPlayer = null;
  audio.blocked = false;
  paintAudioControls();
  if (youtubeFrame && youtubeFrame.tagName === "IFRAME") {
    youtubeFrame.src = "about:blank";
    youtubeFrame.style.pointerEvents = "none";
  }
  clearWebSurface();
  if (youtubeObject) {
    youtubeObject.visible = false;
    youtubeObject.element.style.pointerEvents = "none";
  }
  syncMediaPointer();
}

function announceMedia(payload) {
  if (applyingRemote || typeof window.onOfficeMedia !== "function") return;
  window.onOfficeMedia(payload);
}

function showBoard(message) {
  screenMode = "board";
  mediaOwner = false;
  stopShare();
  clearYoutube();
  applyScreenMap(screenTexture, true);
  paintScreen();
  if (message) screenNote(message);
  if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "board" });
  if (!applyingRemote && typeof window.onOfficeMedia === "function") {
    window.onOfficeMedia({ action: "screen_media", mode: "default" });
  }
}

function shareFailure(error) {
  const name = error && error.name;
  if (!window.isSecureContext || name === "SecurityError") {
    return SHARE_GUIDE;
  }
  if (name === "NotAllowedError") return "Ekran paylaşımı izni verilmedi.";
  if (name === "NotFoundError" || name === "AbortError") return "Paylaşılacak ekran seçilmedi.";
  if (name === "NotSupportedError") return "Bu tarayıcı ekran paylaşımını desteklemiyor.";
  return "Ekran paylaşımı başlatılamadı.";
}

async function startScreenShare(options) {
  const opts = options && typeof options === "object" ? options : {};
  if (!screenMesh) return false;
  if (!window.isSecureContext) {
    screenNote(SHARE_GUIDE);
    return false;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    screenNote("Bu tarayıcı ekran paylaşımını desteklemiyor.");
    return false;
  }
  try {
    if (opts.hint) screenNote(opts.hint);
    const constraints = {
      video: { frameRate: 30 },
      audio: opts.audio !== false,
      selfBrowserSurface: "include",
      surfaceSwitching: "include",
      systemAudio: "include",
    };
    // Chromium: mümkünse sekme seçimini öne çıkar.
    if (opts.preferCurrentTab) constraints.preferCurrentTab = true;
    if (opts.preferTab) constraints.video = Object.assign({}, constraints.video, { displaySurface: "browser" });
    if (opts.preferWindow) constraints.video = Object.assign({}, constraints.video, { displaySurface: "window" });
    const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
    return await applyShareStream(stream, {
      keepPopout: Boolean(opts.keepPopout),
      successNote: opts.successNote || "Ekran paylaşımı duvarda. Paylaşımı durdurunca pano geri gelir.",
    });
  } catch (error) {
    const reason = shareFailure(error);
    screenNote(reason);
    // Seçim iptali dışındaki hatalar (izin, güvenli bağlantı) sağ altta da bildirilir.
    if (!(error && error.name === "AbortError") && window.bcdToast) window.bcdToast(reason, "error");
    return false;
  }
}

function mediaOffset(payload) {
  const started = Number(payload && payload.started_at);
  if (Number.isFinite(started) && started > 1000000000) {
    return Math.max(0, Math.floor(Date.now() / 1000 - started));
  }
  const current = Number(payload && (payload.currentTime ?? payload.current_time ?? payload.timestamp));
  return Math.max(0, Math.floor(Number.isFinite(current) ? current : 0));
}

function youtubeEmbed(id, offset) {
  const start = Math.max(0, Math.floor(Number(offset) || 0));
  const origin = encodeURIComponent(window.location.origin || "https://localhost");
  const query = [
    "autoplay=1",
    "mute=1",
    "rel=0",
    "playsinline=1",
    "modestbranding=1",
    "enablejsapi=1",
    "start=" + start,
    "origin=" + origin,
  ].join("&");
  return "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(id) + "?" + query;
}

function loadYoutubeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof previous === "function") previous();
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

let anchorSec = 0;
let anchorAt = 0;
let anchorPlaying = false;

function noteAnchor(seconds, playing) {
  anchorSec = Math.max(0, Number(seconds) || 0);
  anchorAt = Date.now();
  anchorPlaying = Boolean(playing);
}

function expectedTime() {
  if (!anchorPlaying) return anchorSec;
  return anchorSec + (Date.now() - anchorAt) / 1000;
}

function livePosition(payload) {
  if (!payload) return 0;
  const current = Number(payload.currentTime ?? payload.current_time);
  if (Number.isFinite(current) && current >= 0) return current;
  const base = Number(payload.position_sec);
  if (Number.isFinite(base)) return Math.max(0, base);
  return mediaOffset(payload);
}

function isWallHost(state) {
  const screen = state || roomScreen || {};
  if (window.officeRole === "founder" || window.officeRole === "admin") return true;
  const host = String(screen.host_id || "");
  const meId = founder && founder.userData ? String(founder.userData.peerId || "") : "";
  const meUser = window.officeIdentity ? String(window.officeIdentity.userId || window.officeIdentity.username || "") : "";
  if (host && (host === meId || (meUser && host === meUser))) return true;
  return Boolean(mediaOwner && !host);
}

function reportControl(action, time) {
  if (isRemoteSync || !isWallHost()) return;
  if (typeof window.onOfficeControl !== "function") return;
  window.onOfficeControl({
    type: "screen_control",
    action: action,
    current_time: Math.max(0, Number(time) || 0),
  });
}

function onWallState(event) {
  if (isRemoteSync || !isWallHost() || !event) return;
  const player = event.target;
  const time = player && player.getCurrentTime ? player.getCurrentTime() : 0;
  if (event.data === window.YT.PlayerState.PAUSED) {
    noteAnchor(time, false);
    window.clearTimeout(controlTimer);
    controlTimer = window.setTimeout(() => reportControl("pause", time), 320);
    return;
  }
  if (event.data === window.YT.PlayerState.PLAYING) {
    window.clearTimeout(controlTimer);
    const action = Math.abs(time - expectedTime()) > 1.5 ? "seek" : "play";
    noteAnchor(time, true);
    reportControl(action, time);
  }
}

function applyPlayer(player, seconds, playing) {
  if (!player || !player.seekTo) return;
  const current = player.getCurrentTime ? player.getCurrentTime() : seconds;
  if (Math.abs(current - seconds) > 1.2) player.seekTo(Math.max(0, seconds), true);
  const state = player.getPlayerState ? player.getPlayerState() : -1;
  const states = window.YT && window.YT.PlayerState;
  if (playing && states && state !== states.PLAYING) player.playVideo();
  if (!playing && states && state !== states.PAUSED && state !== states.CUED) player.pauseVideo();
}

function syncPlayers(screen) {
  roomScreen = screen || roomScreen;
  const seconds = livePosition(roomScreen);
  const playing = Boolean(roomScreen && (roomScreen.is_playing || roomScreen.playing));
  noteAnchor(seconds, playing);
  isRemoteSync = true;
  try {
    applyPlayer(wallPlayer, seconds, playing);
    applyPlayer(pipPlayer, seconds, playing);
    applyPlayer(stagePlayer, seconds, playing);
    paintHostChrome();
  } finally {
    window.setTimeout(() => { isRemoteSync = false; }, 500);
  }
}

function paintHostChrome() {
  const host = isWallHost(roomScreen);
  const lock = document.getElementById("wall-lock");
  if (lock) lock.hidden = host;
  const frame = wallPlayer && wallPlayer.getIframe ? wallPlayer.getIframe() : youtubeFrame;
  // Oynatıcı kontrolleri herkese açık (bkz. wallHover): tıklamalar duvardaki iframe'e geçer.
  if (frame) frame.style.pointerEvents = "auto";
  youtubeFrame = frame || youtubeFrame;
}

// ---- Duvardaki YouTube'a doğrudan tıklama ----
// Duvar oynatıcısı CSS3D katmanındadır ve WebGL tuvalinin arkasında kalır; tuval tıklamaları yutar.
// İmleç duvar ekranının üzerine gelince tuval geçici olarak tıklama-geçirgen olur, iframe kontrolleri
// doğrudan kullanılır; imleç ekrandan çıkınca (iframe dışına) tuval eski hâline döner.
let wallHover = false;
const wallRay = new THREE.Raycaster();
const wallPoint = new THREE.Vector2();

function setWallHover(on) {
  if (wallHover === on || !renderer) return;
  wallHover = on;
  renderer.domElement.style.pointerEvents = on ? "none" : "";
  if (youtubeObject) youtubeObject.element.style.pointerEvents = on ? "auto" : "none";
  // CSS3D katmanı yalnız duvarın üzerindeyken tıklama alır (iç katmanlar bu değeri miras alır).
  if (css3d) {
    css3d.domElement.style.pointerEvents = on ? "auto" : "none";
    if (on && !css3d.domElement.dataset.theaterBound) {
      css3d.domElement.dataset.theaterBound = "1";
      // Tıklama iframe'e ulaşmazsa (tarayıcı 3D katmanda isabet bulamazsa) sinema penceresi açılır.
      css3d.domElement.addEventListener("pointerdown", (event) => {
        if (event.target && event.target.tagName === "IFRAME") return;
        if (event.target && event.target.closest && event.target.closest("button")) return;
        openTheater();
      });
    }
  }
}

function updateWallHover(event) {
  if (!renderer || !camera || !screenMesh) return;
  const active = (
    (screenMode === "youtube" && currentVideoId) ||
    ((screenMode === "web" || screenMode === "video" || screenMode === "embed" || screenMode === "webview") && currentWebUrl)
  ) && youtubeObject && youtubeObject.visible && officeVisible() && !pointerLocked();
  if (!active) {
    setWallHover(false);
    return;
  }
  const rect = renderer.domElement.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
    setWallHover(false);
    return;
  }
  wallPoint.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  wallPoint.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  wallRay.setFromCamera(wallPoint, camera);
  const hits = wallRay.intersectObjects(scene.children, true).filter((hit) => hit.object.visible);
  setWallHover(Boolean(hits.length) && hits[0].object === screenMesh);
}
document.addEventListener("pointermove", updateWallHover, { passive: true });

// ---- Tek ses kaynağı ----
// Duvar ve mini oynatıcı aynı videoyu oynatır; ses yalnız görünen oynatıcıdan çıkar.
// Ses düzeyi ve sessiz durumu tek yerde (audio) tutulur, iki oynatıcı da buradan okur.
function pipVisible() {
  const pip = document.getElementById("screen-pip");
  return Boolean(pip && !pip.classList.contains("hidden"));
}

// Sesli kanal sahnesindeki büyük oynatıcı (bkz. app.js paintStageMedia).
let stagePlayer = null;
let stageVideo = "";

function stageVisible() {
  return document.body.dataset.view === "voice" && Boolean(stagePlayer);
}

function audioSource() {
  if (stageVisible()) return stagePlayer;
  return pipVisible() ? pipPlayer : wallPlayer;
}

function applyAudio() {
  const source = audioSource();
  const audible = !audio.muted && !audio.blocked && audio.volume > 0;
  [wallPlayer, pipPlayer, stagePlayer].forEach((player) => {
    if (!player || !player.mute) return;
    try {
      if (player === source && audible) {
        player.unMute();
        player.setVolume(audio.volume);
      } else {
        player.mute();
      }
    } catch (error) { /* oynatıcı henüz hazır değil */ }
  });
  paintAudioControls();
}

function setAudio(change) {
  Object.assign(audio, change);
  try { localStorage.setItem(AUDIO_KEY, JSON.stringify({ volume: audio.volume, muted: audio.muted })); } catch (error) { /* depolama kapalı */ }
  applyAudio();
}

function setLocalVolume(amount, muted) {
  setAudio({ volume: Math.max(0, Math.min(100, Number(amount) || 0)), muted: Boolean(muted), blocked: false });
}
window.officeAudio = { get: () => Object.assign({}, audio), set: setAudio };

// Görünüm değişince (oda ↔ sesli kanal sahnesi) ses doğru oynatıcıya geçer.
new MutationObserver(() => applyAudio()).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });

window.officeStageYoutube = (card, id, start) => {
  if (!card || !id) {
    if (stagePlayer && stagePlayer.destroy) {
      try { stagePlayer.destroy(); } catch (error) { /* kapanmış */ }
    }
    stagePlayer = null;
    stageVideo = "";
    const slot = document.getElementById("stage-youtube");
    if (slot) slot.remove();
    applyAudio();
    return;
  }
  if (stageVideo === id && stagePlayer) return;
  stageVideo = id;
  loadYoutubeApi().then(() => {
    if (stageVideo !== id || !window.YT || !window.YT.Player) return;
    if (stagePlayer && stagePlayer.destroy) {
      try { stagePlayer.destroy(); } catch (error) { /* yenileniyor */ }
    }
    const old = document.getElementById("stage-youtube");
    if (old) old.remove();
    const slot = document.createElement("div");
    slot.id = "stage-youtube";
    card.appendChild(slot);
    stagePlayer = createPlayer("stage-youtube", id, Math.max(0, Number(start) || 0), isWallHost(roomScreen), true);
  }).catch(() => {});
};

function unlockButton() {
  let button = document.getElementById("room-unmute");
  if (!button) {
    button = document.createElement("button");
    button.type = "button";
    button.id = "room-unmute";
    button.className = "room-unmute";
    button.textContent = "Sesi Aç 🔊";
    button.hidden = true;
    // Tıklama kullanıcı etkileşimidir; tarayıcı artık sesli oynatmaya izin verir.
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      setAudio({ muted: false, blocked: false, volume: audio.volume || 80 });
      const source = audioSource();
      if (source && source.playVideo) source.playVideo();
    });
  }
  // Butonu sesi verecek oynatıcının ortasına yerleştir.
  const frame = document.querySelector(".screen-pip-frame");
  const pip = document.getElementById("screen-pip");
  const parent = pipVisible() && frame ? frame : (pip && pip.parentElement) || document.getElementById("view-office") || document.body;
  if (button.parentElement !== parent) parent.appendChild(button);
  return button;
}

function paintAudioControls() {
  const mute = document.getElementById("screen-pip-mute");
  const slider = document.getElementById("screen-pip-volume");
  const silent = audio.muted || audio.blocked || audio.volume === 0;
  if (mute) mute.textContent = silent ? "Sesi Aç" : "Sesi Kapat";
  mediaBarState.key = "";
  if (slider && Number(slider.value) !== audio.volume) slider.value = String(audio.volume);
  const button = unlockButton();
  button.hidden = !(audio.blocked && screenMode === "youtube" && currentVideoId);
}

// İlk açılışta sesli başlatmayı dener; tarayıcı engellerse sessiz oynatıp "Sesi Aç" gösterir.
function startWithSound(player) {
  if (player !== audioSource() || audio.muted || audio.volume === 0) {
    applyAudio();
    return;
  }
  const activated = !navigator.userActivation || navigator.userActivation.hasBeenActive;
  if (!activated) {
    audio.blocked = true;
    applyAudio();
    return;
  }
  try {
    player.unMute();
    player.setVolume(audio.volume);
    player.playVideo();
  } catch (error) { /* oynatıcı kapanmış */ }
  window.setTimeout(() => {
    if (!player.getPlayerState || player !== audioSource()) return;
    const states = window.YT && window.YT.PlayerState;
    const playing = states && player.getPlayerState() === states.PLAYING;
    // Otomatik oynatma politikası sesli oynatmayı durdurduysa (NotAllowedError karşılığı) sessiz devam et.
    if (!playing || (player.isMuted && player.isMuted())) {
      audio.blocked = true;
      try {
        player.mute();
        player.playVideo();
      } catch (error) { /* oynatıcı kapanmış */ }
    }
    applyAudio();
  }, 1200);
}

function ensureSlot(parent, id) {
  let slot = document.getElementById(id);
  if (!slot && parent) {
    slot = document.createElement("div");
    slot.id = id;
    slot.style.width = "100%";
    slot.style.height = "100%";
    parent.appendChild(slot);
  }
  return slot;
}

function createPlayer(elementId, videoId, start, host, report) {
  const player = new window.YT.Player(elementId, {
    videoId: videoId,
    host: "https://www.youtube-nocookie.com",
    playerVars: {
      autoplay: 1,
      mute: 1,
      rel: 0,
      start: Math.max(0, Math.floor(start || 0)),
      // Kontroller herkese açık: ses ve tam ekran yereldir. Oynat/duraklat/sar yalnız yayını
      // yönetenden odaya yayılır; diğerlerinde bir sonraki senkronda odaya geri dönülür.
      controls: 1,
      disablekb: 0,
      fs: 1,
      modestbranding: 1,
      playsinline: 1,
      enablejsapi: 1,
      origin: window.location.origin || undefined,
    },
    events: {
      onReady: (event) => {
        event.target.mute();
        noteAnchor(start, true);
        event.target.seekTo(Math.max(0, start || 0), true);
        event.target.playVideo();
        paintHostChrome();
        startWithSound(event.target);
      },
      onStateChange: report ? onWallState : undefined,
    },
  });
  return player;
}

function showWallSurface(resolved, state, paintNote) {
  if (!wallMount || !screenMesh) {
    queuedMedia = { type: "screen_media", mode: resolved.mode, url: resolved.url, title: resolved.title };
    screenNote("Duvar ekranı henüz hazır değil.");
    return false;
  }
  if (!applyingRemote && currentWebUrl === resolved.url && screenMode === resolved.mode && Date.now() - lastWallAt < 500) {
    return true;
  }
  stopShare();
  clearYoutube();
  const surfaceMode = resolved.mode === "webview"
    ? "webview"
    : (resolved.mode === "page" || resolved.mode === "blocked"
      ? (isElectronDesktop() ? "webview" : "web")
      : resolved.mode);
  if (state) roomScreen = state;
  else if (!applyingRemote) {
    roomScreen = {
      type: surfaceMode,
      mode: surfaceMode,
      url: resolved.url,
      title: resolved.title || "Video",
      host_id: (founder && founder.userData && (founder.userData.userId || founder.userData.peerId)) || "",
      is_playing: true,
      playing: true,
      updated_at: Date.now() / 1000,
    };
  }
  screenMode = surfaceMode;
  currentWebUrl = resolved.url;
  currentVideoId = "";
  window.officeWallVideoId = "";
  applyScreenMap(screenTexture, false);
  youtubeObject.visible = true;
  youtubeObject.element.style.display = "block";
  youtubeObject.element.style.visibility = "visible";
  youtubeObject.element.style.zIndex = "2";
  if (css3d) css3d.domElement.style.display = "block";
  const ytSlot = document.getElementById("wall-youtube");
  if (ytSlot) ytSlot.hidden = true;
  const card = document.getElementById("wall-web-card");
  const embed = document.getElementById("wall-embed");
  const video = document.getElementById("wall-video");
  if (surfaceMode === "video") {
    if (card) card.hidden = true;
    if (embed) {
      embed.hidden = true;
      embed.src = "about:blank";
    }
    closeWallBrowserLayer();
    playWallVideoUrl(resolved.url);
  } else if (surfaceMode === "webview") {
    if (embed) {
      embed.hidden = true;
      embed.src = "about:blank";
    }
    if (video) {
      video.hidden = true;
      video.removeAttribute("src");
      video.load();
    }
    destroyHls();
    const board = wallWebCard();
    if (board) {
      board.hidden = false;
      const title = document.getElementById("wall-web-card-title");
      const hint = document.getElementById("wall-web-card-hint");
      if (title) title.textContent = resolved.host || resolved.title || "Web sayfası";
      if (hint) hint.textContent = "Sayfa duvar katmanına yükleniyor…";
    }
    openWallBrowserLayer(resolved.url).then((ok) => {
      if (!ok) {
        if (hintEl()) hintEl().textContent = "Katman açılamadı. Sekme yansıtmayı dene.";
        if (!applyingRemote) {
          if (isElectronDesktop()) openPopoutAndShare(resolved.url, state);
          else wallNeedsDesktopApp();
        }
        return;
      }
      openTheater();
    });
  } else if (surfaceMode === "embed") {
    closeWallBrowserLayer();
    if (card) card.hidden = true;
    if (video) {
      video.hidden = true;
      video.removeAttribute("src");
      video.load();
    }
    if (!isSafeEmbedUrl(resolved.url)) {
      screenNote("Bu gömme adresi güvenli listede değil.");
      return false;
    }
    const frame = wallEmbedFrame();
    if (frame) {
      frame.hidden = false;
      frame.src = resolved.url;
    }
  } else {
    closeWallBrowserLayer();
    if (embed) {
      embed.hidden = true;
      embed.src = "about:blank";
    }
    if (video) {
      video.hidden = true;
      video.removeAttribute("src");
      video.load();
    }
    const board = wallWebCard();
    if (board) {
      board.hidden = false;
      const title = document.getElementById("wall-web-card-title");
      const hint = document.getElementById("wall-web-card-hint");
      if (title) title.textContent = resolved.host || resolved.title || "Web videosu";
      if (hint) {
        hint.textContent = "Bu sayfa gömülemiyor. Açılan pencereden video sekmesini seçerek duvara yansıt.";
      }
    }
  }
  function hintEl() { return document.getElementById("wall-web-card-hint"); }
  syncMediaPointer();
  focusMeetingView();
  if (paintNote) screenNote(paintNote);
  if (!applyingRemote) {
    lastWallAt = Date.now();
    mediaOwner = true;
    const announceMode = surfaceMode === "embed" || surfaceMode === "video" || surfaceMode === "webview"
      ? surfaceMode
      : "web";
    announceMedia({
      action: "screen_media",
      type: "screen_media",
      mode: announceMode,
      url: resolved.url,
      title: resolved.title || "Video",
      playing: true,
      isPlaying: true,
      timestamp: 0,
    });
  }
  miniScreenDismissed = false;
  paintPipRestore();
  if (typeof window.paintStageMedia === "function") {
    window.paintStageMedia({ mode: screenMode, url: resolved.url });
  }
  // Video / gömme: sinema penceresini içerikle aç (siyah boş PIP olmasın).
  if (surfaceMode === "video" || surfaceMode === "embed") {
    window.setTimeout(() => openTheater(), 60);
  }
  return true;
}

function wallNeedsDesktopApp() {
  const api = window.bcdDesktop || window.electronAPI;
  const hasShell = Boolean(api && (api.isDesktop || api.isElectron));
  const hasTv = Boolean(api && (typeof api.openTvWindow === "function" || typeof api.wallPopoutOpen === "function"));
  // Masaüstü açık ama eski sürüm: TV IPC yok → güncelleme iste.
  const msg = hasShell && !hasTv
    ? "ComWit sürümün eski — Web TV için uygulamayı güncelle (BCD-Ofis-Setup ile yeniden kur / yeniden başlat)."
    : "Web TV yalnız ComWit masaüstü uygulamasında açılır (uygulama içi pencere → duvar). Tarayıcıda link açılmaz.";
  screenNote(msg);
  if (window.bcdToast) window.bcdToast(msg, "error");
  return false;
}

async function openPopoutAndShare(url, state) {
  if (!screenMesh) return false;
  const href = String(url || "").trim();
  const now = Date.now();
  // Canlı aynı yayın kısa sürede tekrar tıklanınca yoksay; kapattıktan sonra her zaman yeniden aç.
  const live = screenMode === "share" && shareStream
    && shareStream.getVideoTracks().some((track) => track.readyState === "live");
  if (wallPopoutBusy) return false;
  if (live && href && href === lastWallPopoutUrl && now - lastWallPopoutAt < 2500) return true;

  // Önceki TV/paylaşımı temizle — çıkınca tekrar açılmama bug'ını keser.
  stopShare();
  clearYoutube();
  closeWallBrowserLayer();
  currentWebUrl = href;
  wallPopoutBusy = true;
  lastWallPopoutUrl = href;
  lastWallPopoutAt = now;
  const api = window.bcdDesktop || window.electronAPI;
  const board = wallWebCard();
  if (board) {
    board.hidden = false;
    const title = document.getElementById("wall-web-card-title");
    const hint = document.getElementById("wall-web-card-hint");
    if (title) title.textContent = "BCD TV";
    if (hint) hint.textContent = "Uygulama içi TV açılıyor, duvara yansıtılıyor…";
  }
  screenNote("BCD TV penceresi açılıyor…");
  try {
    const openTv = api && (api.openTvWindow || api.wallPopoutOpen);
    if (!api || typeof openTv !== "function") {
      return wallNeedsDesktopApp();
    }
    // Eski TV penceresi kaldıysa kapatıp taze yükle.
    if (typeof api.wallPopoutClose === "function") {
      try { await api.wallPopoutClose(); } catch (_) { /* yok */ }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    let opened = null;
    let openErr = "";
    try {
      opened = await openTv.call(api, href);
    } catch (error) {
      openErr = String((error && error.message) || error || "ipc");
      opened = null;
    }
    if (!(opened && opened.ok !== false)) {
      try {
        if (typeof api.wallPopoutSource === "function") {
          const existing = await api.wallPopoutSource();
          if (existing && (existing.ok || existing.sourceId)) {
            opened = { ok: true, sourceId: existing.sourceId || "", title: existing.title || "BCD TV" };
          }
        }
      } catch (_) { /* yok */ }
    }
    if (!(opened && opened.ok !== false)) {
      resetWallPopoutGate();
      screenNote(openErr ? ("TV penceresi açılamadı: " + openErr) : "TV penceresi açılamadı.");
      return false;
    }
    wallPopoutOn = true;
    watchWallPopoutClosed();
    if (opened.href) screenNote("BCD TV: " + String(opened.href).slice(0, 96));
    let sourceId = String((opened && opened.sourceId) || "");
    try {
      if (typeof api.wallPopoutSource === "function") {
        const fresh = await api.wallPopoutSource();
        if (fresh && fresh.sourceId) sourceId = String(fresh.sourceId);
      }
    } catch (_) { /* yok */ }
    if (applyingRemote) return true;
    let stream = null;
    if (sourceId) {
      for (let attempt = 0; attempt < 4 && !stream; attempt += 1) {
        try {
          stream = await captureDesktopSource(sourceId);
        } catch (_) {
          stream = null;
          await new Promise((resolve) => setTimeout(resolve, 400));
          try {
            if (typeof api.wallPopoutSource === "function") {
              const fresh = await api.wallPopoutSource();
              if (fresh && fresh.sourceId) sourceId = String(fresh.sourceId);
            }
          } catch (_) { /* yok */ }
        }
      }
    }
    const shareOpts = {
      keepPopout: true,
      shareUrl: href,
      shareTitle: (state && state.title) || "Web TV",
      successNote: "TV penceresi duvarda yansıtılıyor.",
    };
    if (!stream) {
      // Ses kapalı: odadaki diğerleri kamera sanmasın; BCD TV penceresini seç.
      currentWebUrl = href;
      const ok = await startScreenShare({
        audio: false,
        preferWindow: true,
        keepPopout: true,
        hint: "BCD TV penceresini seç — duvara bağlanıyor…",
        successNote: shareOpts.successNote,
      });
      if (ok) {
        // startScreenShare shareUrl bilmez; odaya URL'yi yeniden duyur.
        announceMedia({
          mode: "share",
          url: href,
          title: shareOpts.shareTitle,
          isPlaying: true,
          playing: true,
        });
        openTheater();
        return true;
      }
      screenNote("BCD TV penceresi açık — duvara yansıtılamadı. Videoyu o pencereden izle.");
      if (window.bcdToast) window.bcdToast("TV penceresi açıldı. Duvar yansıtması bağlanamadı.", "error");
      return true;
    }
    await applyShareStream(stream, shareOpts);
    openTheater();
    return true;
  } catch (error) {
    resetWallPopoutGate();
    const reason = shareFailure(error);
    screenNote(reason);
    if (window.bcdToast) window.bcdToast(reason, "error");
    return false;
  } finally {
    wallPopoutBusy = false;
  }
}

async function mirrorPageToWall(url, state) {
  if (isElectronDesktop()) {
    return openPopoutAndShare(url, state);
  }
  return wallNeedsDesktopApp();
}

function showWallWeb(input, state) {
  const resolved = resolveWallMedia(input);
  if (!resolved) {
    screenNote("Bağlantı okunamadı. YouTube, Vimeo, Streamable, .mp4 veya .m3u8 linki yapıştırın.");
    return false;
  }
  if (resolved.mode === "youtube") {
    showWallYoutube(resolved.url || resolved.id, 0, state);
    return true;
  }
  if (resolved.mode === "video") {
    return showWallSurface(resolved, state, isHlsUrl(resolved.url) ? "HLS akışı duvarda açıldı." : "Video duvarda açıldı.");
  }
  if (resolved.mode === "embed") {
    return showWallSurface(resolved, state, "Video gömmesi duvarda açıldı.");
  }
  // Genel web: uygulama içi BCD TV → duvar + sesli odadaki herkese WebRTC.
  if (!isElectronDesktop()) return wallNeedsDesktopApp();
  openPopoutAndShare(resolved.url, state || {
    mode: "share",
    url: resolved.url,
    title: resolved.title || resolved.host || "Web TV",
  });
  return true;
}

function showWallYoutube(input, startAt, state) {
  const raw = String(input || "").trim();
  const id = youtubeId(raw) || (/^[A-Za-z0-9_-]{6,16}$/.test(raw) ? raw : "");
  if (!id) {
    // YouTube değilse web/video olarak dene (TV'de paylaş).
    if (showWallWeb(raw, state)) return;
    screenNote("YouTube veya web bağlantısı okunamadı.");
    return;
  }
  if (!wallMount || !screenMesh) {
    queuedMedia = { type: "screen_media", mode: "youtube", video_id: id, url: raw, timestamp: startAt || 0 };
    screenNote("Duvar ekranı henüz hazır değil.");
    return;
  }
  if (!applyingRemote && currentVideoId === id && wallPlayer && Date.now() - lastWallAt < 500) return;
  const start = Math.max(0, Number(startAt) || 0);
  // Aynı video yeniden senkronlanırken (ör. sunucudan gelen her screen_sync) kamera oynatılmaz.
  const freshVideo = currentVideoId !== id;
  if (state) roomScreen = state;
  else if (!applyingRemote) {
    roomScreen = {
      type: "youtube",
      mode: "youtube",
      video_id: id,
      host_id: (founder && founder.userData && (founder.userData.userId || founder.userData.peerId)) || "",
      is_playing: true,
      position_sec: start,
      updated_at: Date.now() / 1000,
    };
  }
  stopShare();
  clearWebSurface();
  screenMode = "youtube";
  currentVideoId = id;
  currentVideoStart = start;
  window.officeWallVideoId = id;
  applyScreenMap(screenTexture, false);
  const ytSlot = document.getElementById("wall-youtube");
  if (ytSlot) ytSlot.hidden = false;
  youtubeObject.visible = true;
  youtubeObject.element.style.display = "block";
  youtubeObject.element.style.visibility = "visible";
  youtubeObject.element.style.zIndex = "2";
  if (css3d) css3d.domElement.style.display = "block";
  const token = ++playerToken;
  const host = isWallHost(roomScreen);
  loadYoutubeApi().then(() => {
    if (token !== playerToken || !window.YT || !window.YT.Player) return;
    if (wallPlayer && wallPlayer.destroy) {
      try { wallPlayer.destroy(); } catch (error) { /* yenileniyor */ }
    }
    if (pipPlayer && pipPlayer.destroy) {
      try { pipPlayer.destroy(); } catch (error) { /* yenileniyor */ }
    }
    ensureSlot(wallMount, "wall-youtube");
    const pipBox = document.querySelector(".screen-pip-frame");
    ensureSlot(pipBox, "screen-pip-youtube");
    isRemoteSync = true;
    wallPlayer = createPlayer("wall-youtube", id, start, host, true);
    pipPlayer = createPlayer("screen-pip-youtube", id, start, host, true);
    window.setTimeout(() => { isRemoteSync = false; }, 800);
    paintHostChrome();
  }).catch(() => screenNote("YouTube oynatıcısı yüklenemedi."));
  syncMediaPointer();
  if (freshVideo) focusMeetingView();
  screenNote(host ? "Videoyu siz yönetiyorsunuz. Duraklatma ve sarma odadaki herkese gider." : "Yayın sahibi oynatıyor. Ses düzeyini yerelde açabilirsiniz.");
  if (!applyingRemote) {
    lastWallAt = Date.now();
    mediaOwner = true;
    announceMedia({
      action: "screen_media",
      type: "screen_media",
      mode: "youtube",
      youtubeId: id,
      video_id: id,
      url: /^https?:\/\//i.test(raw) ? raw : "https://www.youtube.com/watch?v=" + id,
      title: "YouTube",
      playing: true,
      isPlaying: true,
      currentTime: Math.floor(start),
      timestamp: Math.floor(start),
    });
  }
  miniScreenDismissed = false;
  paintPipRestore();
  if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "youtube", video_id: id, timestamp: Math.floor(start) });
}

function setWallMedia(payload) {
  if (!payload) return;
  const video = payload.video_id || payload.youtubeId || youtubeId(payload.url);
  const webUrl = String(payload.url || "").trim();
  const closing = payload.mode === "board" || payload.mode === "default" || (payload.playing === false && !video && !webUrl);
  if (!closing && (payload.mode === "web" || payload.mode === "video" || payload.mode === "embed" || payload.mode === "webview") && webUrl) {
    roomScreen = payload;
    if (currentWebUrl === webUrl && (screenMode === "web" || screenMode === "video" || screenMode === "embed" || screenMode === "webview")) return;
    if (payload.mode === "webview" || (payload.mode === "web" && isElectronDesktop())) {
      showWallSurface({ mode: "webview", url: webUrl, title: payload.title || "Web" }, payload, "");
      return;
    }
    showWallWeb(webUrl, payload);
    return;
  }
  const playing = !closing && Boolean(video) && (
    payload.mode === "youtube" || payload.type === "youtube" || payload.type === "screen_media" || payload.type === "media_update" || payload.action === "screen_media"
  );
  if (playing) {
    roomScreen = payload;
    if (currentVideoId === video && wallPlayer) {
      syncPlayers(payload);
      return;
    }
    showWallYoutube(video, livePosition(payload), payload);
    return;
  }
  if (payload.mode === "share") {
    screenMode = "share";
    miniScreenDismissed = false;
    screenNote("Ekran paylaşımı odadaki herkesin duvarında.");
    if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "share" });
    paintPipRestore();
    return;
  }
  if (closing) showBoard("");
}

function playYoutube(input, startAt) {
  showWallYoutube(input, startAt);
}

function buildYoutubeLayer(host, canvas) {
  css3d = new CSS3DRenderer();
  css3d.domElement.style.position = "absolute";
  css3d.domElement.style.inset = "0";
  css3d.domElement.style.pointerEvents = "none";
  host.insertBefore(css3d.domElement, canvas);
  const mount = document.createElement("div");
  wallMount = mount;
  mount.style.width = "1920px";
  mount.style.height = "1080px";
  mount.style.overflow = "hidden";
  mount.style.background = "#0c1428";
  mount.style.pointerEvents = "none";
  mount.style.position = "relative";
  ensureSlot(mount, "wall-youtube");
  const lock = document.createElement("div");
  lock.id = "wall-lock";
  lock.className = "wall-lock";
  lock.hidden = true;
  mount.appendChild(lock);
  const wallStop = document.createElement("button");
  wallStop.id = "wall-media-stop";
  wallStop.type = "button";
  wallStop.textContent = "✕ Videoyu / Yayını Kapat";
  wallStop.style.position = "absolute";
  wallStop.style.top = "16px";
  wallStop.style.right = "16px";
  wallStop.style.zIndex = "3";
  wallStop.style.border = "0";
  wallStop.style.borderRadius = "14px";
  wallStop.style.background = "#da373c";
  wallStop.style.color = "#fff";
  wallStop.style.font = "700 28px sans-serif";
  wallStop.style.padding = "14px 22px";
  wallStop.style.pointerEvents = "auto";
  wallStop.style.cursor = "pointer";
  wallStop.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    showBoard("Durum panosu açık.");
  });
  mount.appendChild(wallStop);
  youtubeObject = new CSS3DObject(mount);
  youtubeObject.position.set(SCREEN_X + 0.08, SCREEN_Y, SCREEN_Z);
  youtubeObject.rotation.y = Math.PI / 2;
  youtubeObject.scale.set(SCREEN_WIDTH / 1920, SCREEN_HEIGHT / 1080, SCREEN_WIDTH / 1920);
  youtubeObject.visible = false;
  scene.add(youtubeObject);
}

function screenFacesCamera() {
  if (!screenMesh || !camera) return false;
  screenMesh.getWorldQuaternion(screenQuat);
  screenNormal.set(0, 0, 1).applyQuaternion(screenQuat);
  screenMesh.getWorldPosition(screenPoint);
  screenToCamera.subVectors(camera.position, screenPoint);
  return screenNormal.dot(screenToCamera) > 0.2;
}

function screenInFrame() {
  if (!screenMesh || !camera || !screenFacesCamera()) return false;
  camera.updateMatrixWorld();
  screenProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  screenFrustum.setFromProjectionMatrix(screenProj);
  if (!screenFrustum.intersectsObject(screenMesh)) return false;
  screenMesh.getWorldPosition(screenPoint);
  screenPoint.project(camera);
  return screenPoint.z >= -1 && screenPoint.z <= 1 && Math.abs(screenPoint.x) < 0.82 && Math.abs(screenPoint.y) < 0.82;
}

function ensureScreenPip(host) {
  if (!host || document.getElementById("screen-pip")) return;
  const pip = document.createElement("aside");
  pip.id = "screen-pip";
  pip.className = "screen-pip hidden";
  pip.setAttribute("aria-label", "Kadraj dışı yayın");
  const frameBox = document.createElement("div");
  frameBox.className = "screen-pip-frame";
  const iframe = document.createElement("div");
  iframe.id = "screen-pip-youtube";
  iframe.title = "YouTube yayını";
  const web = document.createElement("iframe");
  web.id = "screen-pip-web";
  web.title = "Web / gömülü yayın";
  web.allow = "autoplay; fullscreen; picture-in-picture";
  web.setAttribute("allowfullscreen", "true");
  web.referrerPolicy = "strict-origin-when-cross-origin";
  web.hidden = true;
  const note = document.createElement("div");
  note.id = "screen-pip-note";
  note.hidden = true;
  note.style.cssText = "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:1.2rem;text-align:center;color:#d7ddf0;background:#0c1428;font:600 0.95rem/1.4 system-ui,sans-serif;z-index:2;";
  const volume = document.createElement("div");
  volume.className = "screen-pip-volume";
  const mute = document.createElement("button");
  mute.type = "button";
  mute.id = "screen-pip-mute";
  mute.textContent = "Sesi Aç";
  const slider = document.createElement("input");
  slider.type = "range";
  slider.id = "screen-pip-volume";
  slider.min = "0";
  slider.max = "100";
  slider.value = "80";
  slider.setAttribute("aria-label", "Yerel ses");
  volume.append(mute, slider);
  const video = document.createElement("video");
  video.id = "screen-pip-share";
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.controls = true;
  frameBox.append(iframe, web, video, note);
  const actions = document.createElement("div");
  actions.className = "screen-pip-actions";
  const focus = document.createElement("button");
  focus.type = "button";
  focus.id = "screen-pip-focus";
  focus.textContent = "Odaya Odaklan";
  const close = document.createElement("button");
  close.type = "button";
  close.id = "screen-pip-close";
  close.textContent = "Kapat";
  actions.append(focus, close);
  pip.append(frameBox, volume, actions);
  host.appendChild(pip);
  mute.addEventListener("click", () => {
    const silent = audio.muted || audio.blocked || audio.volume === 0;
    setAudio({ muted: !silent, blocked: false, volume: silent && audio.volume === 0 ? 80 : audio.volume });
  });
  slider.addEventListener("input", () => {
    const volume = Number(slider.value) || 0;
    setAudio({ volume, muted: volume === 0, blocked: false });
  });
  paintAudioControls();
  focus.addEventListener("click", () => {
    if (theater) closeTheater();
    focusMeeting();
  });
  close.addEventListener("click", () => {
    if (pip.classList.contains("is-theater")) {
      closeTheater();
      return;
    }
    miniScreenDismissed = true;
    showPip(false);
    paintPipRestore();
  });
}

function ensurePipRestore(host) {
  if (!host || document.getElementById("screen-pip-restore")) return;
  const button = document.createElement("button");
  button.type = "button";
  button.id = "screen-pip-restore";
  button.className = "screen-pip-restore";
  button.hidden = true;
  button.textContent = "Küçük Ekranı Göster";
  button.addEventListener("click", () => {
    miniScreenDismissed = false;
    syncPipMedia();
    showPip(true);
    paintPipRestore();
  });
  host.appendChild(button);
}

function paintPipRestore() {
  const button = document.getElementById("screen-pip-restore");
  if (!button) return;
  const active = (screenMode === "youtube" && currentVideoId) || screenMode === "share" || ((screenMode === "web" || screenMode === "video" || screenMode === "embed" || screenMode === "webview") && currentWebUrl);
  button.hidden = !(active && miniScreenDismissed && !theater);
}

// ---- Sinema penceresi: duvardaki yayının büyük, doğrudan kontrol edilebilen hâli ----
let theater = false;

function openTheater() {
  ensureScreenPip(document.getElementById("office-floor") || document.body);
  const pip = document.getElementById("screen-pip");
  if (!pip) return;
  if (pointerLocked()) releaseLook();
  theater = true;
  miniScreenDismissed = false;
  syncPipMedia();
  pip.classList.add("is-theater");
  showPip(true);
  paintPipRestore();
  applyAudio();
  // Stream bir kare gecikmeli gelebilir — sinema ekranını tekrar bağla.
  window.requestAnimationFrame(() => {
    syncPipMedia();
    window.setTimeout(() => syncPipMedia(), 200);
  });
  if (screenMode === "webview") {
    window.requestAnimationFrame(() => syncWallBrowserBounds(true));
  }
}

function closeTheater() {
  const pip = document.getElementById("screen-pip");
  theater = false;
  if (pip) pip.classList.remove("is-theater");
  updateScreenPip();
  if (screenMode === "webview") syncWallBrowserBounds(true);
}
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && theater) closeTheater();
});

function syncPipMedia() {
  const iframe = document.getElementById("screen-pip-youtube");
  const video = document.getElementById("screen-pip-share");
  let web = document.getElementById("screen-pip-web");
  let note = document.getElementById("screen-pip-note");
  const frame = document.querySelector(".screen-pip-frame");
  if (!iframe || !video) return;
  if (!web && frame) {
    web = document.createElement("iframe");
    web.id = "screen-pip-web";
    web.title = "Web / gömülü yayın";
    web.allow = "autoplay; fullscreen; picture-in-picture";
    web.setAttribute("allowfullscreen", "true");
    web.hidden = true;
    frame.appendChild(web);
  }
  if (!note && frame) {
    note = document.createElement("div");
    note.id = "screen-pip-note";
    note.hidden = true;
    note.style.cssText = "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:1.2rem;text-align:center;color:#d7ddf0;background:#0c1428;font:600 0.95rem/1.4 system-ui,sans-serif;z-index:2;";
    frame.appendChild(note);
  }
  const hideAll = () => {
    iframe.hidden = true;
    video.hidden = true;
    if (web) {
      web.hidden = true;
    }
    if (note) note.hidden = true;
  };
  if (screenMode === "youtube" && currentVideoId) {
    hideAll();
    iframe.hidden = false;
    if (web && web.src && web.src !== "about:blank") web.src = "about:blank";
    return;
  }
  if (screenMode === "share") {
    hideAll();
    video.hidden = false;
    video.removeAttribute("hidden");
    video.controls = false;
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    video.style.display = "block";
    video.style.visibility = "visible";
    video.style.opacity = "1";
    video.style.zIndex = "3";
    if (web && web.src && web.src !== "about:blank") web.src = "about:blank";
    const stream = shareStream || (shareVideo && shareVideo.srcObject);
    if (stream) {
      if (video.srcObject !== stream) video.srcObject = stream;
      const playPip = () => {
        const run = video.play();
        if (run && typeof run.catch === "function") run.catch(() => {});
      };
      if (video.readyState >= 2) playPip();
      else video.addEventListener("loadeddata", playPip, { once: true });
      playPip();
    } else if (note) {
      note.hidden = false;
      note.textContent = "Yayın görüntüsü bağlanıyor… BCD TV penceresi açıksa oradan izleyebilirsin.";
    }
    return;
  }
  if (screenMode === "video" && currentWebUrl) {
    hideAll();
    video.hidden = false;
    video.controls = true;
    if (video.srcObject) video.srcObject = null;
    if (video.dataset.wallSrc !== currentWebUrl) {
      video.dataset.wallSrc = currentWebUrl;
      if (isHlsUrl(currentWebUrl)) {
        // Theater videosuna ayrı HLS; duvar oynatıcısı showWallSurface'te kalır.
        let pipHls = video._bcdHls;
        if (pipHls) {
          try { pipHls.destroy(); } catch (error) { /* yok */ }
          video._bcdHls = null;
        }
        loadHlsApi().then((Hls) => {
          if (!Hls || !Hls.isSupported()) {
            video.src = currentWebUrl;
            video.play().catch(() => {});
            return;
          }
          pipHls = new Hls({ enableWorker: true, lowLatencyMode: true });
          video._bcdHls = pipHls;
          pipHls.loadSource(currentWebUrl);
          pipHls.attachMedia(video);
          pipHls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
        }).catch(() => {
          video.src = currentWebUrl;
          video.play().catch(() => {});
        });
      } else {
        video.src = currentWebUrl;
        video.play().catch(() => {});
      }
    } else {
      video.play().catch(() => {});
    }
    return;
  }
  if ((screenMode === "embed" || screenMode === "web") && currentWebUrl && web) {
    hideAll();
    web.hidden = false;
    if (web.src !== currentWebUrl) web.src = currentWebUrl;
    return;
  }
  if (screenMode === "webview" && currentWebUrl) {
    hideAll();
    if (note) {
      note.hidden = false;
      note.textContent = wallBrowserOn
        ? "Sayfa duvar katmanında açık. Kamerayı ekrana çevir veya bu pencerede izle."
        : "Sayfa katmanı açılamadı. «Duvara Ekran Yansıt» ile sekme paylaş.";
    }
    // Electron BrowserView theater frame'e hizalanır.
    syncWallBrowserBounds(true);
    return;
  }
  hideAll();
}

// ---- Alttaki yüzen barda yayın kontrolleri ----
// Duvardaki oynatıcı 3D sahnenin arkasında kaldığı için oynat/duraklat, ses ve tam ekran buradan yönetilir.

function roomPlaying() {
  return Boolean(roomScreen && (roomScreen.is_playing || roomScreen.playing));
}

function paintMediaBar() {
  const bar = document.getElementById("meet-media");
  if (!bar) return;
  const active = (screenMode === "youtube" && currentVideoId) || screenMode === "share" || ((screenMode === "web" || screenMode === "video" || screenMode === "embed" || screenMode === "webview") && currentWebUrl);
  const host = isWallHost(roomScreen);
  const silent = audio.muted || audio.blocked || audio.volume === 0;
  const key = [active, screenMode, host, roomPlaying(), silent, audio.volume, currentWebUrl].join("|");
  if (key === mediaBarState.key) return;
  mediaBarState.key = key;
  bar.hidden = !active;
  const play = document.getElementById("media-play");
  if (play) {
    play.hidden = screenMode !== "youtube";
    play.disabled = !host;
    play.dataset.tip = host ? (roomPlaying() ? "Duraklat" : "Oynat") : "Yayını açan kişi yönetir";
    play.querySelector(".media-icon-pause").hidden = !roomPlaying();
    play.querySelector(".media-icon-play").hidden = roomPlaying();
  }
  const mute = document.getElementById("media-mute");
  if (mute) {
    mute.hidden = screenMode !== "youtube";
    mute.dataset.tip = silent ? "Sesi aç" : "Sesi kapat";
    mute.querySelector(".media-icon-on").hidden = silent;
    mute.querySelector(".media-icon-off").hidden = !silent;
  }
  const range = document.getElementById("media-volume");
  if (range) {
    range.hidden = screenMode !== "youtube";
    if (Number(range.value) !== audio.volume) range.value = String(audio.volume);
  }
}

function bindMediaBar() {
  const play = document.getElementById("media-play");
  if (play && !play.dataset.bound) {
    play.dataset.bound = "1";
    play.addEventListener("click", () => {
      if (!isWallHost(roomScreen)) return;
      // Oynatıcı durum değişimini (onWallState) odaya yayar; diğerleri senkronla takip eder.
      const player = wallPlayer || pipPlayer;
      if (!player || !player.playVideo) return;
      if (roomPlaying()) player.pauseVideo();
      else player.playVideo();
    });
  }
  const mute = document.getElementById("media-mute");
  if (mute && !mute.dataset.bound) {
    mute.dataset.bound = "1";
    mute.addEventListener("click", () => {
      const silent = audio.muted || audio.blocked || audio.volume === 0;
      setAudio({ muted: !silent, blocked: false, volume: silent && audio.volume === 0 ? 80 : audio.volume });
      const source = audioSource();
      if (!silent || !source || !source.playVideo) return;
      if (roomPlaying()) source.playVideo();
    });
  }
  const range = document.getElementById("media-volume");
  if (range && !range.dataset.bound) {
    range.dataset.bound = "1";
    range.addEventListener("input", () => {
      const volume = Number(range.value) || 0;
      setAudio({ volume, muted: volume === 0, blocked: false });
    });
  }
  const full = document.getElementById("media-full");
  if (full && !full.dataset.bound) {
    full.dataset.bound = "1";
    full.addEventListener("click", () => {
      // Tam ekran: mini oynatıcı çerçevesi büyütülür (YouTube veya ekran paylaşımı).
      miniScreenDismissed = false;
      syncPipMedia();
      showPip(true);
      paintPipRestore();
      const frame = document.querySelector(".screen-pip-frame");
      if (frame && frame.requestFullscreen) frame.requestFullscreen().catch(() => {});
    });
  }
}

// Mini oynatıcı açılıp kapanınca ses kaynağı da el değiştirir.
function showPip(visible) {
  const pip = document.getElementById("screen-pip");
  if (!pip) return;
  const was = !pip.classList.contains("hidden");
  pip.classList.toggle("hidden", !visible);
  if (was !== visible) applyAudio();
}

function updateScreenPip() {
  const pip = document.getElementById("screen-pip");
  if (!pip) return;
  const active = screenMode === "youtube" || screenMode === "share" || screenMode === "web" || screenMode === "video" || screenMode === "embed" || screenMode === "webview";
  if (!active) {
    miniScreenDismissed = false;
    if (theater) closeTheater();
    showPip(false);
    paintPipRestore();
    return;
  }
  if (theater) {
    syncPipMedia();
    showPip(true);
    paintPipRestore();
    return;
  }
  if (document.fullscreenElement && document.fullscreenElement.closest && document.fullscreenElement.closest("#screen-pip")) {
    showPip(true);
    paintPipRestore();
    return;
  }
  // Büyük ekran kadrajdaysa mini gerekmez; dismissed bayrağı kamera/WASD ile asla sıfırlanmaz.
  if (screenInFrame()) {
    showPip(false);
    paintPipRestore();
    return;
  }
  if (miniScreenDismissed) {
    showPip(false);
    paintPipRestore();
    return;
  }
  syncPipMedia();
  showPip(true);
  paintPipRestore();
}

function speakerLabel(item) {
  const name = String((item && item.name) || "").trim();
  const id = item && item.id;
  const who = window.officeIdentity || {};
  const selfName = String(who.name || "").trim();
  if (!item.agent && founderLabel && (name === selfName || (id && founder && founder.userData && founder.userData.peerId === id))) return founderLabel;
  for (const entry of remotes.values()) {
    const goal = entry.goal || {};
    if ((id && goal.id === id) || (name && goal.name === name)) return entry.badge;
  }
  const folded = name.toLocaleLowerCase("tr");
  const rooms = document.querySelectorAll("#office-floor .office-room");
  for (const room of rooms) {
    const role = String(room.dataset.role || "").toLocaleLowerCase("tr");
    const title = String(room.dataset.title || "").toLocaleLowerCase("tr");
    if (folded && (role.includes(folded) || folded.includes(role) || title.includes(folded))) return room.querySelector(".role-tag");
  }
  if (!item.agent && founderLabel && name && selfName && name === selfName) return founderLabel;
  return null;
}

function showOfficeChatBubble(item) {
  const host = speakerLabel(item || {});
  if (!host) return;
  const raw = String(item.text || "").replace(/\s+/g, " ").trim();
  if (!raw) return;
  host.style.position = "relative";
  let bubble = host.querySelector(":scope > .avatar-bubble");
  if (!bubble) {
    bubble = document.createElement("span");
    bubble.className = "avatar-bubble";
    host.appendChild(bubble);
  }
  bubble.textContent = raw.length > 140 ? raw.slice(0, 139) + "…" : raw;
  bubble.classList.remove("is-out");
  clearTimeout(bubble._hide);
  clearTimeout(bubble._drop);
  bubble._hide = setTimeout(() => {
    bubble.classList.add("is-out");
    bubble._drop = setTimeout(() => bubble.remove(), 480);
  }, 6000);
}
window.showOfficeChatBubble = showOfficeChatBubble;

// 3D odada değilken döngü tamamen durur (CPU/GPU harcamaz); oda açılınca yeniden başlar.
let loopRunning = false;

// ---- Grafik kalitesi (Ayarlar > Görünüm > 3D grafik kalitesi; modules/perf.js) ----
// Düşük: DPR 1, gölge yok, AA yok, minimum ışık, seyrek etiket güncelleme. Orta: DPR ≤ 1.25, 512 px gölge.
// Yüksek: DPR ≤ 1.5, 2048 px gölge. Kalite değişince antialias dışındaki her şey canlı uygulanır.
let labelEvery = 1;
const FALLBACK_GFX = { dpr: 1.5, shadows: true, shadowMap: 2048, antialias: true, lights: "full", labelEvery: 1 };

function gfxProfile() {
  const profile = window.bcdPerf ? window.bcdPerf.profile() : FALLBACK_GFX;
  labelEvery = profile.labelEvery || 1;
  return profile;
}

function applyGfx() {
  if (!renderer || !scene) return;
  const gfx = gfxProfile();
  const ratio = Math.min(window.devicePixelRatio || 1, gfx.dpr);
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  const shadowsChanged = renderer.shadowMap.enabled !== gfx.shadows;
  renderer.shadowMap.enabled = gfx.shadows;
  if (officeSun) {
    officeSun.castShadow = gfx.shadows;
    const size = gfx.shadowMap || 512;
    if (officeSun.shadow.mapSize.x !== size) {
      officeSun.shadow.mapSize.set(size, size);
      if (officeSun.shadow.map) { officeSun.shadow.map.dispose(); officeSun.shadow.map = null; }
    }
  }
  // Işık sayısı: düşük modda yalnız ortam + ana ışık (shader'lar yeniden derlenir).
  const minimal = gfx.lights === "min";
  const lightsChanged = (officeHemi && officeHemi.visible === minimal) || (officeRim && officeRim.visible === minimal);
  if (officeHemi) officeHemi.visible = !minimal;
  if (officeRim) officeRim.visible = !minimal;
  if (officeAmbient) officeAmbient.intensity = cinemaLights ? 0.28 : (minimal ? 1.1 : 0.78);
  if (shadowsChanged || lightsChanged) {
    scene.traverse((node) => {
      const list = node.material ? [].concat(node.material) : [];
      list.forEach((material) => { material.needsUpdate = true; });
    });
  }
  resize();
}

window.addEventListener("bcd:perf", applyGfx);
// Sekme yeniden görünür olunca döngü kaldığı yerden devam eder.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && document.body.dataset.view === "office") startLoop();
});

function startLoop() {
  if (loopRunning || !renderer) return;
  loopRunning = true;
  requestAnimationFrame(frame);
}

// Oda görünmez olduktan 20 sn sonra GPU tarafı önbellekler (render listeleri, gölge haritası) bırakılır;
// geri dönünce tembel olarak yeniden kurulur. Geometri / doku sahneyle birlikte yaşar (oda temaları kendi dispose'unu yapar).
let idleReleaseTimer = 0;
function scheduleIdleRelease() {
  if (idleReleaseTimer) return;
  idleReleaseTimer = window.setTimeout(() => {
    idleReleaseTimer = 0;
    const view = document.getElementById("view-office");
    const hidden = !view || view.classList.contains("hidden") || document.hidden;
    if (!hidden || !renderer) return;
    renderer.renderLists.dispose();
    if (officeSun && officeSun.shadow.map) { officeSun.shadow.map.dispose(); officeSun.shadow.map = null; }
    THREE.Cache.clear();
  }, 20000);
}

let lastFrameAt = 0;
let labelTick = 0;
let contextLost = false;

function frame(now) {
  const view = document.getElementById("view-office");
  // Sekme arka plandayken / pencere simge durumundayken döngü tamamen durur (boşta CPU/GPU ≈ 0);
  // görünür olunca visibilitychange döngüyü yeniden başlatır.
  if (!view || view.classList.contains("hidden") || document.hidden) {
    lastFrameAt = 0;
    if (window.bcdPerf) window.bcdPerf.resetFrames();
    scheduleIdleRelease();
    if (pointerLocked()) releaseLook();
    officeWasVisible = false;
    loopRunning = false;
    return;
  }
  if (idleReleaseTimer) { clearTimeout(idleReleaseTimer); idleReleaseTimer = 0; }
  requestAnimationFrame(frame);
  if (contextLost) return;
  if (lastFrameAt && window.bcdPerf) window.bcdPerf.reportFrame(now - lastFrameAt);
  lastFrameAt = now;
  if (!officeWasVisible) {
    officeWasVisible = true;
    onOfficeEntered();
  }
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const time = now * 0.001;
  if (glide) {
    glide.t = Math.min(1, glide.t + (reduced ? 1 : 0.04));
    const eased = glide.t * glide.t * (3 - 2 * glide.t);
    camera.position.lerpVectors(glide.from, glide.to, eased);
    controls.target.lerpVectors(glide.fromTarget, glide.toTarget, eased);
    if (glide.t >= 1) glide = null;
  }
  if (orb && orbFlight) {
    orbFlight.t = Math.min(1, orbFlight.t + (reduced ? 1 : 0.018));
    const t = orbFlight.t;
    const mid = orbFlight.a.clone().lerp(orbFlight.b, 0.5);
    mid.y += 1.7;
    orb.position.set(0, 0, 0);
    orb.position.addScaledVector(orbFlight.a, (1 - t) * (1 - t));
    orb.position.addScaledVector(mid, 2 * (1 - t) * t);
    orb.position.addScaledVector(orbFlight.b, t * t);
    if (t >= 1) {
      orb.visible = false;
      orbFlight = null;
    }
  }
  Object.entries(people).forEach(([id, person], index) => {
    const running = window.officeSnapshot && window.officeSnapshot().statuses[id] === "running";
    const base = person.userData.baseZ || 0;
    person.position.y = 0;
    const greet = person.userData.greet;
    if (greet && time >= greet.start && time <= greet.end) {
      const blend = Math.min(1, (time - greet.start) / 0.45, (greet.end - time) / 0.45);
      animateAvatar(person, "greet", time, { from: "type", blend: reduced ? 1 : blend, phase: index * 1.3 });
      person.rotation.y = dampAngle(person.rotation.y, blend > 0.35 ? greet.yaw : person.userData.baseYaw, reduced ? 1 : 0.14);
    } else {
      if (greet && time > greet.end) person.userData.greet = null;
      animateAvatar(person, "type", reduced ? 0 : time, { running, phase: index * 1.3 });
      person.rotation.y = dampAngle(person.rotation.y, person.userData.baseYaw, reduced ? 1 : 0.12);
    }
    person.position.z = base;
  });
  botEntries.forEach((entry, index) => {
    const person = entry.person;
    const greet = person.userData.greet;
    if (greet && time >= greet.start && time <= greet.end) {
      const blend = Math.min(1, (time - greet.start) / 0.45, (greet.end - time) / 0.45);
      animateAvatar(person, "greet", time, { from: "type", blend: reduced ? 1 : blend, phase: index * 0.9 });
      person.rotation.y = dampAngle(person.rotation.y, blend > 0.35 ? greet.yaw : 0, reduced ? 1 : 0.14);
    } else {
      if (greet && time > greet.end) person.userData.greet = null;
      animateAvatar(person, "type", reduced ? 0 : time, { phase: index * 0.9 });
      person.rotation.y = dampAngle(person.rotation.y, 0, reduced ? 1 : 0.12);
    }
  });
  if (!screenCanvas.dataset.second || Number(screenCanvas.dataset.second) !== Math.floor(now / 1000)) {
    screenCanvas.dataset.second = String(Math.floor(now / 1000));
    paintScreen();
  }
  const dt = Math.min(0.05, lastFrame ? (now - lastFrame) / 1000 : 0.016);
  updateFounder(time, reduced, dt);
  stepRemotes(time, reduced, dt);
  festiveTick(dt, time);
  lastFrame = now;
  if (camMode === "third" || camMode === "free" || camMode === "first" || camMode === "table" || camMode === "monitor" || camBlend) {
    updateCameraRig(dt, reduced);
  } else if (controls) {
    clampCameraTarget();
    controls.update();
    clampCameraInside();
  }
  updateScreenPip();
  paintMediaBar();
  if (css3d) css3d.render(scene, camera);
  syncWallBrowserBounds();
  renderer.render(scene, camera);
  // Düşük modda sahne içi etiketler her karede değil, birkaç karede bir güncellenir.
  labelTick += 1;
  if (labelTick >= labelEvery) {
    labelTick = 0;
    labels.render(scene, camera);
    pinLabels();
  }
}

function ensureNameLabelHost() {
  const canvas = renderer && renderer.domElement;
  const floor = document.getElementById("office-floor");
  if (!canvas || !floor) return null;
  // Canvas ile aynı relative kapsayıcı: CSS2D katmanı nameplate'leri taşımaz (çift transform yok).
  if (!nameLabelWrap || !nameLabelWrap.isConnected) {
    nameLabelWrap = canvas.parentElement;
    if (!nameLabelWrap || nameLabelWrap !== floor) nameLabelWrap = floor;
    nameLabelWrap.style.position = "relative";
    nameLabelWrap.style.overflow = "hidden";
  }
  if (nameLabelHost && nameLabelHost.isConnected && nameLabelHost.parentNode === nameLabelWrap) {
    return nameLabelHost;
  }
  nameLabelHost = document.createElement("div");
  nameLabelHost.className = "office-name-layer";
  nameLabelHost.setAttribute("aria-hidden", "true");
  nameLabelHost.style.position = "absolute";
  nameLabelHost.style.left = "0";
  nameLabelHost.style.top = "0";
  nameLabelHost.style.width = "100%";
  nameLabelHost.style.height = "100%";
  nameLabelHost.style.overflow = "hidden";
  nameLabelHost.style.pointerEvents = "none";
  nameLabelHost.style.zIndex = "12";
  nameLabelWrap.appendChild(nameLabelHost);
  return nameLabelHost;
}

function attachNameLabel(el, object3d) {
  if (!el || !object3d) return;
  const host = ensureNameLabelHost();
  if (host && el.parentNode !== host) host.appendChild(el);
  el.classList.add("is-nameplate");
  el.style.position = "absolute";
  el.style.left = "0";
  el.style.top = "0";
  el.style.margin = "0";
  el.style.willChange = "transform";
  el.style.transition = "none";
  el.style.pointerEvents = el.classList.contains("is-peer") ? "auto" : "none";
  // CSS2DObject ile çift bağlanmayı önle: DOM katmanında tek kaynak.
  if (el._css2dParent) {
    try { el._css2dParent.remove(el._css2d); } catch (_) { /* yok */ }
  }
  const exists = trackedLabels.some((item) => item.element === el);
  if (!exists) trackedLabels.push({ element: el, object3d });
  else {
    const hit = trackedLabels.find((item) => item.element === el);
    if (hit) hit.object3d = object3d;
  }
}

function pinLabels() {
  const canvas = renderer && renderer.domElement;
  if (!camera || !canvas || !trackedLabels.length) return;
  const host = ensureNameLabelHost();
  if (!host) return;
  // Piksel hesabı yalnızca canvas dikdörtgeninden — window.innerWidth / host offset yok.
  const rect = canvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  if (!width || !height) return;
  // Name layer canvas ile birebir örtüşsün (parent offset farkı = kayma).
  const wrapRect = host.parentElement ? host.parentElement.getBoundingClientRect() : rect;
  host.style.left = (rect.left - wrapRect.left) + "px";
  host.style.top = (rect.top - wrapRect.top) + "px";
  host.style.width = width + "px";
  host.style.height = height + "px";
  trackedLabels.forEach((item) => {
    const group = item.object3d;
    const el = item.element;
    if (!group || !el) return;
    // Tek yöntem: karakter grubu dünya pozisyonu + sabit kafa ofseti (2.15).
    group.getWorldPosition(labelPoint);
    labelPoint.y += avatarHeadOffset;
    const labelDistance = labelPoint.distanceTo(camera.position);
    labelPoint.project(camera);
    const bubble = el.querySelector(".avatar-bubble");
    const detached = item.object3d !== founder && !isInScene(item.object3d);
    let shown = true;
    for (let node = group; node; node = node.parent) { if (node.visible === false) { shown = false; break; } }
    if (!shown || detached || labelPoint.z > 1 || (group === founder && (camMode === "first" || camMode === "monitor"))) {
      el.style.display = "none";
      if (bubble) bubble.style.display = "none";
      return;
    }
    el.style.display = "";
    if (bubble) bubble.style.display = "";
    const x = (labelPoint.x * 0.5 + 0.5) * width;
    const y = (-labelPoint.y * 0.5 + 0.5) * height;
    el.style.transform = "translate3d(" + x + "px, " + y + "px, 0) translate(-50%, -100%)";
    applyLabelFade(el, labelPoint.x, labelPoint.y, labelDistance);
  });
}

function mountOffice() {
  if (booting) return booting.then(() => resize());
  booting = bootOffice().catch((error) => {
    booting = null;
    console.error("Diorama açılamadı", error);
  });
  return booting;
}

async function bootOffice() {
  const host = document.getElementById("office-floor");
  const canvas = document.getElementById("office-canvas");
  if (!host || !canvas) return;
  const gfx = gfxProfile();
  renderer = new THREE.WebGLRenderer({ canvas, antialias: gfx.antialias, alpha: true, powerPreference: gfx.shadows ? "high-performance" : "default" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, gfx.dpr));
  renderer.shadowMap.enabled = gfx.shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15 * (cinemaLights ? CINEMA_DIM : 1);
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(LOUNGE_FOG, 16, 42);
  camera = new THREE.PerspectiveCamera(48, 1, 0.1, 48);
  camera.position.copy(HOME.position);
  officeAmbient = new THREE.AmbientLight(0xfff4e6, 0.78);
  officeHemi = new THREE.HemisphereLight(0xfff1de, 0x6b4428, 0.55);
  scene.add(officeAmbient);
  scene.add(officeHemi);
  officeSun = new THREE.DirectionalLight(0xfff0dc, 0.55);
  officeSun.position.set(2.4, 4.6, 4.2);
  officeSun.castShadow = true;
  officeSun.shadow.mapSize.set(gfx.shadowMap || 512, gfx.shadowMap || 512);
  officeSun.castShadow = gfx.shadows;
  officeSun.shadow.camera.near = 0.5;
  officeSun.shadow.camera.far = 28;
  officeSun.shadow.camera.left = -14;
  officeSun.shadow.camera.right = 14;
  officeSun.shadow.camera.top = 12;
  officeSun.shadow.camera.bottom = -12;
  officeSun.shadow.bias = -0.0012;
  officeSun.shadow.normalBias = 0.02;
  scene.add(officeSun);
  officeRim = new THREE.DirectionalLight(0xbfd0ff, 0.38);
  officeRim.position.set(-3.5, 4.2, -7.5);
  scene.add(officeRim);
  // Her yapı taşı ayrı korunur: biri hata verse bile oda, ışıklar ve diğer parçalar sahnede kalır (karanlık ekran yok).
  const safely = (name, build) => {
    try { build(); } catch (error) { console.error("3D bölüm kurulamadı: " + name, error); }
  };
  safely("kabuk", buildShell);
  safely("duvar ekranı", buildWallScreen);
  safely("istasyonlar", buildStations);
  safely("toplantı köşesi", buildMeetingCorner);
  safely("botlar", buildBots);
  safely("medya çubuğu", bindMediaBar);
  safely("karakter", buildFounder);
  safely("koltuklar", indexSeats);
  safely("yılbaşı", festiveSync);
  safely("youtube katmanı", () => buildYoutubeLayer(host, canvas));
  safely("girdi", () => bindOfficeInput(canvas));
  // WebGL bağlamı kaybolursa (GPU sıfırlama, donanım ivmesi değişimi) döngü durur, geri gelince kaldığı yerden sürer.
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    contextLost = true;
  });
  canvas.addEventListener("webglcontextrestored", () => {
    contextLost = false;
    applyGfx();
    lastFrameAt = 0;
    startLoop();
  });
  orb = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 22, 16),
    new THREE.MeshStandardMaterial({ color: 0xe8c99a, emissive: 0xe8c99a, emissiveIntensity: 2.2, roughness: 0.25 }),
  );
  orb.visible = false;
  scene.add(orb);
  labels = new CSS2DRenderer();
  labels.domElement.className = "office-label-layer";
  labels.domElement.style.position = "absolute";
  labels.domElement.style.inset = "0";
  labels.domElement.style.pointerEvents = "none";
  host.appendChild(labels.domElement);
  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(HOME.target);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  lockRoomCamera();
  clampCameraTarget();
  controls.update();
  bindCameraInput(renderer.domElement);
  ensureCameraHud();
  followFounder = true;
  if (founder) {
    camYaw = founder.rotation.y + Math.PI;
    camPitch = 0.28;
    snapView();
    const start = behindFounder();
    camera.position.copy(start.position);
    controls.target.copy(start.target);
    controls.enabled = false;
    rigMatrix.lookAt(start.position, start.target, camera.up);
    camera.quaternion.setFromRotationMatrix(rigMatrix);
  }
  paintCameraHud();
  syncCameraModeToggle();
  const camToggle = document.getElementById("camera-mode-toggle");
  if (camToggle && !camToggle.dataset.bound) {
    camToggle.dataset.bound = "1";
    camToggle.addEventListener("click", () => toggleFollowFreeCam());
  }
  ensureScreenPip(host);
  ensurePipRestore(host);
  applyGfx();
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => resize());
    observer.observe(host);
  }
  window.addEventListener("resize", resize);
  paintScreen();
  renderRemotes();
  if (queuedMedia) {
    const pending = queuedMedia;
    queuedMedia = null;
    window.officeApplyMedia(pending);
  }
  if (queuedRemoteStream && queuedRemoteStream.getVideoTracks().some((track) => track.readyState === "live")) {
    window.officeShowRemoteStream(queuedRemoteStream);
  }
  officeBootAt = nowSeconds();
  if (typeof window.onOfficeReady === "function") window.onOfficeReady();
  const themeSelect = document.getElementById("room-theme");
  if (themeSelect) {
    applyOfficeTheme(themeSelect.value || themeSelect.options[themeSelect.selectedIndex]?.text || "");
    themeSelect.addEventListener("change", () => applyOfficeTheme(themeSelect.value || themeSelect.options[themeSelect.selectedIndex]?.text || ""));
  }
  const channelsToggle = document.getElementById("office-channels-toggle");
  if (channelsToggle && !channelsToggle.dataset.bound) {
    channelsToggle.dataset.bound = "1";
    channelsToggle.addEventListener("click", () => {
      const off = document.body.classList.toggle("office-channels-off");
      channelsToggle.setAttribute("aria-pressed", off ? "true" : "false");
      channelsToggle.textContent = off ? "☰ Kanallar" : "☰ Gizle";
      window.dispatchEvent(new Event("resize"));
    });
  }
  startLoop();
}

new MutationObserver(() => {
  if (document.body.dataset.view === "office") startLoop();
}).observe(document.body, { attributes: true, attributeFilter: ["data-view"] });

window.toggleOfficeSit = toggleSit;
window.mountOffice = mountOffice;
window.focusOffice = focusOffice;
window.flyOfficeOrb = flyOfficeOrb;
window.syncOfficeScene = syncOfficeScene;
window.meetOfficeAgent = meetOfficeAgent;
window.setOfficeFollow = setOfficeFollow;
window.officeStartShare = startScreenShare;
// Müzik Botu (static/music.js) da aynı YouTube API yükleyicisini kullanır; script iki kez eklenmez.
window.bcdLoadYoutubeApi = loadYoutubeApi;
window.showWallYoutube = showWallYoutube;
window.showWallWeb = showWallWeb;
window.setWallMedia = setWallMedia;
window.officePlayYoutube = showWallYoutube;
window.officePlayWall = showWallWeb;
window.officeScreenBoard = () => showBoard("Durum panosu açık.");
// Kendi ekran paylaşımımızı kapatır (kanal değişimi, odadan çıkış); başkasının yayınına dokunmaz.
window.officeStopMyShare = () => {
  if (screenMode === "share" && (shareStream || mediaOwner)) showBoard("Ekran paylaşımı durdu.");
  else stopShare();
};
window.officeCinema = focusCinema;
window.officeMeeting = focusMeeting;
// 3D oda paylaşım penceresi (static/sharepop.js) sahne kontrolleri.
window.officeStage = {
  toggleFocus: toggleScreenFocus,
  focused: () => cinemaFocus,
  toggleLights: () => setCinemaLights(!cinemaLights),
  lights: () => cinemaLights,
  releaseLook,
};
window.officeYoutubeId = youtubeId;
window.officeYoutubeState = () => (currentVideoId ? { videoId: currentVideoId, mode: screenMode } : null);
window.officeWallState = () => {
  if (currentVideoId) return { videoId: currentVideoId, mode: screenMode, url: currentWebUrl };
  if (currentWebUrl) return { videoId: "", mode: screenMode, url: currentWebUrl };
  return null;
};
window.officeShareStream = () => (screenMode === "share" ? (shareVideo && shareVideo.srcObject) || shareStream || null : null);
window.releaseOfficeMedia = () => {
  // Sesli odadayken ortak ekran (paylaşım / YouTube) odaya aittir: sunucu ya da görünüm değişince
  // kapanmaz, arka planda sürer; geri dönülünce aynı yerden görünür. Yalnız sesli odadan ayrılınca
  // (collab.js leaveVoice önce sesi kapatır) ya da açıkça durdurulunca biter.
  if (window.bcdVoiceState && window.bcdVoiceState().on) return;
  if (screenMode !== "board" || shareStream || currentVideoId || currentWebUrl) {
    showBoard("Durum panosu açık.");
  }
};
window.officeSyncScreen = (screen) => {
  if (!screen) return;
  if (!wallMount || !screenMesh) {
    queuedMedia = screen;
    return;
  }
  applyingRemote = true;
  try {
    setWallMedia(screen);
  } finally {
    applyingRemote = false;
  }
};
window.setOfficeAgents = (on) => {
  agentsOn = Boolean(on);
  Object.values(people).forEach((person) => { person.visible = agentsOn; });
  applyStations();
};
window.setOfficeBots = (bots) => {
  botList = Array.isArray(bots) ? bots.filter((bot) => bot && bot.id && bot.name) : [];
  buildBots();
};
window.syncOfficePeers = (peers) => {
  pendingPeers = Array.isArray(peers) ? peers : [];
  // Oda kapalıyken avatarlar çizilmez; oda açılınca döngü son listeyi uygular.
  if (scene && loopRunning) renderRemotes();
};
window.setOfficeAppearance = (look) => {
  pendingLook = look || null;
  if (founder) applyAppearance(founder, pendingLook);
};
window.setOfficeIdentity = (name, title) => {
  window.officeIdentity = Object.assign({}, window.officeIdentity, {
    name: String(name || "Barış").trim() || "Barış",
    title: String(title || "Kurucu").trim() || "Kurucu",
  });
  paintLocalBadge();
};
window.placeOfficeSelf = (peer) => {
  if (!founder || !peer) return;
  let x = Number(peer.x);
  let z = Number(peer.z);
  if (!Number.isFinite(x) || !Number.isFinite(z) || hitsBlock(x, z)) {
    const spot = freeSpawn(peer.userId || peer.id || selfSpawnKey());
    x = spot.x;
    z = spot.z;
  }
  founder.position.set(x, 0, z);
  const yaw = Number(peer.yaw);
  if (Number.isFinite(yaw)) founder.rotation.y = yaw;
  founder.userData.userId = peer.userId || "";
  founder.userData.peerId = peer.id || "";
  if (!placedOnce || peer.sitting !== true) {
    pose = "stand";
    releaseOwnSeat();
    founder.position.y = 0;
    placedOnce = true;
  }
  if (peer.name) window.setOfficeIdentity(peer.name, peer.title || "");
  if (peer.appearance) window.setOfficeAppearance(peer.appearance);
};
window.syncOfficeDevices = (state) => {
  localMuted = Boolean(state && state.muted);
  paintLocalBadge();
};
window.paintOfficeBadge = paintLocalBadge;
let queuedRemoteStream = null;
window.officeApplyMedia = (payload) => {
  if (!payload) return;
  if (!wallMount || !screenMesh) {
    queuedMedia = payload;
    // Oda yüklü değilken sahnedeki yayın da kapanış/değişimi izler.
    const closing = payload.mode === "board" || payload.mode === "default" || payload.playing === false;
    if (closing && screenMode === "share") {
      queuedRemoteStream = null;
      screenMode = "board";
      if (shareVideo) shareVideo.srcObject = null;
      if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "board" });
    }
    return;
  }
  applyingRemote = true;
  try {
    setWallMedia(payload);
  } finally {
    applyingRemote = false;
    mediaOwner = false;
  }
};
window.officeShowRemoteStream = async (stream) => {
  if (!stream) return;
  if (!screenMesh) {
    // 3D oda henüz yüklenmedi: yayın yine de sesli kanal sahnesinde gösterilir, oda açılınca duvara da gelir.
    queuedRemoteStream = stream;
    clearYoutube();
    if (!shareVideo) {
      shareVideo = document.createElement("video");
      shareVideo.autoplay = true;
      shareVideo.muted = true;
      shareVideo.playsInline = true;
      shareVideo.style.display = "none";
      document.body.appendChild(shareVideo);
    }
    shareVideo.srcObject = stream;
    shareVideo.play().catch(() => {});
    screenMode = "share";
    mediaOwner = false;
    if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "share" });
    return;
  }
  queuedRemoteStream = null;
  applyingRemote = true;
  try {
    clearYoutube();
    if (!shareVideo) {
      shareVideo = document.createElement("video");
      shareVideo.autoplay = true;
      shareVideo.muted = true;
      shareVideo.playsInline = true;
      shareVideo.style.display = "none";
      document.body.appendChild(shareVideo);
    }
    shareVideo.srcObject = stream;
    await shareVideo.play();
    if (shareTexture) shareTexture.dispose();
    shareTexture = new THREE.VideoTexture(shareVideo);
    shareTexture.colorSpace = THREE.SRGBColorSpace;
    screenMode = "share";
    applyScreenMap(shareTexture, true);
    syncMediaPointer();
    screenNote("Paylaşılan ekran duvarda.");
    if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "share" });
  } finally {
    applyingRemote = false;
    mediaOwner = false;
  }
};

let localMuted = false;

function setBadgeName(badge, text) {
  if (!badge) return;
  let name = badge.querySelector(":scope > .badge-name");
  if (!name) {
    name = document.createElement("span");
    name.className = "badge-name";
    badge.insertBefore(name, badge.firstChild);
  }
  if (name.textContent !== text) name.textContent = text;
  [...badge.childNodes].forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) node.remove();
  });
}

function paintLocalBadge() {
  if (!founderLabel) return;
  const who = window.officeIdentity;
  if (who && who.name) setBadgeName(founderLabel, who.name + " (" + (who.title || "Kurucu") + ")");
  founderLabel.classList.toggle("is-speaking", Boolean(window.officeSpeaking) && !localMuted);
  let mark = founderLabel.querySelector(":scope > .mute-mark");
  if (localMuted && !mark) {
    mark = document.createElement("span");
    mark.className = "mute-mark";
    mark.textContent = "🔇";
    mark.title = "Mikrofon Kapalı";
    founderLabel.appendChild(mark);
  } else if (!localMuted && mark) {
    mark.remove();
  }
}

function publishPose() {
  if (!founder || typeof window.onOfficePose !== "function") return;
  const now = performance.now();
  if (now - poseStamp < 100) return;
  poseStamp = now;
  const moving = pose === "walk";
  window.onOfficePose({
    x: founder.position.x,
    z: founder.position.z,
    yaw: founder.rotation.y,
    sitting: pose === "sit",
    lounge: pose === "sit" && Boolean(ownLoungeSeat()),
    state: pose === "sit" ? "sit" : moving ? "walk" : "stand",
    speaking: Boolean(window.officeSpeaking) && !localMuted,
    muted: localMuted,
    roomId: currentScene(),
    scene: currentScene(),
  });
  paintLocalBadge();
}

function poseRemote(group, mode, time) {
  animateAvatar(group, mode === "idle" ? "idle" : mode, time, { phase: group.userData.phase || 0 });
}

function ensureRemote(peer) {
  let entry = remotes.get(peer.id);
  if (entry) {
    setBadgeName(entry.badge, peer.name + (peer.title ? " (" + peer.title + ")" : ""));
    entry.badge.classList.toggle("is-speaking", Boolean(peer.speaking));
    applyAppearance(entry.group, peer.appearance);
    return entry;
  }
  // Herkes kendi seçtiği karakter görünümüyle görünür (ayarlanmamışsa kullanıcı adına göre varsayılan).
  const group = makeAvatar({ look: peerLook(peer), seed: (peer.userId || peer.name || "") });
  group.userData.kind = "remote";
  applyAppearance(group, peer.appearance);
  group.userData.phase = ((peer.id || "").length % 7) * 0.9;
  group.position.set(peer.x || 0, 0, peer.z || 3);
  group.rotation.y = Number(peer.yaw) || Math.PI;
  group.userData.peerId = peer.id;
  scene.add(group);
  const badge = document.createElement("span");
  badge.className = "role-tag is-peer";
  badge.dataset.peerLabel = peer.id;
  badge.title = "Profili göster";
  setBadgeName(badge, peer.name + (peer.title ? " (" + peer.title + ")" : ""));
  // İsim etiketine tıklayınca kişinin kartı açılır.
  badge.addEventListener("pointerdown", (event) => event.stopPropagation());
  badge.addEventListener("click", (event) => {
    event.stopPropagation();
    openPeerCard(peer.id, event.clientX, event.clientY);
  });
  badge.addEventListener("pointerenter", () => highlightRemote(peer.id, true));
  badge.addEventListener("pointerleave", () => highlightRemote(peer.id, false));
  attachNameLabel(badge, group);
  const speak = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0x23a55a }),
  );
  speak.position.set(0, AVATAR_LABEL_Y + 0.13, 0);
  speak.visible = Boolean(peer.speaking);
  group.add(speak);
  entry = { group, badge, speak, goal: peer };
  remotes.set(peer.id, entry);
  return entry;
}

// ---- Kurucu / yönetici odaya girince ajanların karşılaması ----
// Aynı kişi odadayken tekrarlanmaz; 15 sn'den uzun ayrılıp geri dönerse yeniden karşılanır.
const ADMIN_ROLES = new Set(["founder", "admin"]);
const GREET_SECONDS = 2.9;
const GREET_REARM_SECONDS = 15;
const adminSeen = new Map();
let officeBootAt = 0;
let officeWasVisible = false;

function isAdminRole(role) {
  return ADMIN_ROLES.has(String(role || "").toLowerCase());
}

function nowSeconds() {
  return performance.now() * 0.001;
}

function greetBubble(tag, text, ms) {
  if (!tag) return;
  tag.style.position = "relative";
  let bubble = tag.querySelector(":scope > .avatar-bubble.is-greeting");
  if (!bubble) {
    bubble = document.createElement("span");
    bubble.className = "avatar-bubble is-greeting";
    tag.appendChild(bubble);
  }
  bubble.textContent = text;
  bubble.classList.remove("is-out");
  clearTimeout(bubble._hide);
  clearTimeout(bubble._drop);
  bubble._hide = setTimeout(() => {
    bubble.classList.add("is-out");
    bubble._drop = setTimeout(() => bubble.remove(), 480);
  }, ms);
}

function greetAdmin(key, target) {
  if (!key || !target || (!agentsOn && !botEntries.length) || !Object.keys(people).length) return false;
  const now = nowSeconds();
  const last = adminSeen.get(key);
  adminSeen.set(key, now);
  if (last !== undefined && now - last < GREET_REARM_SECONDS) return false;
  const at = target.getWorldPosition(new THREE.Vector3());
  botEntries.forEach((entry, index) => {
    const from = entry.person.getWorldPosition(new THREE.Vector3());
    const start = now + index * 0.18;
    // Bot döndürülmüş bir masa grubunda oturur; bakış açısı grubun yerel eksenine çevrilir.
    const yaw = Math.atan2(at.x - from.x, at.z - from.z) - entry.group.rotation.y;
    entry.person.userData.greet = { start, end: start + GREET_SECONDS, yaw };
    setTimeout(() => greetBubble(entry.tag, "Hoş geldiniz!", (GREET_SECONDS - 0.3) * 1000), index * 180);
  });
  if (!agentsOn) return true;
  Object.entries(people).forEach(([id, person], index) => {
    const from = person.getWorldPosition(new THREE.Vector3());
    const start = now + index * 0.18;
    // İstasyon grubu döndürülmüştür; bakış açısı grubun yerel eksenine çevrilir.
    const parentYaw = person.parent ? person.parent.rotation.y : 0;
    person.userData.greet = { start, end: start + GREET_SECONDS, yaw: Math.atan2(at.x - from.x, at.z - from.z) - parentYaw };
    const room = document.querySelector('#office-floor .office-room[data-agent="' + id + '"]');
    const tag = room && room.querySelector(".role-tag");
    setTimeout(() => greetBubble(tag, "Hoş geldiniz!", (GREET_SECONDS - 0.3) * 1000), index * 180);
  });
  return true;
}

function noteAdminPresence(key) {
  if (key) adminSeen.set(key, nowSeconds());
}

function onOfficeEntered() {
  // BCD dışında "yönetici", o topluluktaki rolüdür (sahip veya yönetici).
  const role = window.officeCommunityRole || window.officeRole;
  if (!founder || !isAdminRole(role)) return;
  greetAdmin("self", founder);
}

// 3D oda kimliği (roomId): Ana Ofis / Toplantı / Oyun / Mor Salon.
// Yalnız aynı odadaki kişiler çizilir; oda değişince eski odanın avatarları kalkar.
function currentScene() {
  return normalizeRoomId(window.officeCurrentRoom || roomThemeName || "main");
}

function peerRoomId(peer) {
  return normalizeRoomId(peer && (peer.roomId || peer.room_id || peer.scene) || "main");
}

function renderRemotes() {
  const seen = new Set();
  const mine = currentScene();
  const seenUsers = new Set();
  const selfKey = String((window.officeIdentity && window.officeIdentity.username) || "").trim().toLocaleLowerCase("tr");
  pendingPeers.forEach((peer) => {
    if (!peer || !peer.id || !peer.name) return;
    if (peerRoomId(peer) !== mine) return;
    const userKey = String(peer.userId || "").trim().toLocaleLowerCase("tr");
    if (userKey && userKey === selfKey) return;
    if (userKey && seenUsers.has(userKey)) return;
    if (userKey) seenUsers.add(userKey);
    seen.add(peer.id);
    const fresh = !remotes.has(peer.id);
    const entry = ensureRemote(peer);
    if (isAdminRole(peer.role)) {
      const key = "u:" + (userKey || peer.id);
      // Sahne yeni açıldığında odada zaten olanlar karşılanmaz; yalnız sonradan gelenler.
      if (fresh && officeBootAt && nowSeconds() - officeBootAt > 3) greetAdmin(key, entry.group);
      else noteAdminPresence(key);
    }
    entry.goal = peer;
    entry.speak.visible = Boolean(peer.speaking) && !peer.muted;
    entry.badge.classList.toggle("is-speaking", Boolean(peer.speaking) && !peer.muted);
    let mark = entry.badge.querySelector(".mute-mark");
    if (peer.muted && !mark) {
      mark = document.createElement("span");
      mark.className = "mute-mark";
      mark.textContent = "🔇";
      mark.title = "Mikrofon Kapalı";
      entry.badge.appendChild(mark);
    } else if (!peer.muted && mark) {
      mark.remove();
    }
  });
  [...remotes.keys()].forEach((id) => {
    if (seen.has(id)) return;
    const entry = remotes.get(id);
    const index = trackedLabels.findIndex((item) => item.element === entry.badge);
    if (index >= 0) trackedLabels.splice(index, 1);
    entry.badge.remove();
    scene.remove(entry.group);
    remotes.delete(id);
  });
}

function stepRemotes(time, reduced, dt) {
  if (SEAT_POSITIONS.length) syncSeatOwners();
  remotes.forEach((entry) => {
    const goal = entry.goal || {};
    const group = entry.group;
    const dx = (goal.x || 0) - group.position.x;
    const dz = (goal.z || 0) - group.position.z;
    const dist = Math.hypot(dx, dz);
    const remoteState = goal.state || (goal.sitting ? "sit" : dist > 0.05 ? "walk" : "stand");
    if (dist > 0.05 && remoteState !== "sit") {
      const step = Math.min(dist, 1.85 * Math.min(dt, 0.05));
      group.position.x += (dx / dist) * step;
      group.position.z += (dz / dist) * step;
      group.rotation.y = dampAngle(group.rotation.y, Math.atan2(dx, dz), 0.25);
      poseRemote(group, "walk", time);
      group.position.y = 0;
      return;
    }
    group.position.x = goal.x || group.position.x;
    group.position.z = goal.z || group.position.z;
    group.position.y = 0;
    group.rotation.y = dampAngle(group.rotation.y, Number(goal.yaw) || group.rotation.y, reduced ? 1 : 0.2);
    poseRemote(group, remoteState === "sit" ? (goal.lounge ? "lounge" : "sit") : "idle", time);
  });
}
