/* Okey 101: 3D ıstaka (masada oturan oyuncunun kamerasından).
 * office.js bu modülü içe aktarır ve sahne/kamera bağlamını verir. Burada yalnız oyuncunun kendi ıstakası ve
 * taşları çizilir; rakipler, deste, açılan perler ve sayaçlar ince 2D bindirmededir (okey101.js).
 * Sürükle-bırak Pointer Events ile çalışır: taş imleci anında izler; bırakılan yer 3D yuvalar ya da DOM hedefleri
 * (taş atma yuvası, açılmış perler) olarak çözülür ve okey101.js'e bildirilir. Hiçbir oyun kuralı burada yoktur. */
import * as THREE from "three";

const COLS = 15;
const ROWS = 2;
const PITCH = 0.064;
const TILE_W = 0.062;
const TILE_H = 0.084;
const TILE_D = 0.028; // okey.gg benzeri kalın taş
const TILT = 0.28; // taşlar arkaya yaslanır
const RACK_W = COLS * PITCH;
// Satır 0 = üst/arka basamak, satır 1 = alt/ön basamak
const ROW_LAYOUT = [
  { baseY: 0.1, baseZ: -0.06 },
  { baseY: 0.034, baseZ: 0.052 },
];

const COLOR = { K: "#d62828", M: "#1d4ed8", S: "#17171c", L: "#d97706" };

function tileCenter(index) {
  const row = Math.floor(index / COLS);
  const col = index % COLS;
  const layout = ROW_LAYOUT[row];
  return {
    x: (col - (COLS - 1) / 2) * PITCH,
    y: layout.baseY + (TILE_H / 2) * Math.cos(TILT),
    z: layout.baseZ - (TILE_H / 2) * Math.sin(TILT),
  };
}

