/* Pişti ve Tavla: masada oturan oyuncunun kamerasından 3D masa üstü.
 * office.js bu modülü içe aktarır ve sahne/kamera bağlamını verir. Burada yalnız görünüm ve sürükle-bırak vardır;
 * kurallar sunucudadır (api/table_games.py), kenar bilgileri ince 2D katmandadır (games.js).
 * Ortak yerel eksenler: x = oyuncunun sağı, z = oyuncuya doğru, y = masa yüzeyinden yukarı. */
import * as THREE from "three";

// ------------------------------------------------------------------ ortak yardımcılar

function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Üstten ışın atıp masa yüzeyinin yüksekliğini ölçer (oyun yüzeyi grubunu yok sayar). */
function measureSurface(tableGroup, x, z) {
  tableGroup.updateWorldMatrix(true, true);
  const origin = new THREE.Vector3(x, 3, z);
  tableGroup.localToWorld(origin);
  const caster = new THREE.Raycaster(origin, new THREE.Vector3(0, -1, 0), 0, 4);
  const skip = (object) => { for (let n = object; n; n = n.parent) if (n.name === "play-surface" || n.name === "table3d-root") return true; return false; };
  const hit = caster.intersectObjects(tableGroup.children, true).find((item) => item.object.isMesh && !skip(item.object) && item.point.y > 0.5 && item.point.y < 1.3);
  return hit ? hit.point.y : 0.92;
}

function buildFelt(size) {
  const tex = canvasTex(256, 256, (g) => {
    g.fillStyle = "#1d7a45";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 1800; i += 1) {
      g.fillStyle = "rgba(" + (i % 2 ? "255,255,255" : "0,40,15") + "," + (0.025 + (i % 5) * 0.01) + ")";
      g.fillRect((i * 97) % 256, (i * 57) % 256, 2, 2);
    }
  });
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 5);
  const r = 0.14;
  const h = size / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-h + r, -h);
  shape.lineTo(h - r, -h);
  shape.quadraticCurveTo(h, -h, h, -h + r);
  shape.lineTo(h, h - r);
  shape.quadraticCurveTo(h, h, h - r, h);
  shape.lineTo(-h + r, h);
  shape.quadraticCurveTo(-h, h, -h, h - r);
  shape.lineTo(-h, -h + r);
  shape.quadraticCurveTo(-h, -h, -h + r, -h);
  const geometry = new THREE.ShapeGeometry(shape);
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / size + 0.5, uv.getY(i) / size + 0.5);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

