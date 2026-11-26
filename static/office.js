import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { CSS3DObject, CSS3DRenderer } from "three/addons/renderers/CSS3DRenderer.js";

const HOME = {
  position: new THREE.Vector3(1.2, 3.2, 6.4),
  target: new THREE.Vector3(-1.4, 1.35, 0.2),
};

const STATIONS = {
  supervisor: {
    at: new THREE.Vector3(0.2, 0, 1.2),
    yaw: 0.4,
    rug: 0x6a4630,
    cloth: 0xe8c99a,
    look: new THREE.Vector3(0.2, 1.05, 1.2),
    camera: new THREE.Vector3(3.4, 2.8, 4.8),
  },
  rnd: {
    at: new THREE.Vector3(-6.6, 0, -2.6),
    yaw: Math.PI,
    rug: 0x3a3158,
    cloth: 0xc4b5fd,
    look: new THREE.Vector3(-6.6, 1.05, -2.6),
    camera: new THREE.Vector3(-3.6, 2.6, 0.4),
  },
  market: {
    at: new THREE.Vector3(6.5, 0, -2.2),
    yaw: -0.6,
    rug: 0x1c4d56,
    cloth: 0x7dd3fc,
    look: new THREE.Vector3(6.5, 1.05, -2.2),
    camera: new THREE.Vector3(3.8, 2.6, 0.8),
  },
  finance: {
    at: new THREE.Vector3(6.1, 0, 4.2),
    yaw: 0.8,
    rug: 0x3e4a30,
    cloth: 0x86efac,
    look: new THREE.Vector3(6.1, 1.05, 4.2),
    camera: new THREE.Vector3(3.2, 2.5, 6.6),
  },
};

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
let founderLabel = null;
let applyingRemote = false;
let mediaOwner = false;
let queuedMedia = null;
let currentVideoId = "";
let currentVideoStart = 0;
let lastWallAt = 0;
let poseStamp = 0;
const REMOTE_COLORS = [0x2563eb, 0x0f766e, 0xb45309, 0x7c3aed, 0xbe123c];
const SHARE_GUIDE = "Ekran paylaşımı için localhost veya Tailscale HTTPS/Serve adresi gerekir; YouTube linki burada doğrudan çalışır.";
let lamps = {};
let people = {};
let glide = null;
let orbFlight = null;
let pipDismissed = false;
const screenFrustum = new THREE.Frustum();
const screenProj = new THREE.Matrix4();
const screenNormal = new THREE.Vector3();
const screenPoint = new THREE.Vector3();
const screenToCamera = new THREE.Vector3();
const screenQuat = new THREE.Quaternion();
let floor;
let founder;
let ripple;
let travel = null;
let pose = "stand";
let followFounder = false;
let lastFrame = 0;
const obstacles = [];
const seats = [];
const SEAT_POSITIONS = [];
let ownSeatId = "";
const SIT_Y = -0.18;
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
  [-4.4, 5.6], [-1.2, 5.8], [2.2, 5.5], [5.2, 6.2],
  [-8.4, 2.6], [-3.6, 3.2], [1.4, 3.4], [8.4, 2.2],
  [-8.2, -5.6], [-2.4, -6.2], [2.8, -5.8], [8.2, -5.2],
];
const HEAD_LIFT = new THREE.Vector3(0, 2.35, 0);
let placedOnce = false;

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

