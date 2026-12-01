/* Okey 101: 3D ıstaka (masada oturan oyuncunun kamerasından).
 * office.js bu modülü içe aktarır ve sahne/kamera bağlamını verir. Burada yalnız oyuncunun kendi ıstakası ve
 * taşları çizilir; rakipler, deste, açılan perler ve sayaçlar ince 2D bindirmededir (okey101.js).
 * Sürükle-bırak Pointer Events ile çalışır: taş imleci anında izler; bırakılan yer 3D yuvalar ya da DOM hedefleri
 * (taş atma yuvası, açılmış perler) olarak çözülür ve okey101.js'e bildirilir. Hiçbir oyun kuralı burada yoktur. */
import * as THREE from "three";

const COLS = 15;
const ROWS = 2;
const PITCH = 0.064;
const TILE_W = 0.059;
const TILE_H = 0.079;
const TILE_D = 0.02;
const TILT = 0.3; // taşlar arkaya yaslanır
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
  const tileGeo = new THREE.BoxGeometry(TILE_W, TILE_H, TILE_D);
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xefe8d8, roughness: 0.5 });
  const backMat = new THREE.MeshStandardMaterial({ color: 0x1e3a8a, roughness: 0.5 });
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

  function faceTexture(tile, as) {
    const wild = !tile.joker && tile.c === okey.c && Number(tile.v) === Number(okey.v);
    const fake = Boolean(tile.joker);
    const color = as ? as.c : (fake ? okey.c : tile.c);
    const value = as ? as.v : (fake ? okey.v : tile.v);
    const key = [color, value, wild ? "w" : "", fake ? "f" : ""].join("");
    if (textures.has(key)) return textures.get(key);
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 340;
    const g = c.getContext("2d");
    const bg = g.createLinearGradient(0, 0, 0, c.height);
    bg.addColorStop(0, "#ffffff");
    bg.addColorStop(0.5, "#fbf7ee");
    bg.addColorStop(1, "#e9dfca");
    g.fillStyle = bg;
    g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = "rgba(120,90,40,0.25)";
    g.lineWidth = 6;
    g.strokeRect(7, 7, c.width - 14, c.height - 14);
    g.fillStyle = COLOR[color] || "#17171c";
    g.font = "900 168px Trebuchet MS, Arial Black, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(String(value), c.width / 2, c.height * 0.4);
    const dx = c.width / 2;
    const dy = c.height * 0.78;
    const rg = g.createRadialGradient(dx - 5, dy - 5, 2, dx, dy, 26);
    rg.addColorStop(0, "#f2ecda");
    rg.addColorStop(1, "#b9b09a");
    g.fillStyle = rg;
    g.beginPath();
    g.arc(dx, dy, 20, 0, Math.PI * 2);
    g.fill();
    if (wild) {
      g.fillStyle = "#f97316";
      g.font = "800 46px Georgia, serif";
      g.fillText("★", c.width - 40, 44);
      g.fillRect(c.width * 0.2, c.height * 0.64, c.width * 0.6, 7);
    } else if (fake) {
      g.fillStyle = "#7c3aed";
      g.font = "800 40px Georgia, serif";
      g.fillText("✦", c.width - 40, 42);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    textures.set(key, tex);
    return tex;
  }

  function faceMaterial(tile, as) {
    const tex = faceTexture(tile, as);
    if (!faceMats.has(tex.uuid)) faceMats.set(tex.uuid, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.34, metalness: 0.02 }));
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
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#b07a45";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 70; i += 1) {
      g.strokeStyle = "rgba(" + (80 + (i % 5) * 8) + ",45,20," + (0.08 + (i % 4) * 0.03) + ")";
      g.lineWidth = 1 + (i % 3);
      const y = (i * 37) % 256;
      g.beginPath();
      g.moveTo(0, y);
      g.bezierCurveTo(80, y + ((i * 7) % 9) - 4, 170, y - ((i * 5) % 9) + 4, 256, y + 2);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---------------------------------------------------------------- ıstaka gövdesi

  let sharedWood = null;
  let sharedDark = null;

  function buildShell(withUi = true, lowBack = false) {
    const group = new THREE.Group();
    group.name = "okey101-rack";
    if (!sharedWood) {
      sharedWood = new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.62, color: 0xffffff });
      sharedDark = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.7 });
    }
    const wood = sharedWood;
    const dark = sharedDark;
    const w = RACK_W + 0.1;
    const add = (width, height, depth, x, y, z, material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material || wood);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    // Basamaklar: ön (alt satır) ve arka (üst satır)
    add(w, ROW_LAYOUT[1].baseY, 0.15, 0, ROW_LAYOUT[1].baseY / 2, ROW_LAYOUT[1].baseZ + 0.02);
    add(w, ROW_LAYOUT[0].baseY, 0.14, 0, ROW_LAYOUT[0].baseY / 2, ROW_LAYOUT[0].baseZ - 0.02);
    // Arka duvar ve yan duvarlar (rakip ıstakalarında alçak: dışarıdan taşların kapalı yüzü görünsün)
    if (lowBack) add(w, 0.07, 0.03, 0, 0.035, ROW_LAYOUT[0].baseZ - 0.105);
    else add(w, 0.2, 0.03, 0, 0.1, ROW_LAYOUT[0].baseZ - 0.105);
    add(0.03, 0.16, 0.34, -w / 2 + 0.015, 0.08, -0.02);
    add(0.03, 0.16, 0.34, w / 2 - 0.015, 0.08, -0.02);
    // Ön dudaklar (taş düşmesin)
    add(w - 0.04, 0.018, 0.016, 0, ROW_LAYOUT[1].baseY + 0.009, ROW_LAYOUT[1].baseZ + 0.098, dark);
    add(w - 0.04, 0.018, 0.016, 0, ROW_LAYOUT[0].baseY + 0.009, ROW_LAYOUT[0].baseZ + 0.07, dark);
    // Yuva çizgileri: her sıranın altında ince bölme izleri
    const lineMat = new THREE.MeshBasicMaterial({ color: 0x3b2410, transparent: true, opacity: 0.35 });
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col <= COLS; col += 1) {
        const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.002, 0.07), lineMat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set((col - COLS / 2) * PITCH, ROW_LAYOUT[row].baseY + 0.0015, ROW_LAYOUT[row].baseZ + 0.025);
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
    okey = okeyFace || okey;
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
    if (!mounted || event.target !== canvas || !callbacks.onPick || performance.now() - lastDragEnd < 300) return;
    if (pickTile(event)) return;
    if (!setRay(event)) return;
    const hit = publicHit(["stock", "take"]);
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

  const SEAT_DIST = 0.66;
  const OPP_SCALE = 0.82;
  const MELD_SCALE = 0.8;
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
    okey = p.okey || okey;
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

    // 2) Orta deste (kalan taş sayısına göre alçalır) ve yüzü açık gösterge
    const stock = Math.max(0, Number(p.stock_left) || 0);
    const deck = new THREE.Group();
    const perStack = Math.ceil(stock / 4);
    [[-0.034, -0.044], [0.034, -0.044], [-0.034, 0.044], [0.034, 0.044]].forEach(([x, z], k) => {
      const height = Math.max(0, Math.min(perStack, stock - k * perStack));
      for (let h = 0; h < height; h += 1) {
        const tile = new THREE.Mesh(tileGeo, [sideMat, sideMat, sideMat, sideMat, backMat, backMat]);
        tile.rotation.x = Math.PI / 2; // arka yüz yukarı
        tile.position.set(x, TILE_D / 2 + h * 0.008, z);
        tile.castShadow = true;
        deck.add(tile);
      }
    });
    deck.position.set(-0.1, 0, 0);
    deck.scale.set(1.25, 1.25, 1.25);
    g.add(deck);
    const stockPick = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.12, 0.2), matte(0xffffff, 0));
    stockPick.position.set(-0.1, 0.06, 0);
    stockPick.userData.kind = "stock";
    g.add(stockPick);
    pub.picks.push(stockPick);
    if (opts.canDraw && stock > 0) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.115, 40), matte(0xfbbf24, 0.85));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(-0.1, 0.003, 0);
      g.add(ring);
    }
    if (p.indicator) {
      const ind = flatTile(p.indicator, true);
      ind.position.set(0.1, TILE_D * 0.7, 0);
      ind.scale.set(1.4, 1.4, 1.4);
      ind.rotation.z = 0.12;
      g.add(ind);
    }

    // 3) Her oyuncunun atış yığını — son taş yüzü açık ve büyütülmüş (3D'de 2D keçe gizli).
    const filled = order.length ? order : [0, 1, 2, 3];
    const pos = filled.indexOf(you);
    const leftSeat = seated && pos >= 0 ? filled[(pos + 1) % filled.length] : -1;
    const DISCARD_SCALE = 1.85;
    (state.players || []).forEach((player, seat) => {
      if (!player) return;
      const yaw = yawOf(seat);
      const root = new THREE.Group();
      // Yandan alınabilir yığın: oyuncunun sol-önüne yaklaştır ki net görünsün.
      const local = seat === leftSeat
        ? { x: 0.28, z: -0.22 }
        : (seated && seat === state.you ? { x: 0.48, z: -0.28 } : { x: 0.42, z: -0.34 });
      place(root, yaw, local);
      const slot = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.2), matte(seat === leftSeat ? 0x1a4d2e : 0x052e1a, 0.7));
      slot.rotation.x = -Math.PI / 2;
      slot.position.y = 0.002;
      root.add(slot);
      const list = ((p.discards || {})[String(seat)] || []).slice(-4);
      list.forEach((tile, k) => {
        const mesh = flatTile(tile, true);
        const isTop = k === list.length - 1;
        const scale = isTop ? DISCARD_SCALE : DISCARD_SCALE * 0.92;
        mesh.scale.set(scale, scale, scale);
        mesh.position.set(
          ((k * 5) % 3 - 1) * 0.006,
          (TILE_D * scale) / 2 + k * (TILE_D * scale * 0.85) + 0.004,
          ((k * 3) % 3 - 1) * 0.006,
        );
        mesh.rotation.z = (((k * 7) % 5) - 2) * 0.04;
        root.add(mesh);
      });
      if (seated && seat === state.you) {
        const zone = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.24), matte(0xffffff, 0));
        zone.position.y = 0.05;
        zone.userData.kind = "discard";
        root.add(zone);
        pub.picks.push(zone);
        if (opts.canDiscard) {
          const frame = new THREE.Mesh(new THREE.RingGeometry(0.09, 0.11, 4, 1, Math.PI / 4), matte(0x4ade80, 0.95));
          frame.rotation.x = -Math.PI / 2;
          frame.position.y = 0.006;
          frame.scale.set(1.2, 1.5, 1);
          root.add(frame);
        }
      } else if (seat === leftSeat) {
        const zone = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 0.26), matte(0xffffff, 0));
        zone.position.y = 0.06;
        zone.userData.kind = "take";
        root.add(zone);
        pub.picks.push(zone);
        // Yandan taş varken her zaman sarı çerçeve — sıra sende olmasa da rakibin attığı görünsün.
        if (list.length) {
          const frame = new THREE.Mesh(new THREE.RingGeometry(0.1, 0.125, 4, 1, Math.PI / 4), matte(opts.canDraw ? 0xfbbf24 : 0x94a3b8, opts.canDraw ? 0.98 : 0.75));
          frame.rotation.x = -Math.PI / 2;
          frame.position.y = 0.006;
          frame.scale.set(1.25, 1.55, 1);
          root.add(frame);
        }
      }
      g.add(root);
    });

    // 4) Açılan perler: masa ortasında düzenli sıralar (yüzü açık, jokerin temsil ettiği sayıyla)
    const rowsZ = [-0.14, -0.2, -0.26, -0.32, -0.38, 0.14, 0.2, 0.26, 0.32, 0.38];
    const pitch = TILE_W * MELD_SCALE + 0.002;
    const capacity = 0.72;
    let row = 0;
    let cursor = -capacity / 2;
    (p.opens || []).forEach((open) => {
      (open.melds || []).forEach((meld, index) => {
        const width = meld.tiles.length * pitch;
        if (cursor + width > capacity / 2) { row += 1; cursor = -capacity / 2; }
        if (row >= rowsZ.length) return;
        const holder = new THREE.Group();
        holder.position.set(cursor + width / 2 - pitch / 2, 0, rowsZ[row]);
        meld.tiles.forEach((t, i) => {
          const mesh = flatTile(t, true, { c: t.fc, v: t.fv });
          mesh.scale.set(MELD_SCALE, MELD_SCALE, MELD_SCALE);
          mesh.position.set((i - (meld.tiles.length - 1) / 2) * pitch, TILE_D * MELD_SCALE / 2, 0);
          holder.add(mesh);
        });
        const box = new THREE.Mesh(new THREE.BoxGeometry(width + 0.01, 0.05, TILE_H * MELD_SCALE + 0.01), matte(0xffffff, 0));
        box.position.y = 0.025;
        box.userData = { kind: "meld", owner: open.player, index };
        holder.add(box);
        pub.picks.push(box);
        g.add(holder);
        cursor += width + 0.025;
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
    const dist = 0.66;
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
    get geometry() { return { width: RACK_W, dist: 0.66, height: surfaceY }; },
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