/** İki oyunun paylaştığı yaşam döngüsü ve işaretçi (sürükleme) yönetimi. */
function createBase(ctx, hooks) {
  const canvas = ctx.canvas;
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const b = {
    root: null,
    felt: null,
    mounted: false,
    surfaceY: 0.9,
    callbacks: {},
    drag: null,
    hoverId: "",
    raf: 0,
    ray,
    listeners: [],
  };

  b.setRay = (event) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(pointer, ctx.getCamera());
    return true;
  };

  /** Işının yerel y = height düzlemiyle kesişimi (yerel koordinat). */
  b.localPoint = (event, height) => {
    if (!b.root || !b.setRay(event)) return null;
    b.root.updateWorldMatrix(true, false);
    const inv = b.root.matrixWorld.clone().invert();
    const o = ray.ray.origin.clone().applyMatrix4(inv);
    const d = ray.ray.direction.clone().transformDirection(inv);
    if (Math.abs(d.y) < 1e-5) return null;
    const t = (height - o.y) / d.y;
    return t < 0 ? null : o.addScaledVector(d, t);
  };

  b.kick = () => {
    if (!b.raf && b.mounted) b.raf = requestAnimationFrame(b.tick);
  };

  b.tick = () => {
    b.raf = 0;
    if (!b.mounted) return;
    if (hooks.tick && hooks.tick()) b.raf = requestAnimationFrame(b.tick);
  };

  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, options);
    b.listeners.push(() => target.removeEventListener(type, handler, options));
  };

  function onDown(event) {
    if (!b.mounted || (event.pointerType === "mouse" && event.button !== 0)) return;
    if (!b.callbacks.canStart || !b.callbacks.canStart()) return;
    const picked = hooks.pick(event);
    if (!picked) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    b.drag = { id: picked.id, entry: picked.entry, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, started: false, target: "" };
    try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* yoksay */ }
  }

  function onMove(event) {
    if (!b.mounted) return;
    if (!b.drag) {
      if (event.target === canvas) {
        const picked = b.callbacks.canStart && b.callbacks.canStart() ? hooks.pick(event) : null;
        const id = picked ? picked.id : "";
        if (id !== b.hoverId) {
          b.hoverId = id;
          canvas.style.cursor = id ? "grab" : "";
          if (hooks.hover) hooks.hover(id);
          b.kick();
        }
      }
      return;
    }
    if (event.pointerId !== b.drag.pointerId) return;
    if (!b.drag.started) {
      if (Math.hypot(event.clientX - b.drag.startX, event.clientY - b.drag.startY) < 4) return;
      b.drag.started = true;
      canvas.style.cursor = "grabbing";
      if (b.callbacks.onBegin) b.callbacks.onBegin(b.drag.id);
    }
    hooks.dragMove(event, b.drag);
    const target = hooks.resolve(event);
    const key = target ? JSON.stringify(target) : "";
    if (key !== b.drag.target) {
      b.drag.target = key;
      if (b.callbacks.onHover) b.callbacks.onHover(target);
    }
  }

  function finish(event, commit) {
    if (!b.drag) return;
    const current = b.drag;
    b.drag = null;
    canvas.style.cursor = "";
    try { canvas.releasePointerCapture(current.pointerId); } catch (_) { /* yoksay */ }
    if (b.callbacks.onHover) b.callbacks.onHover(null);
    if (current.started && commit && event) {
      if (b.callbacks.onDrop) b.callbacks.onDrop(current.id, hooks.resolve(event));
    } else if (current.started && b.callbacks.onCancel) {
      b.callbacks.onCancel(current.id);
    }
    if (hooks.dragEnd) hooks.dragEnd();
    b.kick();
  }

  function onDouble(event) {
    if (!b.mounted || event.target !== canvas || !b.callbacks.onDouble) return;
    const picked = hooks.pick(event);
    if (picked) {
      event.preventDefault();
      b.callbacks.onDouble(picked.id);
    }
  }

  b.finish = finish;

  b.mount = (tableGroup, yaw, options) => {
    b.unmount();
    b.root = new THREE.Group();
    b.root.name = "table3d-root";
    b.surfaceY = measureSurface(tableGroup, 0, 0) + 0.002;
    b.root.position.set(0, b.surfaceY, 0);
    b.root.rotation.y = yaw;
    const lamp = new THREE.PointLight(0xfff1d6, 1.2, 3.2, 1.6);
    lamp.position.set(0, 1.0, 0.3);
    b.root.add(lamp);
    tableGroup.add(b.root);
    if (options && options.felt) {
      b.felt = buildFelt(options.felt);
      b.felt.position.set(0, b.surfaceY + 0.0012, 0);
      tableGroup.add(b.felt);
    }
    b.mounted = true;
    hooks.build(b.root);
    listen(canvas, "pointerdown", onDown, true);
    listen(window, "pointermove", onMove, true);
    listen(window, "pointerup", (event) => { if (b.drag && event.pointerId === b.drag.pointerId) finish(event, true); }, true);
    listen(window, "pointercancel", () => finish(null, false), true);
    listen(window, "blur", () => finish(null, false));
    listen(canvas, "dblclick", onDouble, true);
    listen(window, "keydown", (event) => { if (event.key === "Escape" && b.drag) finish(null, false); }, true);
  };

  b.unmount = () => {
    b.mounted = false;
    cancelAnimationFrame(b.raf);
    b.raf = 0;
    b.listeners.forEach((off) => off());
    b.listeners = [];
    b.drag = null;
    b.hoverId = "";
    canvas.style.cursor = "";
    if (hooks.dispose) hooks.dispose();
    if (b.root && b.root.parent) b.root.parent.remove(b.root);
    if (b.felt && b.felt.parent) b.felt.parent.remove(b.felt);
    b.root = null;
    b.felt = null;
  };

  b.project = (local) => {
    if (!b.root) return null;
    const world = local.clone();
    b.root.localToWorld(world);
    world.project(ctx.getCamera());
    const rect = canvas.getBoundingClientRect();
    return { x: rect.left + ((world.x + 1) / 2) * rect.width, y: rect.top + ((1 - world.y) / 2) * rect.height };
  };

  return b;
}

