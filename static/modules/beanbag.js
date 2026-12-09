// Oyun Odası konsol TV'sinin önündeki armut koltuklar (Bean Bag) ve oturanın elindeki oyun kontrolcüsü.
// İki model de Draco sıkıştırmalı GLB. Ham modeller dünyada çok uzakta / çok büyük durduğu için yüklemede
// Box3 ile merkezlenir ve gerçek boyuta normalize edilir:
//  - Armut koltuk: orijin = taban merkezi, genişlik ≈ BAG_WIDTH, sırtlık -z'de (oturanın arkası), yüz +z.
//  - Kontrolcü: gömülü Camera ve PointLight düğümleri temizlenir (odanın ışığı/kamerası bozulmasın),
//    ham modelde yüz normali +x, uzak kenar (tetikler) +y, uzun eksen z olduğundan eksenler yeniden dizilir.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";

const BAG_URL = "/static/models/furniture/beanbag.glb";
const PAD_URL = "/static/models/furniture/controller.glb";
export const BAG_WIDTH = 1.15; // m
export const PAD_WIDTH = 0.26; // m (iki sapın arası; oturanın iki avucu arası)
// Oturan kalçanın zeminden yüksekliği (m): koltuk çukuru ≈ 0.23 m, kalça eklemi bunun ~0.1 m üstünde.
export const LOUNGE_HIP = 0.34;
// Oturma noktasının koltuk merkezine göre ön kayması: kalça çukura, sırtlık omuz hizasına gelir.
const SEAT_Z = 0.1;
// Görünmez çarpışma kutusu (m): görünen taban alanından biraz küçük.
const BLOCK_SIZE = 0.95;

let loaderPromise = null;
function loader() {
  if (!loaderPromise) {
    const draco = new DRACOLoader();
    draco.setDecoderPath("/static/vendor/draco/");
    const gltf = new GLTFLoader();
    gltf.setDRACOLoader(draco);
    loaderPromise = gltf;
  }
  return loaderPromise;
}

function load(url) {
  return loader().loadAsync(url).then((gltf) => {
    gltf.scene.updateMatrixWorld(true);
    return gltf.scene;
  });
}

let bagPromise = null;
let padPromise = null;
export function preloadBeanbagModels() {
  if (!bagPromise) bagPromise = load(BAG_URL).catch((error) => { bagPromise = null; throw error; });
  if (!padPromise) padPromise = load(PAD_URL).catch((error) => { padPromise = null; throw error; });
  return Promise.all([bagPromise, padPromise]);
}

/** Kök sahneden Camera / Light düğümlerini söker (GLB dışa aktarımından gömülü gelirler). */
export function stripCameraAndLights(root) {
  const doomed = [];
  root.traverse((node) => {
    if (node.isCamera || node.isLight) doomed.push(node);
  });
  doomed.forEach((node) => node.parent && node.parent.remove(node));
  return doomed.length;
}

function shade(root, castShadow) {
  root.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = castShadow;
    node.receiveShadow = true;
    node.frustumCulled = true;
  });
}

/**
 * Armut koltuk modelini taban-merkez pivotuna ve BAG_WIDTH genişliğine normalize eder.
 * Dönüş: { wrap, scale, size } — wrap'in orijini tabanın ortasıdır.
 */
export function normalizeBag(source) {
  const model = source.clone(true);
  const holder = new THREE.Group();
  holder.add(model);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = BAG_WIDTH / Math.max(size.x, size.z);
  model.position.set(-center.x, -box.min.y, -center.z);
  const wrap = new THREE.Group();
  wrap.add(model);
  wrap.scale.setScalar(scale);
  shade(wrap, true);
  return { wrap, scale, size: size.multiplyScalar(scale) };
}

/**
 * Kontrolcü: Camera/Light temiz, merkezlenmiş, PAD_WIDTH'e ölçekli ve avatarın önünde tutulacak yöne döndürülmüş.
 * Yerel eksenler (dönüş sonrası): x = oyuncunun solu, y = yukarı, z = ileri (TV yönü); yüz yukarı-geriye (oyuncuya) eğik.
 */