function nightTexture() {
  return canvasTexture(768, 384, (ctx, width, height) => {
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, "#141a3a");
    sky.addColorStop(0.55, "#24325d");
    sky.addColorStop(1, "#0c101c");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    for (let i = 0; i < 70; i += 1) {
      const x = (i * 97) % width;
      const y = (i * 53) % (height * 0.55);
      ctx.fillRect(x, y, i % 5 === 0 ? 2 : 1, i % 5 === 0 ? 2 : 1);
    }
    const towers = [40, 110, 190, 280, 360, 470, 560, 650];
    towers.forEach((x, index) => {
      const h = 90 + (index % 4) * 38;
      ctx.fillStyle = "#070910";
      ctx.fillRect(x, height - h, 54 + (index % 3) * 10, h);
      ctx.fillStyle = index % 2 ? "#f0d48a" : "#d7e4ff";
      for (let row = height - h + 10; row < height - 8; row += 14) {
        for (let col = x + 8; col < x + 48; col += 12) {
          if ((row + col) % 28 !== 0) ctx.fillRect(col, row, 4, 6);
        }
      }
    });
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
    ctx.fillText("BCD TECHNOLOGIES", width / 2, height / 2 + 2);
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
  ctx.fillText("BCD TECHNOLOGIES", 96, 140);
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

function makePerson(color) {
  const group = new THREE.Group();
  const skin = standard(0xf0c2a0, { roughness: 0.58 });
  const cloth = standard(color, { roughness: 0.5 });
  const dark = standard(0x2a241f, { roughness: 0.8 });
  const torso = addMesh(group, new THREE.CapsuleGeometry(0.2, 0.26, 4, 12), cloth, 0, 0.78, 0);
  torso.name = "torso";
  addMesh(group, new THREE.SphereGeometry(0.15, 22, 16), skin, 0, 1.16, 0.02);
  const hair = addMesh(group, new THREE.SphereGeometry(0.158, 18, 14), dark, 0, 1.24, -0.01);
  hair.scale.set(1.02, 0.62, 1.05);
  const arm = new THREE.CapsuleGeometry(0.045, 0.2, 3, 8);
  const left = addMesh(group, arm, cloth, -0.24, 0.82, 0.12);
  left.rotation.set(0.9, 0, 0.7);
  const right = addMesh(group, arm, cloth, 0.24, 0.82, 0.12);
  right.rotation.set(0.9, 0, -0.7);
  const leg = new THREE.CapsuleGeometry(0.065, 0.18, 3, 8);
  const legMat = standard(0x2c3140, { roughness: 0.78 });
  const legL = addMesh(group, leg, legMat, -0.1, 0.46, 0.16);
  legL.rotation.x = Math.PI / 2.15;
  const legR = addMesh(group, leg, legMat, 0.1, 0.46, 0.16);
  legR.rotation.x = Math.PI / 2.15;
  group.userData.arms = [left, right];
  return group;
}

function makeFounder() {
  const group = new THREE.Group();
  const skin = standard(0xf0c2a0, { roughness: 0.58 });
  const jacket = standard(0x14110e, { roughness: 0.42, metalness: 0.22 });
  const gold = standard(0xe8c99a, { roughness: 0.32, metalness: 0.62, emissive: 0xe8c99a, emissiveIntensity: 0.22 });
  const dark = standard(0x1a120e, { roughness: 0.8 });
  addMesh(group, new THREE.CapsuleGeometry(0.2, 0.32, 4, 12), jacket, 0, 1.05, 0);
  addMesh(group, new THREE.BoxGeometry(0.08, 0.36, 0.045), gold, 0, 1.06, 0.16, false);
  addMesh(group, new THREE.BoxGeometry(0.16, 0.05, 0.08), gold, -0.2, 1.28, 0, false);
  addMesh(group, new THREE.BoxGeometry(0.16, 0.05, 0.08), gold, 0.2, 1.28, 0, false);
  addMesh(group, new THREE.SphereGeometry(0.15, 22, 16), skin, 0, 1.42, 0.02);
  const hair = addMesh(group, new THREE.SphereGeometry(0.158, 18, 14), dark, 0, 1.5, -0.01);
  hair.scale.set(1.02, 0.62, 1.05);
  const arm = new THREE.CapsuleGeometry(0.045, 0.22, 3, 8);
  const left = addMesh(group, arm, jacket, -0.28, 1.02, 0.02);
  const right = addMesh(group, arm, jacket, 0.28, 1.02, 0.02);
  left.rotation.z = 0.28;
  right.rotation.z = -0.28;
  const leg = new THREE.CapsuleGeometry(0.065, 0.22, 3, 8);
  const legMat = standard(0x1c140e, { roughness: 0.78 });
  const legL = addMesh(group, leg, legMat, -0.1, 0.5, 0);
  const legR = addMesh(group, leg, legMat, 0.1, 0.5, 0);
  group.userData.arms = [left, right];
  group.userData.legs = [legL, legR];
  group.userData.kind = "founder";
  return group;
}

function makeChair(parent, x, z, yaw) {
  const seat = standard(0x3a2418, { roughness: 0.62 });
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  addMesh(group, new THREE.BoxGeometry(0.52, 0.08, 0.52), seat, 0, 0.46, 0);
  addMesh(group, new THREE.BoxGeometry(0.52, 0.42, 0.08), seat, 0, 0.72, -0.22);
  const leg = new THREE.BoxGeometry(0.05, 0.42, 0.05);
  [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]].forEach(([lx, lz]) => {
    addMesh(group, leg, standard(0x1a120e), lx, 0.21, lz);
  });
  parent.add(group);
  return group;
}

function markSeat(group) {
  group.userData.kind = "seat";
  seats.push(group);
  return group;
}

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
  [[-6.2, -4.2], [-6.2, 3.6], [0, -0.2], [0, 5.2], [6.2, -4.2], [6.2, 3.6]].forEach(([x, z]) => {
    addMesh(scene, new THREE.BoxGeometry(1.8, 0.045, 0.46), led, x, WALL_HEIGHT - 0.03, z, false).castShadow = false;
    const spot = new THREE.SpotLight(0xffe0b8, 7.5, 16, 0.62, 0.55, 1);
    spot.position.set(x, WALL_HEIGHT - 0.08, z);
    spot.target.position.set(x, 0, z);
    spot.castShadow = false;
    scene.add(spot, spot.target);
  });

  const night = nightTexture();
  const windowMesh = addMesh(
    scene,
    new THREE.PlaneGeometry(7.4, 2.2),
    new THREE.MeshBasicMaterial({ map: night, toneMapped: false }),
    0,
    2.7,
    -8.93,
    false,
  );
  windowMesh.castShadow = false;
  const frame = standard(0xe8c99a, { roughness: 0.4, metalness: 0.35, emissive: 0x5a4630, emissiveIntensity: 0.2 });
  addMesh(scene, new THREE.BoxGeometry(7.6, 0.08, 0.06), frame, 0, 3.84, -8.9, false);
  addMesh(scene, new THREE.BoxGeometry(7.6, 0.08, 0.06), frame, 0, 1.56, -8.9, false);
  addMesh(scene, new THREE.BoxGeometry(0.08, 2.36, 0.06), frame, -3.76, 2.7, -8.9, false);
  addMesh(scene, new THREE.BoxGeometry(0.08, 2.36, 0.06), frame, 3.76, 2.7, -8.9, false);
  const curtain = standard(0x6a3140, { roughness: 0.78, metalness: 0.02 });
  [-4.45, 4.45].forEach((x) => {
    addMesh(scene, new THREE.BoxGeometry(1.35, 3.15, 0.07), curtain, x, 2.55, -8.85, false).castShadow = false;
  });

  const signMap = signTexture();
  const sign = addMesh(
    scene,
    new THREE.PlaneGeometry(3.8, 0.58),
    new THREE.MeshStandardMaterial({ map: signMap, emissive: 0xe8c99a, emissiveMap: signMap, emissiveIntensity: 0.85, roughness: 0.35 }),
    0.2,
    4.45,
    -8.86,
    false,
  );
  sign.castShadow = false;
  addWallLogo(scene, frame, 0.2);
  const signLight = new THREE.PointLight(0xe8c99a, 2.2, 8, 1.4);
  signLight.position.set(0.2, 4.1, -7.2);
  scene.add(signLight);
  const moon = new THREE.PointLight(0xb9c8ff, 1.8, 16, 1.5);
  moon.position.set(0, 3.1, -6.4);
  scene.add(moon);

  makePlant(scene, -9.4, -7.5);
  makePlant(scene, 9.4, -7.5);
  makePlant(scene, -9.4, 7.4);
  makePlant(scene, 9.4, 7.4);
}