/** Her varlığı (kart/pul) hedef konum ve dönüşüne yumuşakça taşır; hareket sürüyorsa true döner. */
function stepEntries(entries, skipId) {
  let moving = false;
  entries.forEach((entry, id) => {
    if (id === skipId) return;
    const dist = entry.mesh.position.distanceTo(entry.home);
    const dr = Math.abs(entry.mesh.rotation.x - entry.rot.x) + Math.abs(entry.mesh.rotation.y - entry.rot.y) + Math.abs(entry.mesh.rotation.z - entry.rot.z);
    if (dist > 0.0006 || dr > 0.002) {
      entry.mesh.position.lerp(entry.home, 0.3);
      entry.mesh.rotation.x += (entry.rot.x - entry.mesh.rotation.x) * 0.3;
      entry.mesh.rotation.y += (entry.rot.y - entry.mesh.rotation.y) * 0.3;
      entry.mesh.rotation.z += (entry.rot.z - entry.mesh.rotation.z) * 0.3;
      moving = true;
    } else {
      entry.mesh.position.copy(entry.home);
      entry.mesh.rotation.set(entry.rot.x, entry.rot.y, entry.rot.z);
    }
  });
  return moving;
}

// ------------------------------------------------------------------ Pişti

const CW = 0.1;
const CH = 0.14;
const CT = 0.003;

function cardFace(card) {
  const red = card && (card.s === "H" || card.s === "D");
  const suit = { S: "♠", H: "♥", D: "♦", C: "♣" }[(card && card.s) || "S"];
  const rank = { 1: "A", 11: "J", 12: "Q", 13: "K" }[card && card.r] || String((card && card.r) || "");
  return canvasTex(200, 280, (g, w, h) => {
    g.fillStyle = "#fbfaf6";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#bdb6a4";
    g.lineWidth = 4;
    g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = red ? "#c62828" : "#141414";
    g.textAlign = "left";
    g.font = "700 54px Georgia, serif";
    g.fillText(rank, 16, 60);
    g.font = "44px Georgia, serif";
    g.fillText(suit, 18, 108);
    g.textAlign = "center";
    g.font = "120px Georgia, serif";
    g.fillText(suit, w / 2, h / 2 + 46);
  });
}

function cardBack() {
  return canvasTex(200, 280, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, "#1e3a8a");
    grad.addColorStop(1, "#172554");
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,0.35)";
    g.lineWidth = 3;
    for (let i = 0; i < 6; i += 1) g.strokeRect(14 + i * 6, 14 + i * 6, w - 28 - i * 12, h - 28 - i * 12);
  });
}

