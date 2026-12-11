// Ayarlar > Profil Süsleri & Oda Karakteri: 3D canlı önizleme.
// 3D odalarda kullanılan GERÇEK karakter bileşeni (office.js → window.bcdAvatarKit: adventurer.glb, aynı boya /
// aksesuar / animasyon kodu) kendi küçük sahnesinde çizilir. Renk, kıyafet ve aksesuar değişiklikleri anında yansır;
// karakter fareyle (yatay) döndürülür, tekerlekle yakınlaştırılır, hafif nefes alma (Idle) animasyonu çalışır.
// Model ya da WebGL yoksa eski SVG önizleme yerinde kalır.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const STAGE_ID = "acc-figure-stage";
const TARGET_Y = 0.92; // bakış noktası: gövde ortası
const START_DISTANCE = 4.1;

let host = null;
let canvas = null;
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let root = null;
let latest = null;
let raf = 0;
let failed = false;
let resumeTimer = 0;
let observer = null;
let kitReady = null;

function kit() {
  return window.bcdAvatarKit || null;
}

// Model yüklenene kadar (en çok 20 sn) bekler; gelmezse SVG yedeği kalır.
function whenKit() {
  if (kitReady) return kitReady;
  kitReady = new Promise((resolve, reject) => {
    const ready = () => kit() && kit().ready;
    if (ready()) {
      resolve(kit());
      return;
    }
    const done = () => {
      if (!ready()) return;
      clearTimeout(timer);
      window.removeEventListener("bcd:avatar-kit", done);
      resolve(kit());
    };
    const timer = setTimeout(() => {
      window.removeEventListener("bcd:avatar-kit", done);
      kitReady = null;
      reject(new Error("avatar kit"));
    }, 20000);
    window.addEventListener("bcd:avatar-kit", done);
  });
  return kitReady;
}

function groundShadow() {
  const size = 128;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(0,0,0,0.55)");
  grad.addColorStop(0.6, "rgba(0,0,0,0.22)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.3, 1.3),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }),
  );
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = 0.004;
  return plane;
}

function build() {
  if (renderer || failed) return true;
  host = document.getElementById(STAGE_ID);
  if (!host) return false;
  try {
    canvas = document.createElement("canvas");
    canvas.className = "acc-figure-canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Karakter önizlemesi (fareyle döndür, tekerlekle yakınlaştır)");
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "default" });
  } catch (error) {
    failed = true;
    canvas = null;
    return false;
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15; // odayla aynı pozlama
  renderer.setClearColor(0x000000, 0);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);
  camera.position.set(0, 1.25, START_DISTANCE);
  scene.add(new THREE.AmbientLight(0xfff4e6, 0.9));
  scene.add(new THREE.HemisphereLight(0xfff1de, 0x6b4428, 0.7));
  const key = new THREE.DirectionalLight(0xfff0dc, 1.15);
  key.position.set(2.2, 3.6, 3.2);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xbfd0ff, 0.7);
  rim.position.set(-3, 3, -3.2);
  scene.add(rim);
  scene.add(groundShadow());
  controls = new OrbitControls(camera, canvas);
  controls.target.set(0, TARGET_Y, 0);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  // Yalnız karakterin ekseni etrafında yatay dönüş + yakınlaştırma: dikey açı sabit.
  const polar = Math.PI / 2 - 0.1;
  controls.minPolarAngle = polar;
  controls.maxPolarAngle = polar;
  controls.minDistance = 1.7;
  controls.maxDistance = 5.2;
  controls.rotateSpeed = 0.9;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 1.2;
  controls.addEventListener("start", () => {
    controls.autoRotate = false;
    clearTimeout(resumeTimer);
  });
  controls.addEventListener("end", () => {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => { if (controls) controls.autoRotate = true; }, 4000);
  });
  controls.update();
  host.append(canvas);
  host.classList.add("has-3d");
  new ResizeObserver(resize).observe(host);
  observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting)) start();
  });
  observer.observe(host);
  window.addEventListener("bcd:perf", resize);
  resize();
  return true;
}

function resize() {
  if (!renderer || !host) return;
  const width = Math.max(120, host.clientWidth || 200);
  const height = Math.round(Math.min(380, Math.max(260, width * 1.45)));
  const dpr = window.bcdPerf && window.bcdPerf.profile ? window.bcdPerf.profile().dpr || 1.5 : 1.5;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Math.max(1, dpr)));
  renderer.setSize(width, height, false);
  canvas.style.width = width + "px";
  canvas.style.height = height + "px";
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function visible() {
  return Boolean(host && host.isConnected && host.offsetParent !== null && !document.hidden);
}