// Şirket logosu: tabelanın altında, pencerenin üst ortasında, altın çerçeveli kare plaka.
// Pencere çerçevesinin önü z=-8.87. Plaka (0.04 kalınlık) onun 0.005 önünden başlar, logo plakanın 0.02 önündedir.
const WALL_LOGO_URL = "/images/bcd-logo.png";
const WALL_LOGO_SIZE = 0.9;

function addWallLogo(parent, frameMaterial, x) {
  const top = 3.88;
  const border = 0.05;
  const outer = WALL_LOGO_SIZE + border * 2;
  const y = top - outer / 2;
  const plate = addMesh(parent, new THREE.BoxGeometry(outer, outer, 0.04), frameMaterial, x, y, -8.845, false);
  plate.castShadow = false;
  const material = new THREE.MeshStandardMaterial({
    color: 0x111111,
    roughness: 0.4,
    emissive: 0x000000,
    emissiveIntensity: 0.55,
  });
  const logo = addMesh(parent, new THREE.PlaneGeometry(WALL_LOGO_SIZE, WALL_LOGO_SIZE), material, x, y, -8.805, false);
  logo.castShadow = false;
  logo.receiveShadow = false;
  new THREE.TextureLoader().load(
    WALL_LOGO_URL,
    (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      const image = texture.image;
      // Kare olmayan bir görsel gelirse oranı korunur: düzlem görselin oranına göre ölçeklenir.
      if (image && image.width && image.height && image.width !== image.height) {
        const ratio = image.width / image.height;
        logo.scale.set(ratio >= 1 ? 1 : ratio, ratio >= 1 ? 1 / ratio : 1, 1);
      }
      material.color.set(0xffffff);
      material.emissive.set(0xffffff);
      material.map = texture;
      material.emissiveMap = texture;
      material.needsUpdate = true;
    },
    undefined,
    () => { logo.visible = false; },
  );
  return logo;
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

function makeLamp(parent, x, z, color) {
  const pole = standard(0x2a241c, { metalness: 0.4, roughness: 0.4 });
  addMesh(parent, new THREE.CylinderGeometry(0.03, 0.04, 1.55, 10), pole, x, 0.78, z);
  const shade = addMesh(
    parent,
    new THREE.ConeGeometry(0.18, 0.22, 16, 1, true),
    standard(color, { emissive: color, emissiveIntensity: 0.7, roughness: 0.35, side: THREE.DoubleSide }),
    x,
    1.62,
    z,
    false,
  );
  const light = new THREE.SpotLight(0xffc27a, 2.4, 6.5, 0.62, 0.7, 1);
  light.position.set(x, 1.7, z);
  light.target.position.set(x, 0.4, z + 0.2);
  light.castShadow = true;
  light.shadow.mapSize.set(512, 512);
  light.shadow.bias = -0.002;
  parent.add(light, light.target);
  return { light, shade };
}

function buildStations() {
  Object.entries(STATIONS).forEach(([id, station]) => {
    const group = new THREE.Group();
    group.position.copy(station.at);
    makeRug(group, id === "supervisor" ? 1.55 : 1.25, station.rug);
    if (id === "supervisor") {
      addMesh(group, new THREE.CylinderGeometry(0.42, 0.42, 0.28, 24), standard(0x4a3022, { roughness: 0.55 }), 0.15, 0.28, 0.35);
      makeChair(group, -0.15, -0.15, station.yaw);
      markSeat(makeChair(group, 0.85, 0.55, station.yaw + Math.PI));
      markSeat(makeChair(group, -1.05, 0.35, station.yaw + 0.9));
    } else if (id === "rnd") {
      const desk = standard(0x2c2a38, { roughness: 0.45, metalness: 0.2 });
      addMesh(group, new THREE.BoxGeometry(1.7, 0.08, 0.72), desk, 0, 0.74, -0.55);
      const screenMat = standard(0x101828, { emissive: 0x9aa7ff, emissiveIntensity: 0.45, roughness: 0.3 });
      const left = addMesh(group, new THREE.BoxGeometry(0.52, 0.34, 0.04), screenMat, -0.34, 1.05, -0.82);
      const right = addMesh(group, new THREE.BoxGeometry(0.52, 0.34, 0.04), screenMat, 0.34, 1.05, -0.82);
      group.userData.screens = [left, right];
      addMesh(group, new THREE.BoxGeometry(0.38, 1.15, 0.28), standard(0x1b1e28, { metalness: 0.35, roughness: 0.4 }), 1.25, 0.58, -0.5);
      addMesh(group, new THREE.BoxGeometry(0.22, 0.06, 0.02), standard(0x86efac, { emissive: 0x86efac, emissiveIntensity: 0.8 }), 1.25, 0.95, -0.35, false);
      makeChair(group, 0, 0.05, station.yaw);
    } else if (id === "market") {
      addMesh(group, new THREE.BoxGeometry(1.45, 0.08, 0.7), standard(0x14606c, { roughness: 0.42, metalness: 0.15 }), 0.15, 0.74, -0.15);
      addMesh(group, new THREE.BoxGeometry(1.5, 0.04, 0.76), standard(0xe8c99a, { metalness: 0.45, roughness: 0.32, emissive: 0x6a5430, emissiveIntensity: 0.15 }), 0.15, 0.8, -0.15);
      makeChair(group, -0.15, 0.35, station.yaw);
    } else {
      addMesh(group, new THREE.BoxGeometry(1.35, 0.08, 0.68), standard(0x8a5a32, { roughness: 0.5 }), 0.1, 0.74, -0.35);
      const monitor = addMesh(group, new THREE.BoxGeometry(0.62, 0.38, 0.04), standard(0x1a140e, { emissive: 0xffb15a, emissiveIntensity: 0.4 }), 0.1, 1.08, -0.62);
      group.userData.screens = [monitor];
      makeChair(group, 0, 0.15, station.yaw);
    }
    const person = makePerson(station.cloth);
    person.position.set(id === "supervisor" ? -0.15 : 0, 0, id === "supervisor" ? -0.15 : 0.05);
    person.rotation.y = station.yaw;
    person.userData.kind = "agent";
    person.userData.agent = id;
    group.add(person);
    const lamp = makeLamp(group, id === "market" ? 1.15 : -1.05, 0.85, station.cloth);
    scene.add(group);
    people[id] = person;
    lamps[id] = lamp;
    obstacles.push({
      x: station.at.x + person.position.x,
      z: station.at.z + person.position.z,
      r: 0.42,
    });
    if (id === "supervisor") {
      obstacles.push({ x: station.at.x + 0.15, z: station.at.z + 0.35, r: 0.55 });
      obstacles.push({ x: station.at.x + 0.85, z: station.at.z + 0.55, r: 0.34 });
      obstacles.push({ x: station.at.x - 1.05, z: station.at.z + 0.35, r: 0.34 });
    } else if (id === "rnd") {
      obstacles.push({ x: station.at.x, z: station.at.z - 0.55, r: 0.9 });
      obstacles.push({ x: station.at.x + 1.25, z: station.at.z - 0.5, r: 0.4 });
    } else if (id === "market") {
      obstacles.push({ x: station.at.x + 0.15, z: station.at.z - 0.15, r: 0.8 });
    } else {
      obstacles.push({ x: station.at.x + 0.1, z: station.at.z - 0.35, r: 0.75 });
    }
    obstacles.push({ x: station.at.x + (id === "market" ? 1.15 : -1.05), z: station.at.z + 0.85, r: 0.2 });
    const room = document.querySelector('#office-floor .office-room[data-agent="' + id + '"]');
    if (room) {
      const label = new CSS2DObject(room);
      label.position.set(0, 1.85, 0);
      person.add(label);
      trackedLabels.push({ element: room, object3d: person });
    }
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
  addMesh(scene, new THREE.BoxGeometry(0.1, SCREEN_FRAME_H, SCREEN_FRAME_W), bezel, SCREEN_X - 0.08, SCREEN_Y, SCREEN_Z, false);
  const glow = new THREE.PointLight(0x9eb0ff, 2.2, 14, 1.4);
  glow.position.set(SCREEN_X + 1.1, SCREEN_Y, SCREEN_Z);
  scene.add(glow);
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
}

function animateCamera(position, target) {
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

function hitsBlock(x, z) {
  const blocked = obstacles.some((item) => {
    const dx = x - item.x;
    const dz = z - item.z;
    const reach = item.r + 0.22;
    return dx * dx + dz * dz < reach * reach;
  });
  if (blocked) return true;
  for (const entry of remotes.values()) {
    const dx = x - entry.group.position.x;
    const dz = z - entry.group.position.z;
    if (dx * dx + dz * dz < 0.42 * 0.42) return true;
  }
  return false;
}

function tryStep(x, z, nx, nz) {
  const next = clampRoom(nx, nz);
  if (!hitsBlock(next.x, next.z)) return next;
  const slideX = clampRoom(nx, z);
  if (!hitsBlock(slideX.x, slideX.z)) return slideX;
  const slideZ = clampRoom(x, nz);
  if (!hitsBlock(slideZ.x, slideZ.z)) return slideZ;
  return null;
}

function dampAngle(current, target, amount) {
  let delta = target - current;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return current + delta * amount;
}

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
  releaseOwnSeat();
  travel = null;
  pose = "stand";
  if (founder) founder.position.y = 0;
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
  showRipple(spot.x, spot.z);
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
    founder.position.set(job.seat.x, 0, job.seat.z);
    founder.rotation.y = job.seat.yaw;
    pose = "sit";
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
  const arms = founder.userData.arms;
  const legs = founder.userData.legs;
  if (pose === "sit") {
    legs.forEach((leg) => { leg.rotation.x = 1.25; });
    arms.forEach((arm, index) => {
      arm.rotation.x = 0.4;
      arm.rotation.z = index ? -0.25 : 0.25;
    });
    founder.position.y = SIT_Y;
    return;
  }
  if (moving) {
    const swing = Math.sin(time * 9) * 0.7;
    legs[0].rotation.x = swing;
    legs[1].rotation.x = -swing;
    arms[0].rotation.x = -swing * 0.75;
    arms[1].rotation.x = swing * 0.75;
    founder.position.y = Math.abs(Math.sin(time * 9)) * 0.03;
    return;
  }
  legs.forEach((leg) => { leg.rotation.x = 0.08; });
  arms.forEach((arm, index) => {
    arm.rotation.x = 0.1;
    arm.rotation.z = index ? -0.28 : 0.28;
  });
  founder.position.y = 0;
}

function moveFounder(dx, dz, dt) {
  const length = Math.hypot(dx, dz) || 1;
  const step = Math.min(1.85 * dt, Math.hypot(dx, dz));
  const nx = founder.position.x + (dx / length) * step;
  const nz = founder.position.z + (dz / length) * step;
  const next = tryStep(founder.position.x, founder.position.z, nx, nz);
  if (!next) return 0;
  const moved = Math.hypot(next.x - founder.position.x, next.z - founder.position.z);
  if (moved > 0.0001) {
    founder.rotation.y = dampAngle(founder.rotation.y, Math.atan2(next.x - founder.position.x, next.z - founder.position.z), 0.28);
    founder.position.x = next.x;
    founder.position.z = next.z;
  }
  return moved;
}

function officeVisible() {
  const view = document.getElementById("view-office");
  return Boolean(view && !view.classList.contains("hidden"));
}

function updateFounder(time, reduced, dt) {
  if (!founder || !officeVisible()) return;
  const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  const keyMove = !typing && (held.f || held.b || held.l || held.r);
  let moving = false;
  if (keyMove) {
    if (pose === "sit" || ownSeatId) standUp();
    travel = null;
    pose = "walk";
    founder.position.y = 0;
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.0001) forward.set(0, 0, -1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const wish = new THREE.Vector3();
    if (held.f) wish.add(forward);
    if (held.b) wish.sub(forward);
    if (held.r) wish.add(right);
    if (held.l) wish.sub(right);
    if (wish.lengthSq() > 0) {
      moving = moveFounder(wish.x, wish.z, reduced ? 0.35 : dt) > 0.0001;
    }
  } else if (travel) {
    const dx = travel.x - founder.position.x;
    const dz = travel.z - founder.position.z;
    const dist = Math.hypot(dx, dz);
    if (reduced || dist < 0.12) {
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
  if (followFounder && !glide) {
    const focus = founder.position.clone();
    focus.y = 1.2;
    const back = new THREE.Vector3(-Math.sin(founder.rotation.y) * 3.6, 2.6, -Math.cos(founder.rotation.y) * 3.6);
    camera.position.lerp(focus.clone().add(back), reduced ? 1 : 0.12);
    controls.target.lerp(focus, reduced ? 1 : 0.18);
  }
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
  if (!camera) return;
  camera.position.x = THREE.MathUtils.clamp(camera.position.x, -9.8, 9.8);
  camera.position.y = THREE.MathUtils.clamp(camera.position.y, 1.2, 4.5);
  camera.position.z = THREE.MathUtils.clamp(camera.position.z, -7.8, 7.8);
}

function setOfficeFollow(on) {
  followFounder = Boolean(on);
  const button = document.getElementById("office-follow");
  if (button) button.setAttribute("aria-pressed", followFounder ? "true" : "false");
  if (followFounder) glide = null;
  lockRoomCamera();
}

function handleHits(hits) {
  let floorHit = null;
  for (const hit of hits) {
    const owner = ownerOf(hit.object);
    if (!owner) continue;
    if (owner.userData.kind === "founder" || owner.userData.kind === "remote") continue;
    if (owner.userData.kind === "agent") {
      if (window.openAgentCard) window.openAgentCard(owner.userData.agent);
      else meetOfficeAgent(owner.userData.agent);
      return;
    }
    if (owner.userData.kind === "seat") {
      sitOn(owner);
      return;
    }
    if (owner.userData.kind === "screen") {
      if (window.openScreenPanel) window.openScreenPanel();
      return;
    }
    if (owner.userData.kind === "floor" && !floorHit) floorHit = hit;
  }
  if (floorHit) walkTo(floorHit.point);
}

function bindOfficeInput(canvas) {
  let down = null;
  canvas.addEventListener("pointerdown", (event) => {
    down = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!down || !camera) return;
    const dx = event.clientX - down.x;
    const dy = event.clientY - down.y;
    down = null;
    if (dx * dx + dy * dy > 36) {
      if (followFounder) setOfficeFollow(false);
      return;
    }
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    handleHits(raycaster.intersectObjects(scene.children, true));
  });
}

function keyFlag(code) {
  if (code === "KeyW" || code === "ArrowUp") return "f";
  if (code === "KeyS" || code === "ArrowDown") return "b";
  if (code === "KeyA" || code === "ArrowLeft") return "l";
  if (code === "KeyD" || code === "ArrowRight") return "r";
  return "";
}

window.addEventListener("keydown", (event) => {
  if (event.code === "KeyE" && !event.repeat && officeVisible()) {
    const typing = event.target && event.target.tagName;
    if (typing !== "INPUT" && typing !== "TEXTAREA" && typing !== "SELECT" && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      toggleSit();
      return;
    }
  }
  const flag = keyFlag(event.code);
  if (!flag || !officeVisible()) return;
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  held[flag] = true;
  event.preventDefault();
});
window.addEventListener("keyup", (event) => {
  const flag = keyFlag(event.code);
  if (flag) held[flag] = false;
});
const officeReturn = document.getElementById("office-return");
if (officeReturn) officeReturn.addEventListener("click", () => leaveCinema());

window.addEventListener("keydown", (event) => {
  if (event.code !== "Escape" || !cinemaFocus || !officeVisible()) return;
  const tag = event.target && event.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  leaveCinema();
  event.preventDefault();
});

function buildFounder() {
  founder = makeFounder();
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
  const label = new CSS2DObject(badge);
  label.position.set(0, 1.85, 0);
  founder.add(label);
  founderLabel = badge;
  trackedLabels.push({ element: badge, object3d: founder });
  ripple = new THREE.Mesh(
    new THREE.RingGeometry(0.16, 0.28, 40),
    new THREE.MeshBasicMaterial({ color: 0xe8c99a, transparent: true, opacity: 0.9, side: THREE.DoubleSide, toneMapped: false }),
  );
  ripple.rotation.x = -Math.PI / 2;
  ripple.visible = false;
  scene.add(ripple);
  const guest = markSeat(makeChair(scene, -2.15, 2.35, 0.35));
  obstacles.push({ x: guest.position.x, z: guest.position.z, r: 0.34 });
  obstacles.push({ x: -4.6, z: -4.45, r: 0.28 }, { x: 4.5, z: -4.45, r: 0.28 }, { x: -5.5, z: 3.6, r: 0.28 });
}

function screenNote(text) {
  const note = document.getElementById("screen-panel-note");
  if (note) note.textContent = text || "";
}

function youtubeId(input) {
  const text = String(input || "").trim();
  if (!text) return "";
  const clean = (value) => {
    const id = String(value || "").split(/[?&#/]/)[0];
    return /^[A-Za-z0-9_-]{6,}$/.test(id) ? id : "";
  };
  try {
    const url = new URL(text, "https://www.youtube.com");
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return clean(url.pathname.slice(1));
    if (host.endsWith("youtube.com") || host.endsWith("youtube-nocookie.com")) {
      const watch = url.searchParams.get("v");
      if (watch) return clean(watch);
      const parts = url.pathname.split("/").filter(Boolean);
      const marker = parts.findIndex((part) => part === "embed" || part === "shorts" || part === "live");
      if (marker >= 0) return clean(parts[marker + 1]);
    }
  } catch (error) {
    const match = text.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{6,})/);
    return match ? clean(match[1]) : "";
  }
  return "";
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

function stopShare() {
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
  if (youtubeFrame && youtubeFrame.tagName === "IFRAME") {
    youtubeFrame.src = "about:blank";
    youtubeFrame.style.pointerEvents = "none";
  }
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

async function startScreenShare() {
  if (!screenMesh) return;
  if (!window.isSecureContext) {
    screenNote(SHARE_GUIDE);
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    screenNote("Bu tarayıcı ekran paylaşımını desteklemiyor.");
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });
    stopShare();
    clearYoutube();
    shareStream = stream;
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
    applyScreenMap(shareTexture, true);
    syncMediaPointer();
    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener("ended", () => {
        if (screenMode === "share") showBoard("Ekran paylaşımı durdu. Durum panosu açık.");
      });
    }
    faceScreen();
    focusMeeting();
    screenNote("Ekran paylaşımı duvarda. Paylaşımı durdurunca pano geri gelir.");
    if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "share" });
    mediaOwner = true;
    if (typeof window.onOfficeShare === "function") window.onOfficeShare(stream);
    announceMedia({ mode: "share", youtubeId: "" });
  } catch (error) {
    screenNote(shareFailure(error));
  }
}

const YOUTUBE_EMBED_QUERY = "autoplay=1&mute=1&rel=0";

function mediaOffset(payload) {
  const started = Number(payload && payload.started_at);
  if (Number.isFinite(started) && started > 1000000000) {
    return Math.max(0, Math.floor(Date.now() / 1000 - started));
  }
  return Math.max(0, Math.floor(Number(payload && payload.timestamp) || 0));
}

function youtubeEmbed(id, offset) {
  const start = Math.max(0, Math.floor(Number(offset) || 0));
  const query = YOUTUBE_EMBED_QUERY.replace("rel=0", "start=" + start + "&rel=0");
  return "https://www.youtube.com/embed/" + encodeURIComponent(id) + "?" + query;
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
  if (frame) frame.style.pointerEvents = host ? "auto" : "none";
  youtubeFrame = frame || youtubeFrame;
}

function setLocalVolume(amount, muted) {
  [wallPlayer, pipPlayer].forEach((player) => {
    if (!player || !player.setVolume) return;
    if (muted) player.mute();
    else {
      player.unMute();
      player.setVolume(Math.max(0, Math.min(100, amount)));
    }
  });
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
    host: "https://www.youtube.com",
    playerVars: {
      autoplay: 1,
      mute: 1,
      rel: 0,
      start: Math.max(0, Math.floor(start || 0)),
      controls: host ? 1 : 0,
      disablekb: host ? 0 : 1,
      modestbranding: 1,
      playsinline: 1,
    },
    events: {
      onReady: (event) => {
        event.target.mute();
        noteAnchor(start, true);
        event.target.seekTo(Math.max(0, start || 0), true);
        event.target.playVideo();
        paintHostChrome();
      },
      onStateChange: report ? onWallState : undefined,
    },
  });
  return player;
}