export function createPisti3D(ctx) {
  const geo = new THREE.BoxGeometry(CW, CT, CH);
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xf1ede2, roughness: 0.6 });
  const backTex = cardBack();
  const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.55 });
  const faceMats = new Map();
  let entries = new Map(); // id -> { mesh, home, rot, kind }
  let stockMesh = null;
  let state = null;
  let group = null;
  let hoverId = "";

  const faceMat = (card) => {
    if (!card || card.hidden) return backMat;
    let mat = faceMats.get(card.id);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ map: cardFace(card), roughness: 0.45 });
      faceMats.set(card.id, mat);
    }
    return mat;
  };

  function ensure(id, card, kind) {
    let entry = entries.get(id);
    if (!entry) {
      const mesh = new THREE.Mesh(geo, [sideMat, sideMat, faceMat(card), backMat, sideMat, sideMat]);
      mesh.castShadow = true;
      mesh.userData.entryId = id;
      group.add(mesh);
      entry = { mesh, home: new THREE.Vector3(), rot: { x: 0, y: 0, z: 0 }, kind, fresh: true };
      entries.set(id, entry);
    } else {
      entry.mesh.material[2] = faceMat(card);
    }
    entry.kind = kind;
    return entry;
  }

  function place(entry, x, y, z, rx, ry, rz) {
    entry.home.set(x, y, z);
    entry.rot = { x: rx, y: ry, z: rz };
    if (entry.fresh) {
      entry.mesh.position.set(x, y + 0.1, z);
      entry.mesh.rotation.set(rx, ry, rz);
      entry.fresh = false;
    }
  }

  const rel = (state, seat) => ((seat - (state.you || 0)) % 4 + 4) % 4; // 1 sağ, 2 karşı, 3 sol

  function sync() {
    if (!group || !state) return;
    const seen = new Set();
    const pub = state.public || {};
    // elimdeki kartlar: oyuncuya yaslanmış yelpaze
    const hand = state.hand || [];
    hand.forEach((card, i) => {
      const off = i - (hand.length - 1) / 2;
      const entry = ensure("c:" + card.id, card, "hand");
      entry.cardId = card.id;
      const lift = hoverId === "c:" + card.id ? 0.018 : 0;
      place(entry, off * 0.092, 0.066 + lift, 0.66 - Math.abs(off) * 0.008 + i * 0.002, 1.05, -off * 0.05, 0);
      seen.add("c:" + card.id);
    });
    // ortadaki kartlar: üst üste, hafif dağınık
    const floor = (pub.floor || []).slice(-10);
    floor.forEach((card, k) => {
      const entry = ensure("c:" + card.id, card, "floor");
      entry.cardId = card.id;
      place(entry, ((k * 7) % 5 - 2) * 0.012, 0.003 + k * 0.0035, -0.02 + ((k * 3) % 4 - 1.5) * 0.01, 0, (((k * 13) % 9) - 4) * 0.06, 0);
      seen.add("c:" + card.id);
    });
    // rakiplerin kapalı kartları
    (state.players || []).forEach((player, seat) => {
      if (!player || seat === state.you) return;
      const count = Math.min(4, (pub.hand_counts || {})[player.id] || 0);
      const r = rel(state, seat);
      for (let i = 0; i < count; i += 1) {
        const off = i - (count - 1) / 2;
        const id = "o:" + seat + ":" + i;
        const entry = ensure(id, null, "opp");
        if (r === 2) place(entry, off * 0.08, 0.003, -0.64, 0, 0, 0);
        else if (r === 1) place(entry, 0.78, 0.003, off * 0.08, 0, Math.PI / 2, 0);
        else place(entry, -0.78, 0.003, off * 0.08, 0, Math.PI / 2, 0);
        seen.add(id);
      }
    });
    entries.forEach((entry, id) => {
      if (!seen.has(id) && !(b.drag && b.drag.id === id)) {
        group.remove(entry.mesh);
        entries.delete(id);
      }
    });
    // deste: kalan kart sayısına göre kalınlaşan yığın
    const left = Math.max(0, Number(pub.stock_left) || 0);
    if (stockMesh) stockMesh.visible = left > 0;
    if (stockMesh && left > 0) {
      const h = 0.006 + left * 0.0011;
      stockMesh.scale.y = h;
      stockMesh.position.set(0.5, h / 2, -0.14);
    }
    b.kick();
  }

  const b = createBase(ctx, {
    build(root) {
      group = new THREE.Group();
      root.add(group);
      const stackGeo = new THREE.BoxGeometry(CW, 1, CH);
      stockMesh = new THREE.Mesh(stackGeo, [sideMat, sideMat, backMat, backMat, sideMat, sideMat]);
      stockMesh.castShadow = true;
      group.add(stockMesh);
      sync();
    },
    dispose() {
      entries.clear();
      group = null;
      stockMesh = null;
      hoverId = "";
    },
    tick() {
      return stepEntries(entries, b.drag && b.drag.started ? b.drag.id : "");
    },
    hover(id) {
      hoverId = id;
      sync();
    },
    pick(event) {
      if (!b.setRay(event)) return null;
      const meshes = [];
      entries.forEach((entry) => { if (entry.kind === "hand") meshes.push(entry.mesh); });
      const hit = b.ray.intersectObjects(meshes, false)[0];
      if (!hit) return null;
      const id = hit.object.userData.entryId;
      return { id, entry: entries.get(id) };
    },
    dragMove(event, drag) {
      const p = b.localPoint(event, 0.16);
      if (!p) return;
      drag.entry.mesh.position.set(p.x, 0.16, p.z);
      drag.entry.mesh.rotation.set(0.35, 0, 0);
    },
    resolve(event) {
      const p = b.localPoint(event, 0.02);
      if (p && Math.abs(p.x) < 0.34 && p.z > -0.36 && p.z < 0.3) return { kind: "floor" };
      return null;
    },
  });

  return {
    mount: (tableGroup, yaw) => b.mount(tableGroup, yaw, { felt: 1.9 }),
    unmount: b.unmount,
    setState(next) { state = next; sync(); },
    setCallbacks(next) { b.callbacks = next || {}; },
    cancelDrag() { b.finish(null, false); },
    get dragging() { return Boolean(b.drag && b.drag.started); },
    get mounted() { return b.mounted; },
    get geometry() { return { width: 1.5, dist: 0.18, height: b.surfaceY }; },
    stats: () => ({ cards: entries.size, hand: [...entries.values()].filter((e) => e.kind === "hand").length, floor: [...entries.values()].filter((e) => e.kind === "floor").length, felt: Boolean(b.felt) }),
    // Test/hata ayıklama
    handScreenPoint(index) {
      const list = [...entries.values()].filter((e) => e.kind === "hand");
      return list[index] ? b.project(list[index].home) : null;
    },
    floorScreenPoint: () => b.project(new THREE.Vector3(0, 0.02, -0.02)),
  };
}

