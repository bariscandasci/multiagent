// Oyun Odası lounge kanepesi: Draco sıkıştırmalı GLB (sofa3.glb), 3 oturma noktası.
// Ham model: genişlik 4.0 (şezlong dahil), oturma yüzeyi y≈0.75, minder merkezleri x = -1.33 / -0.23 / 0.74.
// SOFA_SCALE ile toplam genişlik ≈ 2.5 m, oturma yüksekliği ≈ 0.46 m olur (karakter kalçası ≈ 0.55 m).
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

const URL = "/static/models/furniture/sofa3.glb";
export const SOFA_SCALE = 0.62;
const RAW_CENTER_X = -0.0188; // ham sınır kutusu x merkezi
const RAW_MIN_Y = -0.0176; // ayak tabanı
const RAW_SEAT_Z = 0.15; // minder derinliği merkezi
const RAW_SEAT_X = [-1.33, -0.23, 0.74]; // sol, orta, sağ (şezlong başı) minder merkezleri
const SEAT_BACK_SHIFT = -0.15; // oturan gövde sırtlığa yaslansın (yerel z, m)

let modelPromise = null;
export function preloadSofaModel() {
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

/**
 * Kanepeyi kurar. Yerel eksenler: +z ön (oturanın baktığı yön), x sağ, y yukarı, orijin = minderlerin ortası, zemin y=0.
 * Oturma noktaları, kanepe grubunun çocuğu olan 3 işaretli koltuk düğümüdür (markSeat). Çarpışma kutuları hemen
 * eklenir; model yüklenince görünür olur (koltuk kimlikleri sabit kalır).
 */
export function buildLoungeSofa({ parent, x, z, yaw, markSeat, blockFrom }) {
  const group = new THREE.Group();
  group.name = "lounge-sofa";
  group.position.set(x, 0, z);
  group.rotation.y = yaw;
  parent.add(group);

  const k = SOFA_SCALE;
  const seats = RAW_SEAT_X.map((rawX) => {
    const anchor = new THREE.Group();
    anchor.position.set((rawX - RAW_CENTER_X) * k, 0, SEAT_BACK_SHIFT);
    group.add(anchor);
    markSeat(anchor);
    anchor.userData.gameRoom = true;
    return anchor;
  });

  // Çarpışma: ana gövde + şezlong kolu (görünmez kutular, yerel ölçülerle).
  const addBlock = (x0, x1, z0, z1) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.6, z1 - z0));
    box.position.set((x0 + x1) / 2, 0.3, (z0 + z1) / 2);
    box.visible = false;
    group.add(box);
    return box;
  };
  const halfW = 2.0 * k + 0.02;
  const backZ = (-0.65 - RAW_SEAT_Z) * k;
  const frontZ = (0.63 - RAW_SEAT_Z) * k;
  const chaiseZ = (2.15 - RAW_SEAT_Z) * k;
  const bodyBlock = addBlock(-halfW, halfW, backZ, frontZ);
  const chaiseBlock = addBlock((0.1 - RAW_CENTER_X) * k, halfW, frontZ, chaiseZ);
  blockFrom(bodyBlock, { game: true });
  blockFrom(chaiseBlock, { game: true });

  preloadSofaModel().then((source) => {
    const model = source.clone(true);
    const wrap = new THREE.Group();
    wrap.add(model);
    wrap.scale.setScalar(k);
    // Ayaklar tam y=0'a, minder merkezi orijine.
    wrap.position.set(-RAW_CENTER_X * k, -RAW_MIN_Y * k, -RAW_SEAT_Z * k);
    group.add(wrap);
  }).catch(() => { /* model yoksa koltuk noktaları yine çalışır */ });

  return { group, seats };
}