function showWallYoutube(input, startAt, state) {
  const raw = String(input || "").trim();
  const id = youtubeId(raw) || (/^[A-Za-z0-9_-]{6,16}$/.test(raw) ? raw : "");
  if (!id) {
    screenNote("YouTube bağlantısı okunamadı. watch, youtu.be, shorts veya embed linki yapıştırın.");
    return;
  }
  if (!wallMount || !screenMesh) {
    queuedMedia = { type: "screen_media", mode: "youtube", video_id: id, url: raw, timestamp: startAt || 0 };
    screenNote("Duvar ekranı henüz hazır değil.");
    return;
  }
  if (!applyingRemote && currentVideoId === id && wallPlayer && Date.now() - lastWallAt < 500) return;
  const start = Math.max(0, Number(startAt) || 0);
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
  screenMode = "youtube";
  currentVideoId = id;
  currentVideoStart = start;
  window.officeWallVideoId = id;
  applyScreenMap(screenTexture, false);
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
    pipPlayer = createPlayer("screen-pip-youtube", id, start, false, false);
    window.setTimeout(() => { isRemoteSync = false; }, 800);
    paintHostChrome();
  }).catch(() => screenNote("YouTube oynatıcısı yüklenemedi."));
  syncMediaPointer();
  faceScreen();
  focusMeeting();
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
      timestamp: Math.floor(start),
    });
  }
  if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "youtube", video_id: id, timestamp: Math.floor(start) });
}