// ------------------------------------------------------------------ Tavla

const FIELD_HALF = 0.68; // pul sahası yarı genişliği
const PT_W = 0.105;
const BAR_HALF = 0.05;
const BOARD_D = 0.46; // yarı derinlik
const TRAY_X = 0.8;
const CHIP_R = 0.042;
const CHIP_T = 0.016;

/** Hane (0..23) -> yerel konum. Oyuncu hep kendi evini alt sağda görür; siyah için tahta ayna çevrilir. */
function pointPos(index, black) {
  const col = index >= 12 ? index - 12 : 11 - index;
  const top = black ? index < 12 : index >= 12;
  const x = col < 6 ? -FIELD_HALF + (col + 0.5) * PT_W : BAR_HALF + (col - 6 + 0.5) * PT_W;
  return { x, top, col };
}

function diceTexture(n) {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = "#fafafa";
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "#cfcfcf";
    g.lineWidth = 6;
    g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = "#141414";
    const spots = {
      1: [[0.5, 0.5]], 2: [[0.28, 0.28], [0.72, 0.72]], 3: [[0.28, 0.28], [0.5, 0.5], [0.72, 0.72]],
      4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
      5: [[0.28, 0.28], [0.72, 0.28], [0.5, 0.5], [0.28, 0.72], [0.72, 0.72]],
      6: [[0.28, 0.25], [0.72, 0.25], [0.28, 0.5], [0.72, 0.5], [0.28, 0.75], [0.72, 0.75]],
    }[n];
    spots.forEach(([sx, sy]) => { g.beginPath(); g.arc(sx * w, sy * h, 11, 0, Math.PI * 2); g.fill(); });
  });
}

// zar küpünün +x,-x,+y,-y,+z,-z yüzleri
const DIE_FACES = [3, 4, 1, 6, 2, 5];
function dieQuat(value) {
  const e = new THREE.Euler();
  switch (value) {
    case 1: e.set(0, 0, 0); break;
    case 6: e.set(Math.PI, 0, 0); break;
    case 3: e.set(0, 0, Math.PI / 2); break;
    case 4: e.set(0, 0, -Math.PI / 2); break;
    case 2: e.set(-Math.PI / 2, 0, 0); break;
    default: e.set(Math.PI / 2, 0, 0); break;
  }
  return new THREE.Quaternion().setFromEuler(e);
}