function frame(now) {
  raf = 0;
  if (!renderer || !visible()) return; // sekme kapalıyken döngü durur; IntersectionObserver / update yeniden başlatır
  raf = requestAnimationFrame(frame);
  if (root && kit()) kit().animate(root, "idle", now * 0.001);
  controls.update();
  renderer.render(scene, camera);
}

function start() {
  if (raf || !renderer || !visible()) return;
  raf = requestAnimationFrame(frame);
}

async function apply() {
  if (!latest || !build()) return;
  let api;
  try {
    api = await whenKit();
  } catch (error) {
    // Model yok: SVG önizleme kalır.
    if (host) host.classList.remove("has-3d");
    if (canvas) canvas.remove();
    return;
  }
  if (!root) {
    root = api.create(latest);
    root.rotation.y = 0;
    scene.add(root);
  } else {
    api.restyle(root, latest);
  }
  start();
}

/** appearance: hesaptaki karakter kaydı ({ face, hair, top, bottom, shoes, hat, glasses, outfit, headphones, ... }). */
function update(appearance) {
  latest = Object.assign({}, appearance);
  apply();
}

// ---- Seçenek küçük resimleri: ayrı, küçük bir WebGL bağlamında sırayla çizilir ve önbelleğe alınır ----
let thumbRenderer = null;
let thumbScene = null;
let thumbCamera = null;
let thumbChain = Promise.resolve();
const thumbCache = new Map();
const THUMB_SIZE = 112;
const THUMB_FRAME = { head: { y: 1.6, dist: 1.1, rot: 0.55 }, body: { y: 1.12, dist: 2.0, rot: 0.45 }, back: { y: 1.12, dist: 2.0, rot: Math.PI + 0.5 }, full: { y: 0.92, dist: 4.1, rot: 0.5 } };

function thumbSetup() {
  if (thumbRenderer) return true;
  try {
    thumbRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch (error) {
    return false;
  }
  thumbRenderer.setPixelRatio(1);
  thumbRenderer.setSize(THUMB_SIZE, THUMB_SIZE, false);
  thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
  thumbRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  thumbRenderer.toneMappingExposure = 1.15;
  thumbRenderer.setClearColor(0x000000, 0);
  thumbScene = new THREE.Scene();
  thumbCamera = new THREE.PerspectiveCamera(28, 1, 0.1, 30);
  thumbScene.add(new THREE.AmbientLight(0xfff4e6, 0.9));
  thumbScene.add(new THREE.HemisphereLight(0xfff1de, 0x6b4428, 0.7));
  const key = new THREE.DirectionalLight(0xfff0dc, 1.15);
  key.position.set(2.2, 3.6, 3.2);
  thumbScene.add(key);
  const rim = new THREE.DirectionalLight(0xbfd0ff, 0.7);
  rim.position.set(-3, 3, -3.2);
  thumbScene.add(rim);
  return true;
}

/** look: tam görünüm kaydı; frame: "head" | "body" | "full". Sonuç: data URL (WebGL yoksa boş metin). */
function thumb(look, frameName) {
  const cacheKey = frameName + "|" + JSON.stringify(look);
  if (thumbCache.has(cacheKey)) return thumbCache.get(cacheKey);
  const job = thumbChain.then(async () => {
    try {
      const api = await whenKit();
      if (!thumbSetup()) return "";
      const figure = api.create(look);
      const f = THUMB_FRAME[frameName] || THUMB_FRAME.full;
      figure.rotation.y = f.rot;
      api.animate(figure, "idle", 0);
      thumbScene.add(figure);
      thumbCamera.position.set(0, f.y + 0.05, f.dist);
      thumbCamera.lookAt(0, f.y, 0);
      thumbRenderer.render(thumbScene, thumbCamera);
      const url = thumbRenderer.domElement.toDataURL("image/png");
      thumbScene.remove(figure);
      return url;
    } catch (error) {
      return "";
    }
  });
  thumbChain = job.catch(() => "");
  thumbCache.set(cacheKey, job);
  return job;
}

window.bcdAvatarPreview = { update, resume: start, thumb };
window.dispatchEvent(new CustomEvent("bcd:avatar-preview-ready"));
