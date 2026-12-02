// Ana Ofis kahve köşesi: Draco sıkıştırmalı GLB tezgâh/makine/raf modelleri + prosedürel detaylar,
// [E] Kahve Al etkileşimi (buhar efekti, elde kupa). Yerel eksenler: +z oda tarafı, z=0 duvar.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

const BASE = "/static/models/coffee/";
const FILES = {
  shelf: "shelf.glb",
  machine: "coffee-machine.glb",
  drawers: "counter-drawers.glb",
  doors: "counter-doors.glb",
  end: "counter-end.glb",
  fridge: "fridge.glb",
};
const COUNTER_H = 0.9;
const MACHINE_H = 0.42;
const SHELF_W = 1.8;
const SHELF_SLAB_TOP = 1.9;
const FRIDGE_H = 1.85;

let modelsPromise = null;
/** Modelleri bir kez yükler (önbellekli); odaya girmeden de çağrılıp ön yükleme yapılabilir. */
export function preloadCoffeeModels() {
  if (!modelsPromise) {
    const draco = new DRACOLoader();
    draco.setDecoderPath("/static/vendor/draco/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    modelsPromise = Promise.all(Object.entries(FILES).map(async ([key, file]) => {
      const gltf = await loader.loadAsync(BASE + file);
      gltf.scene.traverse((node) => {
        if (!node.isMesh) return;
        node.castShadow = true;
        node.receiveShadow = true;
        const mats = Array.isArray(node.material) ? node.material : [node.material];
        mats.forEach((m) => {
          if (m.map) m.map.colorSpace = THREE.SRGBColorSpace; // Sushi_Atlas doğru renk uzayında kalır
          m.roughness = Math.max(m.roughness ?? 1, 0.6);
        });
      });
      return [key, gltf.scene];
    })).then((pairs) => Object.fromEntries(pairs)).catch((error) => {
      modelsPromise = null;
      throw error;
    });
  }
  return modelsPromise;
}

const _box = new THREE.Box3();
const _size = new THREE.Vector3();

/** Modeli klonlar, ölçeği sabit metre ölçüsüne normalize eder; pivot: alt-orta (x), z min = 0 (arka). */
function normalized(source, { height, width, mirror = false }) {
  const model = source.clone(true);
  model.updateMatrixWorld(true);
  _box.setFromObject(model).getSize(_size);
  const k = height ? height / _size.y : width / _size.z;
  const wrap = new THREE.Group();
  wrap.add(model);
  wrap.scale.setScalar(k);
  if (mirror) wrap.scale.x *= -1;
  wrap.updateMatrixWorld(true);
  _box.setFromObject(wrap);
  const center = _box.getCenter(new THREE.Vector3());
  const holder = new THREE.Group();
  holder.add(wrap);
  wrap.position.set(wrap.position.x - center.x, wrap.position.y - _box.min.y, wrap.position.z - _box.min.z);
  holder.updateMatrixWorld(true);
  _box.setFromObject(holder).getSize(_size);
  holder.userData.size = _size.clone();
  return holder;
}

let steamTex = null;
function steamTexture() {
  if (steamTex) return steamTex;
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d");
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  steamTex = new THREE.CanvasTexture(c);
  steamTex.colorSpace = THREE.SRGBColorSpace;
  return steamTex;
}

function makeMug(std) {
  const mug = new THREE.Group();
  const ceramic = std(0xf5efe6, { roughness: 0.35 });
  mug.add(new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.034, 0.08, 14), ceramic));
  const coffee = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.004, 14), std(0x3b2314, { roughness: 0.25 }));
  coffee.position.y = 0.036;
  mug.add(coffee);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.005, 6, 12, Math.PI), ceramic);
  handle.position.x = 0.04;
  handle.rotation.z = -Math.PI / 2;
  mug.add(handle);
  return mug;
}