export function createOkey101Rack(ctx) {
  const canvas = ctx.canvas;
  const textures = new Map();
  const faceMats = new Map();
  const tileGeo = new THREE.BoxGeometry(TILE_W, TILE_H, TILE_D, 1, 1, 1);
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xf8f6f1, roughness: 0.38, metalness: 0.03 });
  const backMat = new THREE.MeshStandardMaterial({ map: null, color: 0xffffff, roughness: 0.45, metalness: 0.04 });
  const badgeTex = new Map();
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const tmpV = new THREE.Vector3();

  let root = null;
  let rackGroup = null;
  let marker = null;
  let badgeGroup = null;
  let tiles = new Map(); // id -> { mesh, slot, home: Vector3 }
  let okey = { c: "K", v: 1 };
  let callbacks = {};
  let drag = null;
  let hoverId = "";
  let raf = 0;
  let mounted = false;
  let listeners = [];
  let surfaceY = 0.9; // masa yüzeyinin dünya yüksekliği (mount'ta ölçülür)
  let feltMat = null;

  // ---------------------------------------------------------------- görünüm kaynakları

  function roundRect(g, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    g.beginPath();
    g.moveTo(x + rr, y);
    g.arcTo(x + w, y, x + w, y + h, rr);
    g.arcTo(x + w, y + h, x, y + h, rr);
    g.arcTo(x, y + h, x, y, rr);
    g.arcTo(x, y, x + w, y, rr);
    g.closePath();
  }

  function makeCanvasTex(draw, w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    return tex;
  }

  backMat.map = makeCanvasTex((g, w, h) => {
    const bg = g.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, "#1e3a8a");
    bg.addColorStop(0.5, "#1d4ed8");
    bg.addColorStop(1, "#172554");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,0.18)";
    g.lineWidth = 10;
    roundRect(g, 14, 14, w - 28, h - 28, 28);
    g.stroke();
    g.strokeStyle = "rgba(255,255,255,0.08)";
    g.lineWidth = 2;
    for (let i = 0; i < 9; i += 1) {
      roundRect(g, 28 + i * 4, 28 + i * 4, w - 56 - i * 8, h - 56 - i * 8, 22);
      g.stroke();
    }
    g.fillStyle = "rgba(255,255,255,0.12)";
    g.font = "800 42px Georgia, serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("BCD", w / 2, h / 2);
  }, 256, 340);

  function syncOkey(next) {
    if (!next || next.c == null || next.v == null) return false;
    const changed = okey.c !== next.c || Number(okey.v) !== Number(next.v);
    okey = { c: next.c, v: Number(next.v) };
    if (!changed) return false;
    textures.forEach((tex) => tex.dispose());
    textures.clear();
    faceMats.forEach((mat) => { mat.map = null; mat.dispose(); });
    faceMats.clear();
    tiles.forEach((entry) => {
      if (entry && entry.mesh && entry.tile) entry.mesh.material[4] = faceMaterial(entry.tile);
    });
    return true;
  }

  function faceTexture(tile, as) {
    // Gerçek okey (gösterge+1): joker. Sahte okey: okey yüzünü taşıyan sıradan taş.
    const wild = !tile.joker && tile.c === okey.c && Number(tile.v) === Number(okey.v);
    const fake = Boolean(tile.joker);
    const color = as ? as.c : (fake ? okey.c : tile.c);
    const value = as ? as.v : (fake ? okey.v : tile.v);
    const key = [color, value, wild ? "w" : "", fake ? "f" : "", okey.c, okey.v].join("");
    if (textures.has(key)) return textures.get(key);
    const tex = makeCanvasTex((g, w, h) => {
      const ink = COLOR[color] || "#17171c";
      // okey.gg: kalın beyaz taş, büyük renkli sayı, altta hafif oyuk
      g.fillStyle = "#e8e4dc";
      g.fillRect(0, 0, w, h);
      const face = g.createLinearGradient(0, 0, 0, h);
      face.addColorStop(0, "#ffffff");
      face.addColorStop(0.55, "#f7f7f4");
      face.addColorStop(1, "#ebe8e0");
      g.fillStyle = face;
      roundRect(g, 8, 8, w - 16, h - 16, 36);
      g.fill();
      g.strokeStyle = "rgba(0,0,0,0.08)";
      g.lineWidth = 4;
      roundRect(g, 8, 8, w - 16, h - 16, 36);
      g.stroke();
      if (wild) {
        g.strokeStyle = "#ea580c";
        g.lineWidth = 8;
        roundRect(g, 18, 18, w - 36, h - 36, 26);
        g.stroke();
      }
      g.fillStyle = ink;
      g.font = "900 168px Trebuchet MS, Arial Black, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(value), w / 2, h * 0.42);
      const dx = w / 2;
      const dy = h * 0.78;
      const dimple = g.createRadialGradient(dx, dy - 4, 2, dx, dy, 22);
      dimple.addColorStop(0, "rgba(0,0,0,0.06)");
      dimple.addColorStop(0.55, "rgba(0,0,0,0.03)");
      dimple.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = dimple;
      g.beginPath();
      g.arc(dx, dy, 20, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = "rgba(0,0,0,0.12)";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(dx, dy, 14, 0, Math.PI * 2);
      g.stroke();
      if (wild) {
        g.fillStyle = "#ea580c";
        g.font = "800 52px Georgia, serif";
        g.fillText("★", w - 44, 48);
      } else if (fake) {
        g.fillStyle = "#78716c";
        g.font = "800 26px Trebuchet MS, sans-serif";
        g.fillText("sahte", w / 2, 30);
      }
    }, 256, 340);
    textures.set(key, tex);
    return tex;
  }

  function faceMaterial(tile, as) {
    const tex = faceTexture(tile, as);
    if (!faceMats.has(tex.uuid)) {
      faceMats.set(tex.uuid, new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.28, metalness: 0.05, envMapIntensity: 0.6,
      }));
    }
    return faceMats.get(tex.uuid);
  }

  function badgeTexture(score) {
    const key = String(score);
    if (badgeTex.has(key)) return badgeTex.get(key);
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = 64;
    const g = c.getContext("2d");
    g.fillStyle = "#16a34a";
    const r = 30;
    g.beginPath();
    g.moveTo(r, 2);
    g.arcTo(c.width - 2, 2, c.width - 2, c.height - 2, r);
    g.arcTo(c.width - 2, c.height - 2, 2, c.height - 2, r);
    g.arcTo(2, c.height - 2, 2, 2, r);
    g.arcTo(2, 2, c.width - 2, 2, r);
    g.fill();
    g.fillStyle = "#fff";
    g.font = "800 40px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(key, c.width / 2, c.height / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    badgeTex.set(key, tex);
    return tex;
  }

  function woodTexture() {
    return makeCanvasTex((g, w, h) => {
      const base = g.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, "#c48a52");
      base.addColorStop(0.4, "#a86b38");
      base.addColorStop(1, "#7a4520");
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 110; i += 1) {
        const y = (i * 23 + (i % 7) * 11) % h;
        g.strokeStyle = "rgba(" + (55 + (i % 6) * 10) + "," + (28 + (i % 4) * 4) + ",12," + (0.05 + (i % 5) * 0.025) + ")";
        g.lineWidth = 1 + (i % 4) * 0.6;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.28, y + ((i * 9) % 11) - 5, w * 0.62, y - ((i * 5) % 13) + 4, w, y + ((i % 3) - 1) * 3);
        g.stroke();
      }
      for (let i = 0; i < 18; i += 1) {
        const x = ((i * 47) % w);
        const y = ((i * 79) % h);
        const rg = g.createRadialGradient(x, y, 2, x, y, 18 + (i % 5) * 4);
        rg.addColorStop(0, "rgba(90,45,15,0.14)");
        rg.addColorStop(1, "rgba(90,45,15,0)");
        g.fillStyle = rg;
        g.fillRect(x - 30, y - 30, 60, 60);
      }
      const gloss = g.createLinearGradient(0, 0, 0, h);
      gloss.addColorStop(0, "rgba(255,230,190,0.18)");
      gloss.addColorStop(0.5, "rgba(255,230,190,0)");
      gloss.addColorStop(1, "rgba(40,18,6,0.18)");
      g.fillStyle = gloss;
      g.fillRect(0, 0, w, h);
    }, 512, 512);
  }

  // ---------------------------------------------------------------- ıstaka gövdesi

  let sharedWood = null;
  let sharedDark = null;
  let sharedLip = null;

  function buildShell(withUi = true, lowBack = false) {
    const group = new THREE.Group();
    group.name = "okey101-rack";
    if (!sharedWood) {
      const map = woodTexture();
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(2.2, 1.1);
      sharedWood = new THREE.MeshStandardMaterial({ map, roughness: 0.48, metalness: 0.06, color: 0xffffff });
      sharedDark = new THREE.MeshStandardMaterial({ color: 0x5a3218, roughness: 0.62, metalness: 0.04 });
      sharedLip = new THREE.MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.4, metalness: 0.08 });
    }
    const wood = sharedWood;
    const dark = sharedDark;
    const lip = sharedLip;
    const w = RACK_W + 0.12;
    const add = (width, height, depth, x, y, z, material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material || wood);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    // Gövde: iki basamak + kalın kenar çerçeve
    add(w, ROW_LAYOUT[1].baseY + 0.01, 0.168, 0, (ROW_LAYOUT[1].baseY + 0.01) / 2, ROW_LAYOUT[1].baseZ + 0.018);
    add(w, ROW_LAYOUT[0].baseY + 0.01, 0.155, 0, (ROW_LAYOUT[0].baseY + 0.01) / 2, ROW_LAYOUT[0].baseZ - 0.015);
    // Alt plaka (masa üstünde duran gölge veren taban)
    add(w + 0.02, 0.012, 0.36, 0, 0.006, 0.01, dark);
    if (lowBack) add(w, 0.08, 0.034, 0, 0.04, ROW_LAYOUT[0].baseZ - 0.112);
    else add(w, 0.22, 0.034, 0, 0.11, ROW_LAYOUT[0].baseZ - 0.112);
    // Yan kapaklar — okey.gg benzeri açık krem uçlar
    const cap = new THREE.MeshStandardMaterial({ color: 0xf3efe6, roughness: 0.4, metalness: 0.05 });
    add(0.038, 0.18, 0.36, -w / 2 + 0.019, 0.09, -0.01, cap);
    add(0.038, 0.18, 0.36, w / 2 - 0.019, 0.09, -0.01, cap);
    // Ön dudaklar — biraz daha yüksek ve cilalı
    add(w - 0.05, 0.022, 0.02, 0, ROW_LAYOUT[1].baseY + 0.012, ROW_LAYOUT[1].baseZ + 0.102, lip);
    add(w - 0.05, 0.022, 0.02, 0, ROW_LAYOUT[0].baseY + 0.012, ROW_LAYOUT[0].baseZ + 0.072, lip);
    // Yuva çizgileri
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x2a160a, transparent: true, opacity: 0.28 });
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col <= COLS; col += 1) {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.0018, 0.072), lineMat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set((col - COLS / 2) * PITCH, ROW_LAYOUT[row].baseY + 0.002, ROW_LAYOUT[row].baseZ + 0.028);
        group.add(mesh);
      }
    }
    if (!withUi) return group;
    marker = new THREE.Mesh(
      new THREE.PlaneGeometry(PITCH - 0.004, 0.09),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.55, depthWrite: false }),
    );
    marker.rotation.x = -Math.PI / 2;
    marker.visible = false;
    group.add(marker);
    badgeGroup = new THREE.Group();
    group.add(badgeGroup);
    return group;
  }

  function placeMarker(index) {
    if (!marker) return;
    if (index == null || index < 0) {
      marker.visible = false;
      return;
    }
    const row = Math.floor(index / COLS);
    const c = tileCenter(index);
    marker.position.set(c.x, ROW_LAYOUT[row].baseY + 0.003, ROW_LAYOUT[row].baseZ + 0.025);
    marker.visible = true;
  }

  // ---------------------------------------------------------------- taşlar

  function makeTile(tile) {
    const mesh = new THREE.Mesh(tileGeo, [sideMat, sideMat, sideMat, sideMat, faceMaterial(tile), backMat]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.rotation.x = -TILT;
    mesh.userData.tileId = tile.id;
    rackGroup.add(mesh);
    return mesh;
  }

  /** slots: 30 yuvalık taş dizisi (ya da null); evaluation: {melds:[{start,end,score}]} */
  function setRack(slots, okeyFace, evaluation) {
    if (!mounted) return;
    syncOkey(okeyFace || okey);
    const seen = new Set();
    (slots || []).forEach((tile, index) => {
      if (!tile) return;
      seen.add(tile.id);
      let entry = tiles.get(tile.id);
      const home = tileCenter(index);
      if (!entry) {
        const mesh = makeTile(tile);
        mesh.position.set(home.x, home.y + 0.12, home.z + 0.1); // yeni taş yukarıdan süzülür
        entry = { mesh, slot: index, home: new THREE.Vector3(home.x, home.y, home.z), tile };
        tiles.set(tile.id, entry);
      } else {
        entry.tile = tile;
        entry.mesh.material[4] = faceMaterial(tile);
      }
      entry.slot = index;
      entry.home.set(home.x, home.y, home.z);
    });
    tiles.forEach((entry, id) => {
      if (!seen.has(id) && !(drag && drag.id === id)) {
        rackGroup.remove(entry.mesh);
        tiles.delete(id);
      }
    });
    setBadges(evaluation);
    kick();
  }

  function setBadges(evaluation) {
    if (!badgeGroup) return;
    while (badgeGroup.children.length) {
      const child = badgeGroup.children.pop();
      child.material.dispose();
      child.geometry.dispose();
    }
    ((evaluation && evaluation.melds) || []).forEach((meld) => {
      const row = Math.floor(meld.start / COLS);
      const width = (meld.end - meld.start + 1) * PITCH - 0.006;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(Math.min(width, 0.2), 0.034),
        new THREE.MeshBasicMaterial({ map: badgeTexture(meld.score), transparent: true, depthWrite: false }),
      );
      const mid = ((meld.start % COLS) + (meld.end % COLS)) / 2;
      mesh.rotation.x = -Math.PI / 2 + 0.05;
      mesh.position.set((mid - (COLS - 1) / 2) * PITCH, ROW_LAYOUT[row].baseY + 0.004, ROW_LAYOUT[row].baseZ + 0.062);
      badgeGroup.add(mesh);
    });
  }

  // ---------------------------------------------------------------- animasyon

  function kick() {
    if (!raf && mounted) raf = requestAnimationFrame(tick);
  }

  function tick() {
    raf = 0;
    if (!mounted) return;
    let moving = false;
    tiles.forEach((entry) => {
      if (drag && drag.id === entry.tile.id) return;
      const lift = hoverId === entry.tile.id && !drag ? 0.012 : 0;
      const target = tmpV.set(entry.home.x, entry.home.y + lift, entry.home.z);
      const dist = entry.mesh.position.distanceTo(target);
      if (dist > 0.0004) {
        entry.mesh.position.lerp(target, 0.35);
        moving = true;
      } else {
        entry.mesh.position.copy(target);
      }
    });
    if (moving) raf = requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------- işaretçi

  function setRay(event) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(pointer, ctx.getCamera());
    return true;
  }

  function pickTile(event) {
    if (!setRay(event)) return null;
    const meshes = [];
    tiles.forEach((entry) => meshes.push(entry.mesh));
    const hit = ray.intersectObjects(meshes, false)[0];
    return hit ? hit.object.userData.tileId : null;
  }

  /** Işını ıstaka yerel uzayına taşıyıp en yakın yuvayı bulur (satırın taş yüzeyi düzlemlerine göre). */
  function slotAtRay() {
    if (!rackGroup) return -1;
    rackGroup.updateWorldMatrix(true, false);
    const inv = rackGroup.matrixWorld.clone().invert();
    const origin = ray.ray.origin.clone().applyMatrix4(inv);
    const dir = ray.ray.direction.clone().transformDirection(inv);
    const normal = new THREE.Vector3(0, Math.sin(TILT), Math.cos(TILT));
    const up = new THREE.Vector3(0, Math.cos(TILT), -Math.sin(TILT));
    let best = { index: -1, score: Infinity };
    for (let row = 0; row < ROWS; row += 1) {
      const mid = tileCenter(row * COLS);
      const point = new THREE.Vector3(0, mid.y, mid.z);
      const denom = dir.dot(normal);
      if (Math.abs(denom) < 1e-5) continue;
      const t = point.clone().sub(origin).dot(normal) / denom;
      if (t < 0) continue;
      const hit = origin.clone().addScaledVector(dir, t);
      const v = hit.clone().sub(point).dot(up);
      const u = hit.x;
      if (Math.abs(u) > RACK_W / 2 + PITCH * 0.6 || Math.abs(v) > TILE_H * 0.9) continue;
      const score = Math.abs(v);
      if (score < best.score) {
        const col = Math.max(0, Math.min(COLS - 1, Math.round(u / PITCH + (COLS - 1) / 2)));
        best = { index: row * COLS + col, score };
      }
    }
    return best.index;
  }

  function resolveTarget(event) {
    const el = document.elementFromPoint(event.clientX, event.clientY);
    if (el && el !== canvas && callbacks.resolveDom) {
      const hit = callbacks.resolveDom(el);
      if (hit === false) return null; // katman öğesi üstünde ama geçerli hedef değil
      if (hit) return hit;
    }
    if (!setRay(event)) return null;
    const hit = publicHit(["discard", "meld"]);
    if (hit) return hit.kind === "meld" ? { kind: "meld", owner: hit.owner, index: hit.index } : { kind: "discard" };
    const index = slotAtRay();
    return index >= 0 ? { kind: "slot", index } : null;
  }

  function dragPlane(entry) {
    const camera = ctx.getCamera();
    const world = entry.home.clone();
    rackGroup.localToWorld(world);
    const normal = camera.getWorldDirection(new THREE.Vector3()).negate();
    return new THREE.Plane().setFromNormalAndCoplanarPoint(normal, world.addScaledVector(normal, 0.1));
  }

  function onDown(event) {
    if (!mounted || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (!callbacks.canStart || !callbacks.canStart()) return;
    const id = pickTile(event);
    if (!id) return;
    const entry = tiles.get(id);
    event.preventDefault();
    event.stopImmediatePropagation();
    drag = { id, entry, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, started: false, plane: dragPlane(entry), target: "" };
    try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* yoksay */ }
  }

  function onMove(event) {
    if (!mounted) return;
    if (!drag) {
      if (event.target === canvas) {
        const id = pickTile(event);
        if (id !== hoverId) {
          hoverId = id || "";
          canvas.style.cursor = id ? "grab" : "";
          kick();
        }
        if (!id && callbacks.onPick && setRay(event)) canvas.style.cursor = publicHit(["stock", "take"]) ? "pointer" : "";
      }
      return;
    }
    if (event.pointerId !== drag.pointerId) return;
    if (!drag.started) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
      drag.started = true;
      canvas.style.cursor = "grabbing";
      if (callbacks.onBegin) callbacks.onBegin(drag.id);
    }
    if (setRay(event)) {
      const point = new THREE.Vector3();
      if (ray.ray.intersectPlane(drag.plane, point)) {
        rackGroup.worldToLocal(point);
        drag.entry.mesh.position.copy(point);
      }
    }
    const target = resolveTarget(event);
    placeMarker(target && target.kind === "slot" ? target.index : -1);
    const key = target ? JSON.stringify(target) : "";
    if (key !== drag.target) {
      drag.target = key;
      if (callbacks.onHover) callbacks.onHover(target);
    }
  }

  function onClickPick(event) {
    if (!mounted || event.target !== canvas || performance.now() - lastDragEnd < 300) return;
    if (pickTile(event)) return;
    if (!setRay(event)) return;
    // Seçili taş varken işlek pere tıkla → işle
    const meld = publicHit(["meld"]);
    if (meld && callbacks.onMeldClick) {
      event.preventDefault();
      callbacks.onMeldClick(meld.owner, meld.index);
      return;
    }
    if (!callbacks.onPick) return;
    const hit = publicHit(["stock", "take", "discard"]);
    if (hit) {
      event.preventDefault();
      callbacks.onPick(hit.kind);
    }
  }

  function finish(event, commit) {
    if (!drag) return;
    const current = drag;
    lastDragEnd = performance.now();
    drag = null;
    placeMarker(-1);
    canvas.style.cursor = "";
    try { canvas.releasePointerCapture(current.pointerId); } catch (_) { /* yoksay */ }
    if (callbacks.onHover) callbacks.onHover(null);
    if (current.started && commit && event) {
      if (callbacks.onDrop) callbacks.onDrop(current.id, resolveTarget(event));
    } else if (current.started && callbacks.onCancel) {
      callbacks.onCancel(current.id);
    } else if (!current.started && commit && callbacks.onSelect) {
      // Sürüklemeden kısa tık: taş seç (Taş At / işle için)
      callbacks.onSelect(current.id);
    }
    kick();
  }

  function onUp(event) {
    if (drag && event.pointerId === drag.pointerId) finish(event, true);
  }

  function onCancel() {
    finish(null, false);
  }

  function onDouble(event) {
    if (!mounted || event.target !== canvas || !callbacks.onDouble) return;
    const id = pickTile(event);
    if (id) {
      event.preventDefault();
      callbacks.onDouble(id);
    }
  }

  function listen(target, type, handler, options) {
    target.addEventListener(type, handler, options);
    listeners.push(() => target.removeEventListener(type, handler, options));
  }


  // ---------------------------------------------------------------- genel masa katmanı (herkesin gördüğü)
  // Rakip ıstakaları (yalnız kapalı yüzler), orta deste + gösterge, her oyuncunun atış yığını ve açılan perler gerçek 3D
  // nesnelerdir; masaya oturanlar da, odada dolaşıp bakanlar da aynı durumu görür. Hiçbir oyun kuralı burada yoktur.

  const SEAT_DIST = 0.72; // biraz daha açık masa — geniş açı kadrajda 4 ıstaka net
  const OPP_SCALE = 0.88;
  let pub = null; // { group, parent, felt, picks: [] }
  let lastDragEnd = 0;
  let mountYaw = 0; // oturan oyuncunun koltuk yönü (masa yerel uzayında)
  function matte(color, opacity) {
    return new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
  }

  function flatTile(tile, faceUp, as) {
    const mats = faceUp ? [sideMat, sideMat, sideMat, sideMat, faceMaterial(tile, as), backMat] : [sideMat, sideMat, sideMat, sideMat, backMat, backMat];
    const mesh = new THREE.Mesh(tileGeo, mats);
    mesh.rotation.x = -Math.PI / 2; // +Z yüzü yukarı bakar
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  function attachPublic(tableGroup) {
    detachPublic();
    const group = new THREE.Group();
    group.name = "okey101-public";
    const y = measureSurface(tableGroup, 0, 0) + 0.002;
    group.position.set(0, y, 0);
    const felt = buildFelt();
    felt.position.set(0, y + 0.0012, 0);
    tableGroup.add(felt);
    tableGroup.add(group);
    pub = { group, parent: tableGroup, felt, picks: [], surfaceY: y };
  }

  function detachPublic() {
    if (!pub) return;
    if (pub.group.parent) pub.group.parent.remove(pub.group);
    if (pub.felt && pub.felt.parent) pub.felt.parent.remove(pub.felt);
    pub = null;
  }

  /** state: sunucunun kişiye özel (ya da izleyici) görünümü; flags: { baseYaw, canDraw, canDiscard } */
  function setPublic(state, flags) {
    if (!pub) return;
    const opts = flags || {};
    const g = pub.group;
    while (g.children.length) g.remove(g.children[0]);
    pub.picks = [];
    if (!state || (state.phase !== "play" && state.phase !== "ended")) return;
    const p = state.public || {};
    syncOkey(p.okey || okey);
    const seated = state.you != null;
    const you = seated ? state.you : 0;
    const baseYaw = opts.baseYaw != null ? opts.baseYaw : mountYaw;
    const order = p.order || (state.players || []).map((_, i) => i).filter((i) => (state.players || [])[i]);
    const yawOf = (seat) => baseYaw + (you - seat) * (Math.PI / 2);
    const place = (obj, yaw, local) => {
      obj.position.set(Math.sin(yaw) * SEAT_DIST + Math.cos(yaw) * local.x + Math.sin(yaw) * local.z, 0, Math.cos(yaw) * SEAT_DIST - Math.sin(yaw) * local.x + Math.cos(yaw) * local.z);
      obj.rotation.y = yaw;
    };

    // 1) Rakip ıstakaları: taşların yalnız arka yüzü görünür (sayı gizli), sayı herkes tarafından okunur.
    (state.players || []).forEach((player, seat) => {
      if (!player || (seated && seat === state.you)) return;
      const yaw = yawOf(seat);
      const root = new THREE.Group();
      place(root, yaw, { x: 0, z: 0 });
      root.scale.setScalar(OPP_SCALE);
      root.add(buildShell(false, true));
      const count = Math.min(30, (p.hand_counts || {})[player.id] || 0);
      for (let i = 0; i < count; i += 1) {
        const mesh = new THREE.Mesh(tileGeo, [sideMat, sideMat, sideMat, sideMat, backMat, backMat]);
        const c = tileCenter(i);
        mesh.position.set(c.x, c.y, c.z);
        mesh.rotation.x = -TILT;
        mesh.castShadow = true;
        root.add(mesh);
      }
      g.add(root);
    });

    // 2) Deste + gösterge (masa merkezine yakın, okey.gg gibi)
    const stock = Math.max(0, Number(p.stock_left) || 0);
    const deck = new THREE.Group();
    const perStack = Math.ceil(stock / 4);
    [[-0.034, -0.044], [0.034, -0.044], [-0.034, 0.044], [0.034, 0.044]].forEach(([x, z], k) => {
      const height = Math.max(0, Math.min(perStack, stock - k * perStack));
      for (let h = 0; h < height; h += 1) {
        const tile = new THREE.Mesh(tileGeo, [sideMat, sideMat, sideMat, sideMat, backMat, backMat]);
        tile.rotation.x = Math.PI / 2;
        tile.position.set(x, TILE_D / 2 + h * 0.01, z);
        tile.castShadow = true;
        deck.add(tile);
      }
    });
    // Deste masa merkezinin karşı tarafına yakın (okey.gg: orta saha perlere açık)
    const stockZ = seated ? -0.06 : 0;
    deck.position.set(-0.04, 0, stockZ);
    deck.scale.set(1.45, 1.45, 1.45);
    g.add(deck);
    const stockPick = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.12, 0.22), matte(0xffffff, 0));
    stockPick.position.set(-0.04, 0.06, stockZ);
    stockPick.userData.kind = "stock";
    g.add(stockPick);
    pub.picks.push(stockPick);
    if (opts.canDraw && stock > 0) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.125, 40), matte(0xfbbf24, 0.9));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(-0.04, 0.003, stockZ);
      g.add(ring);
    }
    if (p.indicator) {
      const ind = flatTile(p.indicator, true);
      ind.position.set(0.1, TILE_D * 0.75, stockZ);
      ind.scale.set(1.55, 1.55, 1.55);
      g.add(ind);
    }
    if (p.okey) {
      const okTile = flatTile({ id: "okey-face", c: p.okey.c, v: p.okey.v, joker: false }, true);
      okTile.position.set(0.2, TILE_D * 0.75, stockZ);
      okTile.scale.set(1.4, 1.4, 1.4);
      g.add(okTile);
    }

    // 3) Atış yığınları — keçede, ıstakanın sol/sağ ön köşelerinde (okey.gg)
    const filled = order.length ? order : [0, 1, 2, 3];
    const pos = filled.indexOf(you);
    const leftSeat = seated && pos >= 0 ? filled[(pos + 1) % filled.length] : -1;
    const focus = Boolean(opts.opensFocus);
    const attachSet = new Set((opts.attachTargets || []).map((t) => t.owner + ":" + t.index));
    const DISCARD_SCALE = 1.85;

    // atSeat: konum; tileSeat: hangi atışlar; localX dışarı, localZ oyuncuya doğru
    function addDiscardPile(atSeat, tileSeat, localX, kind, active) {
      const yaw = yawOf(atSeat);
      const root = new THREE.Group();
      place(root, yaw, { x: localX, z: 0.08 });
      root.rotation.y = yaw + (localX > 0 ? -0.7 : 0.7);
      const list = ((p.discards || {})[String(tileSeat)] || []).slice(-5);
      // Boşken de keçe üzerinde hafif yer işareti (kutu değil)
      if (!list.length) {
        const ghost = new THREE.Mesh(
          new THREE.PlaneGeometry(TILE_W * DISCARD_SCALE * 1.05, TILE_H * DISCARD_SCALE * 1.05),
          matte(active ? (active === "discard" ? 0x166534 : 0x854d0e) : 0x0f3d24, active ? 0.55 : 0.28),
        );
        ghost.rotation.x = -Math.PI / 2;
        ghost.position.y = 0.002;
        root.add(ghost);
      }
      list.forEach((tile, k) => {
        const mesh = flatTile(tile, true);
        const scale = DISCARD_SCALE * (0.9 + k * 0.025);
        mesh.scale.set(scale, scale, scale);
        mesh.position.set(k * 0.008, (TILE_D * scale) / 2 + 0.002 + k * 0.006, k * 0.01);
        mesh.rotation.z = (localX > 0 ? -0.12 : 0.12) + k * 0.03;
        root.add(mesh);
      });
      if (kind) {
        const zone = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.26), matte(0xffffff, 0));
        zone.position.y = 0.06;
        zone.userData.kind = kind;
        root.add(zone);
        pub.picks.push(zone);
        if (active) {
          const ring = new THREE.Mesh(
            new THREE.RingGeometry(0.09, 0.115, 32),
            matte(active === "discard" ? 0x4ade80 : 0xfbbf24, 0.95),
          );
          ring.rotation.x = -Math.PI / 2;
          ring.position.y = 0.004;
          root.add(ring);
        }
      }
      g.add(root);
    }

    if (seated && state.you != null) {
      const takeFrom = leftSeat >= 0 ? leftSeat : state.you;
      // Istakanın dışında, keçede — ahşap uçla karışmasın
      addDiscardPile(state.you, takeFrom, -0.72, "take", opts.canDraw ? "take" : null);
      addDiscardPile(state.you, state.you, 0.72, "discard", opts.canDiscard ? "discard" : null);
      (state.players || []).forEach((player, seat) => {
        if (!player || seat === state.you || seat === leftSeat) return;
        addDiscardPile(seat, seat, 0.68, null, null);
      });
    } else {
      (state.players || []).forEach((player, seat) => {
        if (!player) return;
        addDiscardPile(seat, seat, 0.68, null, null);
      });
    }

    // 4) Açılan perler — oyuncu ile deste arası, geniş açıda okunan ızgara
    const meldScale = focus ? 1.55 : 1.35;
    const rowsZ = focus
      ? [0.18, 0.04, -0.1, -0.24, -0.38, 0.32]
      : [0.16, 0.02, -0.12, -0.26, 0.3];
    const pitch = TILE_W * meldScale + 0.008;
    const capacity = 1.05;
    let row = 0;
    let cursor = -capacity / 2;
    (p.opens || []).forEach((open) => {
      (open.melds || []).forEach((meld, index) => {
        const width = meld.tiles.length * pitch;
        if (cursor + width > capacity / 2) { row += 1; cursor = -capacity / 2; }
        if (row >= rowsZ.length) return;
        const holder = new THREE.Group();
        const hot = attachSet.has(open.player + ":" + index);
        holder.position.set(cursor + width / 2 - pitch / 2, 0, rowsZ[row]);
        if (hot) {
          const glow = new THREE.Mesh(
            new THREE.PlaneGeometry(width + 0.05, TILE_H * meldScale + 0.05),
            matte(0x22c55e, 0.55),
          );
          glow.rotation.x = -Math.PI / 2;
          glow.position.y = 0.002;
          holder.add(glow);
        }
        meld.tiles.forEach((t, i) => {
          const mesh = flatTile(t, true, { c: t.fc, v: t.fv });
          mesh.scale.set(meldScale, meldScale, meldScale);
          mesh.position.set((i - (meld.tiles.length - 1) / 2) * pitch, TILE_D * meldScale / 2 + 0.002, 0);
          holder.add(mesh);
        });
        const box = new THREE.Mesh(new THREE.BoxGeometry(width + 0.02, 0.08, TILE_H * meldScale + 0.02), matte(0xffffff, 0));
        box.position.y = 0.035;
        box.userData = { kind: "meld", owner: open.player, index };
        holder.add(box);
        pub.picks.push(box);
        g.add(holder);
        cursor += width + 0.045;
      });
    });
  }

  function publicHit(kinds) {
    if (!pub || !pub.picks.length) return null;
    const hit = ray.intersectObjects(pub.picks, false)[0];
    if (!hit) return null;
    const data = hit.object.userData;
    return !kinds || kinds.includes(data.kind) ? data : null;
  }

  // ---------------------------------------------------------------- yaşam döngüsü

  /** Istakanın duracağı noktada masa yüzeyinin yüksekliğini üstten ışın atarak ölçer. */
  function measureSurface(tableGroup, x, z) {
    tableGroup.updateWorldMatrix(true, true);
    const origin = new THREE.Vector3(x, 3, z);
    tableGroup.localToWorld(origin);
    const caster = new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0), 0, 4);
    const hit = caster.intersectObjects(tableGroup.children, true).find((item) => item.object.isMesh && item.point.y > 0.5 && item.point.y < 1.3);
    return hit ? hit.point.y : 0.92;
  }

  // Masanın üzerine, oyun odasının renkli ışığından bağımsız okunaklı yeşil çuha serilir.
  function buildFelt() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#1d7a45";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1800; i += 1) {
      g.fillStyle = "rgba(" + (i % 2 ? "255,255,255" : "0,40,15") + "," + (0.025 + (i % 5) * 0.01) + ")";
      g.fillRect((i * 97) % 256, (i * 57) % 256, 2, 2);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    tex.colorSpace = THREE.SRGBColorSpace;
    const size = 1.9;
    const r = 0.14;
    const shape = new THREE.Shape();
    shape.moveTo(-size / 2 + r, -size / 2);
    shape.lineTo(size / 2 - r, -size / 2);
    shape.quadraticCurveTo(size / 2, -size / 2, size / 2, -size / 2 + r);
    shape.lineTo(size / 2, size / 2 - r);
    shape.quadraticCurveTo(size / 2, size / 2, size / 2 - r, size / 2);
    shape.lineTo(-size / 2 + r, size / 2);
    shape.quadraticCurveTo(-size / 2, size / 2, -size / 2, size / 2 - r);
    shape.lineTo(-size / 2, -size / 2 + r);
    shape.quadraticCurveTo(-size / 2, -size / 2, -size / 2 + r, -size / 2);
    const geometry = new THREE.ShapeGeometry(shape);
    // ShapeGeometry UV'leri dünya ölçüsündedir; 0..1'e normalle
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / size + 0.5, uv.getY(i) / size + 0.5);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95, metalness: 0 }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.receiveShadow = true;
    mesh.name = "okey101-felt";
    return mesh;
  }

  /** tableGroup: masanın yerel uzayı (merkez 0,0); yaw: koltuğun masa merkezine göre açısı. */
  function mount(tableGroup, yaw) {
    unmount();
    mountYaw = yaw;
    root = new THREE.Group();
    root.name = "okey101-rack-root";
    const dist = SEAT_DIST;
    surfaceY = measureSurface(tableGroup, Math.sin(yaw) * dist, Math.cos(yaw) * dist) + 0.002;
    root.position.set(Math.sin(yaw) * dist, surfaceY, Math.cos(yaw) * dist);
    root.rotation.y = yaw; // yerel +Z oyuncuya (masa dışına) bakar
    rackGroup = buildShell();
    root.add(rackGroup);
    // Oyun odasının loş ışığında taşlar okunaklı kalsın diye ıstakanın üstünde yumuşak bir lamba
    const lamp = new THREE.PointLight(0xfff1d6, 1.1, 2.4, 1.6);
    lamp.position.set(0, 0.75, 0.45);
    root.add(lamp);
    attachPublic(tableGroup);
    tableGroup.add(root);
    mounted = true;
    listen(canvas, "pointerdown", onDown, true);
    listen(window, "pointermove", onMove, true);
    listen(window, "pointerup", onUp, true);
    listen(window, "pointercancel", onCancel, true);
    listen(window, "blur", onCancel);
    listen(canvas, "dblclick", onDouble, true);
    listen(canvas, "click", onClickPick, true);
    listen(window, "keydown", (event) => { if (event.key === "Escape" && drag) finish(null, false); }, true);
  }

  function unmount() {
    mounted = false;
    cancelAnimationFrame(raf);
    raf = 0;
    listeners.forEach((off) => off());
    listeners = [];
    drag = null;
    hoverId = "";
    canvas.style.cursor = "";
    tiles.clear();
    if (root && root.parent) root.parent.remove(root);
    detachPublic();
    root = null;
    rackGroup = null;
    marker = null;
    badgeGroup = null;
  }

  return {
    mount,
    unmount,
    setRack,
    attachPublic,
    detachPublic,
    setPublic,
    publicParent: () => (pub ? pub.parent : null),
    setCallbacks(next) { callbacks = next || {}; },
    cancelDrag() { finish(null, false); },
    get dragging() { return Boolean(drag && drag.started); },
    get mounted() { return mounted; },
    // Kamera yerleşimi için ıstaka ölçüleri
    get geometry() { return { width: RACK_W, dist: SEAT_DIST, height: surfaceY }; },
    stats: () => ({ tiles: tiles.size, badges: badgeGroup ? badgeGroup.children.length : 0, felt: Boolean(pub && pub.felt), publicMeshes: pub ? pub.group.children.length : 0, picks: pub ? pub.picks.map((m) => m.userData.kind) : [] }),
    // Test/hata ayıklama: genel katmandaki bir hedefin (stock / take / discard / meld) ekran koordinatı
    pickScreenPoint(kind) {
      if (!pub) return null;
      const mesh = pub.picks.find((m) => m.userData.kind === kind);
      if (!mesh) return null;
      const world = new THREE.Vector3();
      mesh.getWorldPosition(world);
      world.project(ctx.getCamera());
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + ((world.x + 1) / 2) * rect.width, y: rect.top + ((1 - world.y) / 2) * rect.height };
    },
    // Test/hata ayıklama: bir yuvanın ekran koordinatı
    slotScreenPoint(index) {
      if (!rackGroup) return null;
      const c = tileCenter(index);
      const world = new THREE.Vector3(c.x, c.y, c.z);
      rackGroup.localToWorld(world);
      world.project(ctx.getCamera());
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + ((world.x + 1) / 2) * rect.width, y: rect.top + ((1 - world.y) / 2) * rect.height };
    },
  };
}