function setWallMedia(payload) {
  if (!payload) return;
  const video = payload.video_id || payload.youtubeId || youtubeId(payload.url);
  const closing = payload.mode === "board" || payload.mode === "default" || (payload.playing === false && !video);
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
    screenNote("Ekran paylaşımı odadaki herkesin duvarında.");
    if (typeof window.paintStageMedia === "function") window.paintStageMedia({ mode: "share" });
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
  frameBox.append(iframe, video);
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
  let muted = true;
  mute.addEventListener("click", () => {
    muted = !muted;
    mute.textContent = muted ? "Sesi Aç" : "Sesi Kapat";
    setLocalVolume(Number(slider.value) || 0, muted);
  });
  slider.addEventListener("input", () => {
    muted = Number(slider.value) === 0;
    mute.textContent = muted ? "Sesi Aç" : "Sesi Kapat";
    setLocalVolume(Number(slider.value) || 0, muted);
  });
  focus.addEventListener("click", () => focusMeeting());
  close.addEventListener("click", () => {
    pipDismissed = true;
    pip.classList.add("hidden");
  });
}

function syncPipMedia() {
  const iframe = document.getElementById("screen-pip-youtube");
  const video = document.getElementById("screen-pip-share");
  if (!iframe || !video) return;
  if (screenMode === "youtube" && currentVideoId) {
    iframe.hidden = false;
    video.hidden = true;
    return;
  }
  iframe.hidden = true;
  video.hidden = false;
  const stream = shareStream || (shareVideo && shareVideo.srcObject);
  if (stream && video.srcObject !== stream) {
    video.srcObject = stream;
    video.play().catch(() => {});
  }
}