class Steam {
  constructor(parent, count, rise, spread) {
    this.items = [];
    this.rise = rise;
    this.spread = spread;
    this.active = false;
    for (let i = 0; i < count; i += 1) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: steamTexture(), transparent: true, opacity: 0, depthWrite: false }));
      sprite.visible = false;
      parent.add(sprite);
      this.items.push({ sprite, t: i / count, seed: i * 1.7 });
    }
  }

  update(dt) {
    this.items.forEach((item) => {
      if (!this.active && item.t >= 1) { item.sprite.visible = false; return; }
      item.t += dt * 0.55;
      if (item.t >= 1) {
        if (!this.active) { item.sprite.visible = false; return; }
        item.t -= 1;
      }
      const t = item.t;
      item.sprite.visible = true;
      item.sprite.position.set(Math.sin(item.seed + t * 3) * this.spread, t * this.rise, Math.cos(item.seed + t * 2.3) * this.spread * 0.6);
      item.sprite.scale.setScalar(0.05 + t * 0.12);
      item.sprite.material.opacity = Math.sin(Math.min(1, t) * Math.PI) * 0.45;
    });
  }
}

/**
 * Kahve köşesini kurar. ctx: { standard, addMesh, parent, x, z, wallZ, blockFrom, obstacles }.
 * Döner: { group, machine, near(x, z), brew(founder), update(time, dt) } ya da yükleme başarısızsa null.
 */
