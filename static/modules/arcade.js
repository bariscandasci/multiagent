// Oyun Odası atari makineleri: Draco sıkıştırmalı GLB (arcade.glb), duvar boyunca yan yana dizilim.
// Ham model: yükseklik 2.586, ön yüz +x, ekran düzlemi "GameScreen_Plane" (VideoGame malzemesi).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

const URL = "/static/models/arcade/arcade.glb";
export const ARCADE_HEIGHT = 1.95;
const RAW_HEIGHT = 2.586;
export const ARCADE_SCALE = ARCADE_HEIGHT / RAW_HEIGHT;
// Ham sınırlar (x derinlik, z genişlik): x -0.449..0.788, z -0.464..0.463
const RAW_BACK_X = -0.449;
const DEPTH = (0.788 + 0.449) * ARCADE_SCALE;
const WIDTH = (0.463 + 0.464) * ARCADE_SCALE;
const SCREEN_CENTER = { y: 1.888 * ARCADE_SCALE, front: (0.32 - RAW_BACK_X) * ARCADE_SCALE };
export const ARCADE_SCREEN = { y: SCREEN_CENTER.y, front: SCREEN_CENTER.front, depth: DEPTH, width: WIDTH };

let modelPromise = null;
export function preloadArcadeModel() {
  if (!modelPromise) {
    const draco = new DRACOLoader();
    draco.setDecoderPath("/static/vendor/draco/");
    const loader = new GLTFLoader();
    loader.setDRACOLoader(draco);
    modelPromise = loader.loadAsync(URL).then((gltf) => {
      gltf.scene.traverse((node) => {
        if (!node.isMesh) return;
        node.castShadow = true;
        node.receiveShadow = true;
      });
      return gltf.scene;
    }).catch((error) => {
      modelPromise = null;
      throw error;
    });
  }
  return modelPromise;
}

// Retro CRT ekran dokusu: tarama çizgileri + piksel sahne; emissive renkle çarpılır.
function screenTexture(seed) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 20, size / 2, size / 2, size * 0.75);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(1, "#6b6b6b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  for (let i = 0; i < 6; i += 1) {
    const x = 20 + ((i * 37 + seed * 53) % 190);
    const y = 24 + ((i * 59 + seed * 31) % 150);
    ctx.fillRect(x, y, 26 + ((i * 13) % 20), 12);
  }
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.fillRect(size / 2 - 14, size - 70, 28, 14);
  for (let y = 0; y < size; y += 4) {
    ctx.fillStyle = "rgba(0,0,0,0.32)";
    ctx.fillRect(0, y, size, 1.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false; // ekran UV'leri v=0 üstte
  return tex;
}

/**
 * Duvar boyunca `xs` konumlarına makine kurar. Yerel eksenler: +z ön (oyuncuya bakan yön), orijin = arka-orta, zemin y=0.
 * Çarpışma kutuları hemen eklenir; model yüklenince görünür olur.
 * Dönüş: [{ group, screen, tint, front() }]; `screen` model yüklenince doldurulur.
 */
export function buildArcadeRow({ parent, xs, z, yaw, tints, blockFrom }) {
  return xs.map((x, index) => {
    const group = new THREE.Group();
    group.name = "arcade-machine";
    group.position.set(x, 0, z);
    group.rotation.y = yaw;
    parent.add(group);
    const block = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, ARCADE_HEIGHT, DEPTH));
    block.position.set(0, ARCADE_HEIGHT / 2, DEPTH / 2);
    block.visible = false;
    group.add(block);
    blockFrom(block, { game: true });
    const machine = { group, screen: null, tint: tints[index % tints.length] };
    preloadArcadeModel().then((source) => {
      const model = source.clone(true);
      model.rotation.y = -Math.PI / 2; // ön yüz +x → +z
      const wrap = new THREE.Group();
      wrap.add(model);
      wrap.scale.setScalar(ARCADE_SCALE);
      // rotasyon sonrası: yerel z = ham x, yerel x = -ham z
      wrap.position.set(0, 0, -RAW_BACK_X * ARCADE_SCALE);
      group.add(wrap);
      model.traverse((node) => {
        if (!node.isMesh || node.name !== "GameScreen_Plane") return;
        const tex = screenTexture(index);
        node.material = new THREE.MeshStandardMaterial({
          color: 0x050505, roughness: 0.4, metalness: 0,
          emissive: machine.tint, emissiveMap: tex, emissiveIntensity: 1.5,
        });
        node.castShadow = false;
        machine.screen = node;
        machine.glow = node.material;
      });
    }).catch(() => { /* model yoksa yalnız çarpışma kutusu kalır */ });
    return machine;
  });
}

/** Yürüyen oyuncunun makinelerden birinin önünde (≈1.4 m) olup olmadığını döndürür. */
export function nearestArcade(machines, x, z) {
  const local = new THREE.Vector3();
  let best = null;
  let bestDist = Infinity;
  machines.forEach((machine) => {
    if (!machine.group.parent) return;
    machine.group.updateWorldMatrix(true, false);
    local.set(x, 0, z);
    machine.group.worldToLocal(local);
    if (Math.abs(local.x) > WIDTH * 0.8 + 0.2 || local.z < DEPTH - 0.1 || local.z > DEPTH + 1.6) return;
    const dist = Math.hypot(local.x, local.z - DEPTH);
    if (dist < bestDist) {
      best = machine;
      bestDist = dist;
    }
  });
  return best;
}