export function createTavla3D(ctx) {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.45, metalness: 0.05 });
  const feltMat = new THREE.MeshStandardMaterial({ color: 0x2c6e49, roughness: 0.9 });
  const triMats = [new THREE.MeshStandardMaterial({ color: 0xe8d9b8, roughness: 0.6 }), new THREE.MeshStandardMaterial({ color: 0x7a2323, roughness: 0.6 })];
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf5f0e6, roughness: 0.35, metalness: 0.1 });
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x2a1c14, roughness: 0.4, metalness: 0.15 });
  const chipGeo = new THREE.CylinderGeometry(CHIP_R, CHIP_R, CHIP_T, 28);
  const dieGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);
  const dieMats = DIE_FACES.map((n) => new THREE.MeshStandardMaterial({ map: diceTexture(n), roughness: 0.4 }));
  let group = null;
  let dynamic = null; // her güncellemede yeniden kurulan pullar
  let hiGroup = null; // geçerli hedef parlamaları
  let dice = [];
  let state = null;
  let legal = new Set();
  let dragInfo = null;
  let labelTextures = new Map();

  const isBlack = () => Boolean(state && state.public && state.players && state.players[state.you] && state.players[state.you].id === state.public.black && state.public.black !== state.public.white);

  const triShape = (top) => {
    const s = new THREE.Shape();
    const len = 0.36;
    s.moveTo(-PT_W / 2 + 0.006, 0);
    s.lineTo(PT_W / 2 - 0.006, 0);
    s.lineTo(0, top ? len : -len);
    s.closePath();
    return new THREE.ShapeGeometry(s);
  };
  const triTopGeo = triShape(true);
  const triBotGeo = triShape(false);

  function chipLabel(n) {
    let tex = labelTextures.get(n);
    if (!tex) {
      tex = canvasTex(64, 64, (g, w, h) => {
        g.fillStyle = "rgba(0,0,0,0.55)";
        g.beginPath(); g.arc(w / 2, h / 2, 28, 0, Math.PI * 2); g.fill();
        g.fillStyle = "#ffffff"; g.font = "700 34px Arial"; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(String(n), w / 2, h / 2 + 2);
      });
      labelTextures.set(n, tex);
    }
    return tex;
  }

  /** Bir hanedeki i. pulun yerel konumu. */
  function stackPos(index, i) {
    const p = pointPos(index, isBlack());
    const z = p.top ? -(BOARD_D - 0.05 - CHIP_R) : BOARD_D - 0.05 - CHIP_R;
    return new THREE.Vector3(p.x, CHIP_T / 2 + i * CHIP_T, z);
  }

  function buildStatic(root) {
    group = new THREE.Group();
    root.add(group);
    const frameW = FIELD_HALF + 0.3;
    const base = new THREE.Mesh(new THREE.BoxGeometry(frameW * 2, 0.03, BOARD_D * 2 + 0.12), woodMat);
    base.position.set(0, 0.015 - 0.0005, 0);
    base.receiveShadow = true;
    group.add(base);
    const field = new THREE.Mesh(new THREE.BoxGeometry(FIELD_HALF * 2 + 0.02, 0.004, BOARD_D * 2), feltMat);
    field.position.set(0, 0.032, 0);
    group.add(field);
    const bar = new THREE.Mesh(new THREE.BoxGeometry(BAR_HALF * 2, 0.012, BOARD_D * 2 + 0.04), woodMat);
    bar.position.set(0, 0.036, 0);
    group.add(bar);
    const tray = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.006, BOARD_D * 2), new THREE.MeshStandardMaterial({ color: 0x4d2f1a, roughness: 0.6 }));
    tray.position.set(TRAY_X, 0.032, 0);
    group.add(tray);
    for (let col = 0; col < 12; col += 1) {
      const x = col < 6 ? -FIELD_HALF + (col + 0.5) * PT_W : BAR_HALF + (col - 6 + 0.5) * PT_W;
      const top = new THREE.Mesh(triTopGeo, triMats[col % 2]);
      top.rotation.x = -Math.PI / 2;
      top.position.set(x, 0.0345, -BOARD_D);
      // ShapeGeometry xy düzleminde; x ekseni etrafında -90°: y -> -z. Üst sıra tabandan (z=-BOARD_D) içeri doğru uzar.
      top.scale.y = -1;
      group.add(top);
      const bot = new THREE.Mesh(triBotGeo, triMats[(col + 1) % 2]);
      bot.rotation.x = -Math.PI / 2;
      bot.position.set(x, 0.0345, BOARD_D);
      bot.scale.y = -1;
      group.add(bot);
    }
    dynamic = new THREE.Group();
    hiGroup = new THREE.Group();
    group.add(dynamic, hiGroup);
    for (let i = 0; i < 2; i += 1) {
      const die = new THREE.Mesh(dieGeo, dieMats);
      die.visible = false;
      die.castShadow = true;
      group.add(die);
      dice.push({ mesh: die, value: 0, anim: 0, from: new THREE.Quaternion(), to: new THREE.Quaternion() });
    }
  }

  function rebuild() {
    if (!dynamic || !state) return;
    if (b.drag) return; // sürüklenen pul yok edilmesin; bırakınca dragEnd yeniden kurar
    while (dynamic.children.length) dynamic.remove(dynamic.children[0]);
    const pub = state.public || {};
    const black = isBlack();
    const youId = state.players && state.players[state.you] ? state.players[state.you].id : "";
    const myColorNegative = !black; // beyaz = negatif
    const board = pub.board || Array(24).fill(0);
    board.forEach((count, index) => {
      if (!count) return;
      const n = Math.abs(count);
      const white = count < 0;
      const mine = white === myColorNegative;
      const shown = Math.min(n, 5);
      for (let i = 0; i < shown; i += 1) {
        const chip = new THREE.Mesh(chipGeo, white ? whiteMat : blackMat);
        const pos = stackPos(index, i);
        pos.y += 0.034;
        chip.position.copy(pos);
        chip.castShadow = true;
        if (mine) { chip.userData.point = index; chip.userData.top = i === shown - 1; }
        dynamic.add(chip);
      }
      if (n > 5) {
        const label = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.05), new THREE.MeshBasicMaterial({ map: chipLabel(n), transparent: true }));
        label.rotation.x = -Math.PI / 2;
        const pos = stackPos(index, shown);
        label.position.set(pos.x, 0.034 + pos.y + 0.002, pos.z);
        dynamic.add(label);
      }
    });
    // bar: kendi pullarım alta, rakibinki üste
    const oppId = pub.white === youId ? pub.black : pub.white;
    const bars = [[youId, 1, myColorNegative], [oppId, -1, !myColorNegative]];
    bars.forEach(([id, sign, white]) => {
      const n = (pub.bar || {})[id] || 0;
      for (let i = 0; i < Math.min(n, 6); i += 1) {
        const chip = new THREE.Mesh(chipGeo, white ? whiteMat : blackMat);
        chip.position.set(0, 0.034 + CHIP_T / 2 + 0.01, sign * (0.1 + i * 0.09));
        chip.castShadow = true;
        if (sign === 1) { chip.userData.point = -1; chip.userData.top = i === Math.min(n, 6) - 1; }
        dynamic.add(chip);
      }
    });
    // toplanan pullar: sağdaki tepsi
    [[youId, 1, myColorNegative], [oppId, -1, !myColorNegative]].forEach(([id, sign, white]) => {
      const n = (pub.off || {})[id] || 0;
      for (let i = 0; i < n; i += 1) {
        const chip = new THREE.Mesh(new THREE.CylinderGeometry(CHIP_R * 0.95, CHIP_R * 0.95, 0.008, 24), white ? whiteMat : blackMat);
        chip.position.set(TRAY_X, 0.04 + i * 0.009, sign * 0.3);
        dynamic.add(chip);
      }
    });
    syncDice();
    paintHighlights();
    b.kick();
  }

  function syncDice() {
    const values = (state && state.public && state.public.dice) || [];
    dice.forEach((die, i) => {
      const v = values[i];
      die.mesh.visible = Boolean(v);
      if (!v) { die.value = 0; return; }
      die.mesh.position.set(0.22 + i * 0.12, 0.034 + 0.035, 0.02 * (i ? -1 : 1));
      if (die.value !== v) {
        die.value = v;
        const yaw = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, (i ? 0.5 : -0.4), 0));
        die.to = yaw.multiply(dieQuat(v));
        die.from = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
        die.anim = 1;
      }
    });
  }

  function paintHighlights() {
    if (!hiGroup) return;
    while (hiGroup.children.length) hiGroup.remove(hiGroup.children[0]);
    legal.forEach((target) => {
      if (target === 100) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(0.2, BOARD_D), new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.35, depthWrite: false }));
        m.rotation.x = -Math.PI / 2;
        m.position.set(TRAY_X, 0.04, 0.23);
        hiGroup.add(m);
        return;
      }
      const p = pointPos(target, isBlack());
      const m = new THREE.Mesh(p.top ? triTopGeo : triBotGeo, new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.55, depthWrite: false }));
      m.rotation.x = -Math.PI / 2;
      m.scale.y = -1;
      m.position.set(p.x, 0.04, p.top ? -BOARD_D : BOARD_D);
      hiGroup.add(m);
    });
  }

  const b = createBase(ctx, {
    build: buildStatic,
    dispose() {
      group = dynamic = hiGroup = null;
      dice = [];
      legal = new Set();
      dragInfo = null;
    },
    tick() {
      let moving = false;
      dice.forEach((die) => {
        if (die.anim > 0 && die.mesh.visible) {
          die.anim = Math.max(0, die.anim - 0.05);
          const t = 1 - die.anim;
          die.mesh.quaternion.slerpQuaternions(die.from, die.to, Math.min(1, t * 1.15));
          die.mesh.position.y = 0.069 + Math.sin(t * Math.PI) * 0.12;
          moving = true;
        } else if (die.mesh.visible) {
          die.mesh.quaternion.copy(die.to);
        }
      });
      return moving;
    },
    pick(event) {
      if (!b.setRay(event) || !dynamic) return null;
      const tops = dynamic.children.filter((m) => m.userData.top);
      const hit = b.ray.intersectObjects(tops, false)[0];
      if (!hit) return null;
      const point = hit.object.userData.point;
      return { id: point < 0 ? "bar" : "p" + point, entry: { mesh: hit.object, point } };
    },
    dragMove(event, drag) {
      const p = b.localPoint(event, 0.12);
      if (!p) return;
      drag.entry.mesh.position.set(p.x, 0.12, p.z);
      dragInfo = drag;
    },
    resolve(event) {
      const p = b.localPoint(event, 0.04);
      if (!p) return null;
      if (p.x > FIELD_HALF + 0.05 && Math.abs(p.z) < BOARD_D + 0.05) return { kind: "off" };
      if (Math.abs(p.x) > FIELD_HALF || Math.abs(p.z) > BOARD_D || Math.abs(p.x) < BAR_HALF) return null;
      const black = isBlack();
      const top = p.z < 0;
      const col = p.x < 0 ? Math.floor((p.x + FIELD_HALF) / PT_W) : 6 + Math.floor((p.x - BAR_HALF) / PT_W);
      const c = Math.max(0, Math.min(11, col));
      let index;
      if (!black) index = top ? 12 + c : 11 - c;
      else index = top ? 11 - c : 12 + c;
      // siyah ayna: üst sıra idx 0..11 (sütun c -> 11-c), alt sıra idx 12..23 (sütun c -> 12+c)
      return { kind: "point", index };
    },
    dragEnd() {
      dragInfo = null;
      rebuild();
    },
  });

  return {
    mount: (tableGroup, yaw) => b.mount(tableGroup, yaw, null),
    unmount: b.unmount,
    setState(next) { state = next; rebuild(); },
    setHighlights(targets) { legal = new Set(targets || []); paintHighlights(); },
    setCallbacks(next) { b.callbacks = next || {}; },
    cancelDrag() { b.finish(null, false); },
    get dragging() { return Boolean(b.drag && b.drag.started); },
    get mounted() { return b.mounted; },
    get geometry() { return { width: FIELD_HALF * 2 + 0.55, dist: 0.0, height: b.surfaceY }; },
    stats: () => ({ chips: dynamic ? dynamic.children.filter((m) => m.geometry === chipGeo).length : 0, dice: dice.filter((d) => d.mesh.visible).length, highlights: hiGroup ? hiGroup.children.length : 0 }),
    // Test/hata ayıklama: bir hanenin üst pulunun ekran konumu, bar ve toplama tepsisi
    pointScreenPoint(index, level = 0) {
      if (!b.root) return null;
      const pos = stackPos(index, level);
      pos.y += 0.034;
      return b.project(pos);
    },
    barScreenPoint: () => b.project(new THREE.Vector3(0, 0.05, 0.1)),
    offScreenPoint: () => b.project(new THREE.Vector3(TRAY_X, 0.05, 0.25)),
    get drag() { return dragInfo; },
  };
}