function updateScreenPip() {
  const pip = document.getElementById("screen-pip");
  if (!pip) return;
  const active = screenMode === "youtube" || screenMode === "share";
  if (!active) {
    pipDismissed = false;
    pip.classList.add("hidden");
    return;
  }
  if (screenInFrame()) {
    pipDismissed = false;
    pip.classList.add("hidden");
    return;
  }
  if (pipDismissed) {
    pip.classList.add("hidden");
    return;
  }
  syncPipMedia();
  pip.classList.remove("hidden");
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

function frame(now) {
  requestAnimationFrame(frame);
  const view = document.getElementById("view-office");
  if (!view || view.classList.contains("hidden")) return;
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
    const base = id === "supervisor" ? -0.15 : 0.05;
    if (!reduced) {
      person.position.y = Math.sin(time * (running ? 6 : 1.6) + index) * (running ? 0.012 : 0.03);
      person.userData.arms.forEach((arm, armIndex) => {
        arm.rotation.x = 0.9 + (running ? Math.sin(time * 10 + armIndex) * 0.25 : 0);
      });
    } else {
      person.position.y = 0;
    }
    person.position.z = base;
  });
  if (!screenCanvas.dataset.second || Number(screenCanvas.dataset.second) !== Math.floor(now / 1000)) {
    screenCanvas.dataset.second = String(Math.floor(now / 1000));
    paintScreen();
  }
  const dt = Math.min(0.05, lastFrame ? (now - lastFrame) / 1000 : 0.016);
  updateFounder(time, reduced, dt);
  stepRemotes(time, reduced, dt);
  lastFrame = now;
  clampCameraTarget();
  controls.update();
  clampCameraInside();
  clampCameraTarget();
  updateScreenPip();
  if (css3d) css3d.render(scene, camera);
  renderer.render(scene, camera);
  labels.render(scene, camera);
  pinLabels();
}