export async function buildCoffeeCorner(ctx) {
  const { standard: std, parent, x, wallZ, blockFrom, obstacles } = ctx;
  let models;
  try { models = await preloadCoffeeModels(); } catch (error) { console.warn("Kahve köşesi modelleri yüklenemedi", error); return null; }

  const group = new THREE.Group();
  group.name = "coffee-corner";
  const bar = new THREE.Group(); // yerel: z=0 duvar, +z oda; dünyaya π döndürülür (yüzü odaya −z)
  bar.position.set(x, 0, wallZ);
  bar.rotation.y = Math.PI;
  group.add(bar);

  // Tezgâh: kapalı uç (yansıtılmış) | kapaklı | çekmeceli | kapalı uç; uçların kapalı yüzü dışa bakar — sıfır boşluk, tabanlar y=0.
  const parts = [
    normalized(models.end, { height: COUNTER_H, mirror: true }),
    normalized(models.doors, { height: COUNTER_H }),
    normalized(models.drawers, { height: COUNTER_H }),
    normalized(models.end, { height: COUNTER_H }),
  ];
  let cursor = 0;
  parts.forEach((part) => {
    part.position.x = cursor + part.userData.size.x / 2;
    bar.add(part);
    cursor += part.userData.size.x;
  });
  const W = cursor;
  const D = parts[1].userData.size.z;
  bar.children.forEach((c) => { c.position.x -= W / 2; }); // merkez x=0

  // Kahve makinesi (0.42 m) tezgâh üstünde (y = 0.90), arkaya yakın.
  const machine = normalized(models.machine, { height: MACHINE_H });
  const mx = W * 0.12;
  machine.position.set(mx, COUNTER_H, 0.06);
  bar.add(machine);
  const mSize = machine.userData.size;

  // Tezgâh üstü detayları: kupalar, peçetelik, çekirdek kavanozu
  const top = COUNTER_H;
  const cup = std(0xf5efe6, { roughness: 0.35 });
  const prop = (geo, mat, px, py, pz) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(px, py, pz);
    m.castShadow = true;
    m.receiveShadow = true;
    bar.add(m);
    return m;
  };
  [[0.3, 0.32], [0.42, 0.28], [0.54, 0.34]].forEach(([dx, pz], i) => {
    prop(new THREE.CylinderGeometry(0.036, 0.03, 0.075, 12), i === 1 ? std(0x1f3a5f, { roughness: 0.4 }) : cup, mx + dx, top + 0.0375, pz);
  });
  prop(new THREE.CylinderGeometry(0.09, 0.09, 0.006, 16), cup, mx + 0.3, top + 0.003, 0.32); // tabak
  const napkin = prop(new THREE.BoxGeometry(0.12, 0.1, 0.07), std(0xb8bcc2, { metalness: 0.7, roughness: 0.3 }), mx + 0.75, top + 0.05, 0.3);
  napkin.rotation.y = 0.15;
  prop(new THREE.BoxGeometry(0.1, 0.002, 0.1), std(0xffffff, { roughness: 0.9 }), mx + 0.75, top + 0.102, 0.3);
  const glass = new THREE.MeshStandardMaterial({ color: 0xcfe3ee, transparent: true, opacity: 0.4, roughness: 0.1 });
  prop(new THREE.CylinderGeometry(0.065, 0.065, 0.17, 16), glass, mx - 0.4, top + 0.085, 0.28);
  prop(new THREE.CylinderGeometry(0.056, 0.056, 0.13, 14), std(0x3a2213, { roughness: 0.9 }), mx - 0.4, top + 0.07, 0.28); // çekirdekler
  prop(new THREE.CylinderGeometry(0.07, 0.07, 0.02, 16), std(0x1a1210, { roughness: 0.5 }), mx - 0.4, top + 0.18, 0.28); // kapak

  // Duvar rafı (~1.8 m), tezgâhın arkasında; arka (duvar) kenarı z=0.
  const shelf = normalized(models.shelf, { width: SHELF_W });
  shelf.rotation.y = -Math.PI / 2; // ön kenar → +z (odaya)
  const sBox = new THREE.Box3().setFromObject(shelf);
  const sSize = sBox.getSize(new THREE.Vector3());
  shelf.position.set(mx + 0.1 - (sBox.min.x + sBox.max.x) / 2, SHELF_SLAB_TOP - sBox.max.y, -sBox.min.z);
  bar.add(shelf);
  const shelfTop = SHELF_SLAB_TOP + 0.005;
  const sx0 = mx + 0.1;
  const sz = Math.min(0.34, sSize.z * 0.5);
  // Rafın üstü: kutular, kupalar, saksı
  [[-0.65, 0x8c6a45], [-0.35, 0xb08d62]].forEach(([dx, hex], i) => {
    const b = prop(new THREE.BoxGeometry(0.22 - i * 0.04, 0.16 + i * 0.04, 0.2), std(hex, { roughness: 0.8 }), sx0 + dx, shelfTop + 0.08 + i * 0.02, sz);
    b.rotation.y = 0.1 * (i ? -1 : 1);
  });
  [[-0.05, 0xe8e4dc], [0.08, 0xc0392b], [0.2, 0x1f3a5f]].forEach(([dx, hex]) => {
    prop(new THREE.CylinderGeometry(0.04, 0.034, 0.08, 12), std(hex, { roughness: 0.4 }), sx0 + dx, shelfTop + 0.04, sz + 0.05);
  });
  prop(new THREE.CylinderGeometry(0.06, 0.05, 0.1, 12), std(0xc47a45, { roughness: 0.7 }), sx0 + 0.5, shelfTop + 0.05, sz);
  const leaf = std(0x3e8f55, { roughness: 0.7 });
  [[0, 0.15], [0.05, 0.19], [-0.05, 0.17]].forEach(([dx, h], i) => {
    const l = prop(new THREE.SphereGeometry(0.06, 8, 6), leaf, sx0 + 0.5 + dx, shelfTop + 0.1 + h * 0.5, sz + (i - 1) * 0.02);
    l.scale.set(1, 1.3, 0.8);
  });
  prop(new THREE.CylinderGeometry(0.035, 0.03, 0.2, 10), std(0x7c3aed, { roughness: 0.3, metalness: 0.2 }), sx0 + 0.68, shelfTop + 0.1, sz); // vazo/şişe

  // İçecek dolabı (GLB): tezgâhın solunda (odaya bakan oyuncunun solu = dünya +x), arka duvara yaslı, sıfır boşluk.
  const fridgeModel = normalized(models.fridge, { height: FRIDGE_H });
  const fridgeW = fridgeModel.userData.size.x;
  fridgeModel.position.set(-W / 2 - fridgeW / 2, 0, 0);
  bar.add(fridgeModel);

  // Tezgâh çarpışması
  parent.add(group);
  group.updateMatrixWorld(true);
  const item = blockFrom(bar, { meeting: true });

  // Yan alan: mini buzdolabı, küçük yuvarlak kahve masası ve yüksek bar tabureleri
  const side = new THREE.Group();
  const fx = x + W / 2 + fridgeW + 0.1;
  const tableX = fx + 1.0;
  const tableZ = wallZ - 1.75;
  const tableWood = std(0x4a2f1d, { roughness: 0.45 });
  const t = new THREE.Group();
  t.position.set(tableX, 0, tableZ);
  const tt = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.04, 24), tableWood);
  tt.position.y = 0.74;
  const tp = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 10), std(0x1b1d22, { metalness: 0.5, roughness: 0.4 }));
  tp.position.y = 0.36;
  const tb = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.03, 20), std(0x1b1d22, { metalness: 0.5, roughness: 0.4 }));
  tb.position.y = 0.015;
  [tt, tp, tb].forEach((m) => { m.castShadow = m.receiveShadow = true; t.add(m); });
  const tcup = makeMug(std);
  tcup.position.set(0.1, 0.78, 0.05);
  t.add(tcup);
  side.add(t);
  [-0.62, 0.62].forEach((dx) => {
    const stool = new THREE.Group();
    stool.position.set(tableX + dx, 0, tableZ);
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.06, 18), std(0x2b2d31, { roughness: 0.6 }));
    seat.position.y = 0.66;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.64, 8), std(0xcfd3d8, { metalness: 0.8, roughness: 0.25 }));
    post.position.y = 0.33;
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 6, 18), std(0xcfd3d8, { metalness: 0.8, roughness: 0.25 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.25;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.03, 16), std(0x2b2d31, { roughness: 0.6 }));
    base.position.y = 0.015;
    [seat, post, ring, base].forEach((m) => { m.castShadow = m.receiveShadow = true; stool.add(m); });
    side.add(stool);
    obstacles.push({ x: tableX + dx, z: tableZ, r: 0.22, meeting: true, off: item.off });
  });
  obstacles.push({ x: tableX, z: tableZ, r: 0.4, meeting: true });
  group.add(side);

  // Etkileşim: kahve makinesine yaklaş → [E] Kahve Al
  const machineWorld = new THREE.Vector3();
  machine.getWorldPosition(machineWorld);
  const machineSteam = new Steam(bar, 10, 0.32, 0.03);
  const steamAnchor = new THREE.Group();
  steamAnchor.position.set(mx, top + mSize.y, 0.14);
  bar.add(steamAnchor);
  steamAnchor.add(...machineSteam.items.map((i) => i.sprite));
  const mug = makeMug(std);
  mug.visible = false;
  const mugSteam = new Steam(mug, 6, 0.25, 0.015);
  mugSteam.items.forEach((i) => { i.sprite.position.y = 0.05; });
  let holder = null;
  const state = { brewUntil: 0, holdUntil: 0, hasMug: false };

  function near(px, pz) {
    return Math.hypot(px - machineWorld.x, pz - machineWorld.z) < 1.5;
  }

  function brew(founder) {
    const now = performance.now() / 1000;
    if (now < state.brewUntil) return false;
    state.brewUntil = now + 3;
    machineSteam.active = true;
    state.pending = { founder };
    return true;
  }

  function update(time, dt) {
    const now = performance.now() / 1000;
    if (machineSteam.active && now >= state.brewUntil - 1.2 && state.pending) {
      // hazırlık bitti: kupa karakterin eline gelir
      const { founder } = state.pending;
      state.pending = null;
      if (holder !== founder) { if (mug.parent) mug.parent.remove(mug); founder.add(mug); holder = founder; }
      mug.position.set(-0.22, 1.0, 0.3); // karakter +z'ye bakar: sağ el −x
      mug.rotation.set(0, 0, 0);
      mug.visible = true;
      state.hasMug = true;
      state.holdUntil = now + 25;
      mugSteam.active = true;
    }
    if (machineSteam.active && now >= state.brewUntil) machineSteam.active = false;
    if (state.hasMug) {
      mug.position.y = 1.0 + Math.sin(time * 2) * 0.004;
      if (now >= state.holdUntil) { state.hasMug = false; mug.visible = false; mugSteam.active = false; }
    }
    machineSteam.update(dt);
    mugSteam.update(dt);
  }

  return { group, machine, near, brew, update, isBusy: () => performance.now() / 1000 < state.brewUntil };
}