export function normalizePad(source) {
  const model = source.clone(true);
  stripCameraAndLights(model);
  const holder = new THREE.Group();
  holder.add(model);
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(holder);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const scale = PAD_WIDTH / size.z; // uzun eksen z
  model.position.set(-center.x, -center.y, -center.z);
  // Ham eksenler → yerel: x(yüz normali) → y(yukarı), y(uzak kenar) → z(ileri), z(uzun) → x(yan).
  const align = new THREE.Group();
  align.add(model);
  align.setRotationFromMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(1, 0, 0),
  ));
  align.scale.setScalar(scale);
  model.traverse((node) => {
    if (!node.isMesh) return;
    node.castShadow = false;
    node.receiveShadow = false;
    // Siyah gövde ışıksız ortamda tamamen kaybolmasın.
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    node.material = materials.map((material) => {
      const copy = material.clone();
      if (copy.color && copy.color.r + copy.color.g + copy.color.b < 0.05) copy.color.setHex(0x23232b);
      if ("metalness" in copy) copy.metalness = Math.min(copy.metalness, 0.15);
      if ("roughness" in copy) copy.roughness = Math.max(copy.roughness, 0.45);
      return copy;
    });
    if (node.material.length === 1) node.material = node.material[0];
  });
  const tilt = new THREE.Group();
  tilt.rotation.x = -0.55; // yüz oyuncuya doğru yatık
  tilt.add(align);
  return tilt;
}

/**
 * Oturanın ellerinin önünde duran kontrolcü. Hemen döner (boş grup); model yüklenince dolar.
 * Kullanım: avatar köküne eklenir, oturma anında visible = true.
 */
export function createPadProp() {
  const holder = new THREE.Group();
  holder.name = "pad-prop";
  holder.visible = false;
  // Kalçadan ~0.3 m yukarı, gövdenin ~0.4 m önünde (iki el hizası).
  holder.position.set(0, LOUNGE_HIP + 0.31, 0.4);
  holder.userData.pad = true;
  padPromise = padPromise || load(PAD_URL).catch((error) => { padPromise = null; throw error; });
  padPromise.then((source) => {
    holder.add(normalizePad(source));
  }).catch(() => { /* model yoksa avatar yine oturur */ });
  return holder;
}

/**
 * Armut koltukları kurar. Her koltuk: yerel eksenler +z ön (TV yönü), orijin = taban merkezi.
 * Oturma noktası markSeat ile işaretlenen çocuk düğümdür; userData.lounge = true ve userData.collider = engel kaydı.
 * Çarpışma kutusu hemen eklenir; model yüklenince görünür olur.
 */
export function buildBeanbags({ parent, spots, markSeat, blockFrom }) {
  return spots.map((spot, index) => {
    const group = new THREE.Group();
    group.name = "beanbag-" + index;
    group.position.set(spot.x, 0, spot.z);
    group.rotation.y = spot.yaw || 0;
    parent.add(group);

    const anchor = new THREE.Group();
    anchor.position.set(0, 0, SEAT_Z);
    group.add(anchor);
    markSeat(anchor);
    anchor.userData.gameRoom = true;
    anchor.userData.lounge = true;

    const block = new THREE.Mesh(new THREE.BoxGeometry(BLOCK_SIZE, 0.5, BLOCK_SIZE));
    block.position.set(0, 0.25, 0);
    block.visible = false;
    group.add(block);
    anchor.userData.collider = blockFrom(block, { game: true, lounge: true });

    (bagPromise = bagPromise || load(BAG_URL).catch((error) => { bagPromise = null; throw error; })).then((source) => {
      group.add(normalizeBag(source).wrap);
    }).catch(() => { /* model yoksa koltuk noktası ve çarpışma yine çalışır */ });
    return { group, seat: anchor };
  });
}