function pinLabels() {
  const host = document.getElementById("office-floor");
  if (!camera || !host || !trackedLabels.length) return;
  const width = host.clientWidth;
  const height = host.clientHeight;
  if (!width || !height) return;
  trackedLabels.forEach((item) => {
    const group = item.object3d;
    const el = item.element;
    if (!group || !el) return;
    labelPoint.copy(group.position).add(HEAD_LIFT);
    if (group.parent) group.parent.localToWorld(labelPoint);
    labelPoint.project(camera);
    const bubble = el.querySelector(".avatar-bubble");
    if (labelPoint.z > 1) {
      el.style.display = "none";
      if (bubble) bubble.style.display = "none";
      return;
    }
    el.style.display = "";
    if (bubble) bubble.style.display = "";
    const x = (labelPoint.x * 0.5 + 0.5) * width;
    const y = (-labelPoint.y * 0.5 + 0.5) * height;
    el.style.transform = "translate(-50%, -100%) translate(" + x.toFixed(2) + "px, " + y.toFixed(2) + "px)";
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
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xd9d2c6, 22, 40);
  camera = new THREE.PerspectiveCamera(48, 1, 0.1, 48);
  camera.position.copy(HOME.position);
  scene.add(new THREE.AmbientLight(0xfff4e6, 0.78));
  scene.add(new THREE.HemisphereLight(0xfff8ee, 0x8d6b45, 0.62));
  const sun = new THREE.DirectionalLight(0xfff0dc, 0.55);
  sun.position.set(2.4, 4.6, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 0.5;
  sun.shadow.camera.far = 28;
  sun.shadow.camera.left = -14;
  sun.shadow.camera.right = 14;
  sun.shadow.camera.top = 12;
  sun.shadow.camera.bottom = -12;
  sun.shadow.bias = -0.0015;
  scene.add(sun);
  buildShell();
  buildWallScreen();
  buildStations();
  buildFounder();
  indexSeats();
  buildYoutubeLayer(host, canvas);
  bindOfficeInput(canvas);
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
  ensureScreenPip(host);
  resize();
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
  if (typeof window.onOfficeReady === "function") window.onOfficeReady();
  requestAnimationFrame(frame);
}

window.toggleOfficeSit = toggleSit;
const sitButton = document.getElementById("office-sit");
if (sitButton) sitButton.addEventListener("click", () => toggleSit());
window.mountOffice = mountOffice;
window.focusOffice = focusOffice;
window.flyOfficeOrb = flyOfficeOrb;
window.syncOfficeScene = syncOfficeScene;
window.meetOfficeAgent = meetOfficeAgent;
window.setOfficeFollow = setOfficeFollow;
window.officeStartShare = startScreenShare;
window.showWallYoutube = showWallYoutube;
window.setWallMedia = setWallMedia;
window.officePlayYoutube = showWallYoutube;
window.officeScreenBoard = () => showBoard("Durum panosu açık.");
window.officeCinema = focusCinema;
window.officeMeeting = focusMeeting;
window.officeYoutubeId = youtubeId;
window.releaseOfficeMedia = () => {
  if (screenMode !== "board" || shareStream || currentVideoId) {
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
window.syncOfficePeers = (peers) => {
  pendingPeers = Array.isArray(peers) ? peers : [];
  if (scene) renderRemotes();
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
};
window.syncOfficeDevices = (state) => {
  localMuted = Boolean(state && state.muted);
  paintLocalBadge();
};
window.paintOfficeBadge = paintLocalBadge;
window.officeApplyMedia = (payload) => {
  if (!payload) return;
  if (!wallMount || !screenMesh) {
    queuedMedia = payload;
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
  if (!screenMesh || !stream) return;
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
    state: pose === "sit" ? "sit" : moving ? "walk" : "stand",
    speaking: Boolean(window.officeSpeaking) && !localMuted,
    muted: localMuted,
  });
  paintLocalBadge();
}

function poseRemote(group, mode, time) {
  const legs = group.userData.legs || [];
  const arms = group.userData.arms || [];
  if (mode === "sit") {
    legs.forEach((leg) => { leg.rotation.x = 1.25; });
    arms.forEach((arm, index) => { arm.rotation.x = 0.4; arm.rotation.z = index ? -0.25 : 0.25; });
    return;
  }
  if (mode === "walk") {
    const swing = Math.sin(time * 9) * 0.7;
    if (legs[0]) legs[0].rotation.x = swing;
    if (legs[1]) legs[1].rotation.x = -swing;
    if (arms[0]) arms[0].rotation.x = -swing * 0.75;
    if (arms[1]) arms[1].rotation.x = swing * 0.75;
    return;
  }
  legs.forEach((leg) => { leg.rotation.x = 0.08; });
  arms.forEach((arm, index) => { arm.rotation.x = 0.1; arm.rotation.z = index ? -0.28 : 0.28; });
}

function ensureRemote(peer) {
  let entry = remotes.get(peer.id);
  if (entry) {
    setBadgeName(entry.badge, peer.name + (peer.title ? " (" + peer.title + ")" : ""));
    entry.badge.classList.toggle("is-speaking", Boolean(peer.speaking));
    return entry;
  }
  const group = makeFounder();
  group.userData.kind = "remote";
  const jacket = group.children[0];
  if (jacket && jacket.material && jacket.material.color) {
    const color = REMOTE_COLORS[(peer.id || "").length % REMOTE_COLORS.length];
    jacket.material.color.setHex(color);
  }
  group.position.set(peer.x || 0, 0, peer.z || 3);
  group.rotation.y = Number(peer.yaw) || Math.PI;
  scene.add(group);
  const badge = document.createElement("span");
  badge.className = "role-tag";
  setBadgeName(badge, peer.name + (peer.title ? " (" + peer.title + ")" : ""));
  const label = new CSS2DObject(badge);
  label.position.set(0, 1.85, 0);
  group.add(label);
  trackedLabels.push({ element: badge, object3d: group });
  const speak = new THREE.Mesh(
    new THREE.SphereGeometry(0.05, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0x23a55a }),
  );
  speak.position.set(0, 1.72, 0.12);
  speak.visible = Boolean(peer.speaking);
  group.add(speak);
  entry = { group, badge, speak, goal: peer };
  remotes.set(peer.id, entry);
  return entry;
}

function renderRemotes() {
  const seen = new Set();
  const seenUsers = new Set();
  const selfKey = String((window.officeIdentity && window.officeIdentity.username) || "").trim().toLocaleLowerCase("tr");
  pendingPeers.forEach((peer) => {
    if (!peer || !peer.id || !peer.name) return;
    const userKey = String(peer.userId || "").trim().toLocaleLowerCase("tr");
    if (userKey && userKey === selfKey) return;
    if (userKey && seenUsers.has(userKey)) return;
    if (userKey) seenUsers.add(userKey);
    seen.add(peer.id);
    const entry = ensureRemote(peer);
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
      const step = Math.min(dist, (reduced ? 4 : 1.85) * dt);
      group.position.x += (dx / dist) * step;
      group.position.z += (dz / dist) * step;
      group.rotation.y = dampAngle(group.rotation.y, Math.atan2(dx, dz), 0.25);
      poseRemote(group, "walk", time);
      group.position.y = 0;
      return;
    }
    group.position.x = goal.x || group.position.x;
    group.position.z = goal.z || group.position.z;
    group.position.y = remoteState === "sit" ? SIT_Y : 0;
    group.rotation.y = dampAngle(group.rotation.y, Number(goal.yaw) || group.rotation.y, reduced ? 1 : 0.2);
    poseRemote(group, remoteState === "sit" ? "sit" : "idle", time);
  });
}
