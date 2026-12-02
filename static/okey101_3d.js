/* Okey 101: 3D ıstaka (masada oturan oyuncunun kamerasından).
 * office.js bu modülü içe aktarır ve sahne/kamera bağlamını verir. Burada yalnız oyuncunun kendi ıstakası ve
 * taşları çizilir; rakipler, deste, açılan perler ve sayaçlar ince 2D bindirmededir (okey101.js).
 * Sürükle-bırak Pointer Events ile çalışır: taş imleci anında izler; bırakılan yer 3D yuvalar ya da DOM hedefleri
 * (taş atma yuvası, açılmış perler) olarak çözülür ve okey101.js'e bildirilir. Hiçbir oyun kuralı burada yoktur. */
import * as THREE from "three";

const COLS = 15;
const ROWS = 2;
const PITCH = 0.078;
const TILE_W = 0.074;
const TILE_H = 0.100;
const TILE_D = 0.036;
const TILT = 0.24;
const RACK_W = COLS * PITCH;
const ROW_LAYOUT = [
  { baseY: 0.092, baseZ: -0.055 },
  { baseY: 0.032, baseZ: 0.055 },
];

// okey.gg mürekkep renkleri
const COLOR = { K: "#c62828", M: "#1565c0", S: "#1a1a1a", L: "#f9a825" };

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
  const sideMat = new THREE.MeshStandardMaterial({ color: 0xfafaf8, roughness: 0.36, metalness: 0.02 });
  const backMat = new THREE.MeshStandardMaterial({ map: null, color: 0xffffff, roughness: 0.42, metalness: 0.03 });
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
    // okey.gg: düz koyu mavi sırt, ince çerçeve
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, "#1e4a9a");
    bg.addColorStop(1, "#163778");
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(255,255,255,0.22)";
    g.lineWidth = 14;
    roundRect(g, 18, 18, w - 36, h - 36, 32);
    g.stroke();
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
      const ink = COLOR[color] || "#1a1a1a";
      // okey.gg taş yüzü: mat beyaz, yuvarlak köşe, büyük sayı, alt oyuk
      g.fillStyle = "#d0cdc6";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#fbfbfa";
      roundRect(g, 6, 6, w - 12, h - 12, 40);
      g.fill();
      g.strokeStyle = "rgba(0,0,0,0.06)";
      g.lineWidth = 3;
      roundRect(g, 6, 6, w - 12, h - 12, 40);
      g.stroke();
      if (wild) {
        g.strokeStyle = "#ef6c00";
        g.lineWidth = 7;
        roundRect(g, 16, 16, w - 32, h - 32, 28);
        g.stroke();
      }
      g.fillStyle = ink;
      g.font = "900 176px Tahoma, Trebuchet MS, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(value), w / 2, h * 0.40);
      const dx = w / 2;
      const dy = h * 0.80;
      g.strokeStyle = "rgba(0,0,0,0.14)";
      g.lineWidth = 3;
      g.beginPath();
      g.arc(dx, dy, 16, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = "rgba(0,0,0,0.04)";
      g.beginPath();
      g.arc(dx, dy, 12, 0, Math.PI * 2);
      g.fill();
      if (wild) {
        g.fillStyle = "#ef6c00";
        g.font = "800 48px Georgia, serif";
        g.fillText("★", w - 42, 44);
      } else if (fake) {
        g.fillStyle = "#78716c";
        g.font = "800 24px Tahoma, sans-serif";
        g.fillText("sahte", w / 2, 28);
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
    // okey.gg ıstaka: orta ton ceviz, ince damar, az parlak
    return makeCanvasTex((g, w, h) => {
      const base = g.createLinearGradient(0, 0, w, h);
      base.addColorStop(0, "#a0673f");
      base.addColorStop(0.35, "#8d5a32");
      base.addColorStop(0.7, "#734526");
      base.addColorStop(1, "#5c3618");
      g.fillStyle = base;
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 90; i += 1) {
        const y = (i * 19 + (i % 5) * 7) % h;
        g.strokeStyle = "rgba(40,22,10," + (0.04 + (i % 4) * 0.02) + ")";
        g.lineWidth = 1 + (i % 3) * 0.4;
        g.beginPath();
        g.moveTo(0, y);
        g.bezierCurveTo(w * 0.3, y + ((i * 7) % 9) - 4, w * 0.7, y - ((i * 5) % 8) + 3, w, y);
        g.stroke();
      }
      const gloss = g.createLinearGradient(0, 0, 0, h);
      gloss.addColorStop(0, "rgba(255,220,180,0.12)");
      gloss.addColorStop(0.5, "rgba(255,220,180,0)");
      gloss.addColorStop(1, "rgba(30,14,6,0.16)");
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
      map.repeat.set(1.8, 1.0);
      sharedWood = new THREE.MeshStandardMaterial({ map, roughness: 0.55, metalness: 0.04, color: 0xffffff });
      sharedDark = new THREE.MeshStandardMaterial({ color: 0x4a2c14, roughness: 0.7, metalness: 0.03 });
      sharedLip = new THREE.MeshStandardMaterial({ color: 0x6b3f1f, roughness: 0.48, metalness: 0.05 });
    }
    const wood = sharedWood;
    const dark = sharedDark;
    const lip = sharedLip;
    const w = RACK_W + 0.1;
    const add = (width, height, depth, x, y, z, material) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material || wood);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    // okey.gg: alçak iki basamaklı ıstaka, sade profil
    add(w, ROW_LAYOUT[1].baseY + 0.008, 0.15, 0, (ROW_LAYOUT[1].baseY + 0.008) / 2, ROW_LAYOUT[1].baseZ + 0.014);
    add(w, ROW_LAYOUT[0].baseY + 0.008, 0.14, 0, (ROW_LAYOUT[0].baseY + 0.008) / 2, ROW_LAYOUT[0].baseZ - 0.01);
    add(w + 0.016, 0.01, 0.32, 0, 0.005, 0.01, dark);
    if (lowBack) add(w, 0.055, 0.028, 0, 0.03, ROW_LAYOUT[0].baseZ - 0.095);
    else add(w, 0.14, 0.028, 0, 0.075, ROW_LAYOUT[0].baseZ - 0.095);
    // Krem yan kapaklar
    const cap = new THREE.MeshStandardMaterial({ color: 0xf5f0e6, roughness: 0.42, metalness: 0.04 });
    add(0.032, 0.14, 0.32, -w / 2 + 0.016, 0.072, 0, cap);
    add(0.032, 0.14, 0.32, w / 2 - 0.016, 0.072, 0, cap);
    // İnce ön dudak
    add(w - 0.06, 0.016, 0.016, 0, ROW_LAYOUT[1].baseY + 0.008, ROW_LAYOUT[1].baseZ + 0.088, lip);
    add(w - 0.06, 0.016, 0.016, 0, ROW_LAYOUT[0].baseY + 0.008, ROW_LAYOUT[0].baseZ + 0.06, lip);
    if (!withUi) return group;
    marker = new THREE.Mesh(
      new THREE.PlaneGeometry(PITCH - 0.004, 0.085),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.5, depthWrite: false }),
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

  const SEAT_DIST = 0.68;
  const OPP_SCALE = 0.78;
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
    deck.scale.set(0.84, 0.84, 0.84); // gerçek okey taşı oranı: önceki devasa ölçünün ~%58'i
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
      ind.position.set(0.07, TILE_D * 0.45, stockZ);
      ind.scale.set(0.9, 0.9, 0.9);
      g.add(ind);
    }
    if (p.okey) {
      const okTile = flatTile({ id: "okey-face", c: p.okey.c, v: p.okey.v, joker: false }, true);
      okTile.position.set(0.14, TILE_D * 0.42, stockZ);
      okTile.scale.set(0.82, 0.82, 0.82);
      g.add(okTile);
    }

    // 3) Atış yığınları — keçede, ıstakanın sol/sağ ön köşelerinde (okey.gg)
    const filled = order.length ? order : [0, 1, 2, 3];
    const pos = filled.indexOf(you);
    const leftSeat = seated && pos >= 0 ? filled[(pos + 1) % filled.length] : -1;
    const focus = Boolean(opts.opensFocus);
    const attachSet = new Set((opts.attachTargets || []).map((t) => t.owner + ":" + t.index));
    const DISCARD_SCALE = 1.25; // atılan taşlar yüzü yukarı, sayı net okunur; önceki ölçünün ~%58'i

    // atSeat: konum; tileSeat: hangi atışlar; localX dışarı, localZ oyuncuya doğru
    function addDiscardPile(atSeat, tileSeat, localX, kind, active) {
      const yaw = yawOf(atSeat);
      const root = new THREE.Group();
      place(root, yaw, { x: localX, z: 0.1 });
      root.rotation.y = yaw + (localX > 0 ? -0.65 : 0.65);
      const list = ((p.discards || {})[String(tileSeat)] || []).slice(-6);
      // Boşken de keçe üzerinde hafif yer işareti (kutu değil)
      if (!list.length) {
        const ghost = new THREE.Mesh(
          new THREE.PlaneGeometry(TILE_W * DISCARD_SCALE * 1.05, TILE_H * DISCARD_SCALE * 1.05),
          matte(active ? (active === "discard" ? 0x5c1420 : 0x854d0e) : 0x4a1018, active ? 0.55 : 0.28),
        );
        ghost.rotation.x = -Math.PI / 2;
        ghost.position.y = 0.002;
        root.add(ghost);
      }
      // Yeni atılan taş üste istiflenir: her taş bir öncekinin kalınlığı kadar yukarıda, hafif kaymış (sayılar okunur).
      list.forEach((tile, k) => {
        const mesh = flatTile(tile, true);
        const scale = DISCARD_SCALE;
        mesh.scale.set(scale, scale, scale);
        mesh.position.set(k * 0.012, (TILE_D * scale) / 2 + 0.002 + k * TILE_D * scale * 0.9, k * 0.02);
        mesh.rotation.z = (localX > 0 ? -0.1 : 0.1) + (k % 2 ? 0.05 : -0.04);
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
      addDiscardPile(state.you, takeFrom, -0.82, "take", opts.canDraw ? "take" : null);
      addDiscardPile(state.you, state.you, 0.82, "discard", opts.canDiscard ? "discard" : null);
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

    // 4) Açılan perler — her oyuncunun perleri KENDİ önündeki keçe şeridine, kendi oturuş yönüne paralel dizilir
    // (alt: bize okunur, üst: karşıya dönük, yanlar: ±90°). Taşlar önceki ölçünün %65'i; satır dolunca hemen
    // önündeki (merkeze doğru) 2. satıra geçer ve ıstakaların / merkez destenin altına girmez.
    const meldScale = focus ? 0.65 : 0.53;
    const pitch = TILE_W * meldScale + 0.004;
    const rowStep = TILE_H * meldScale + 0.035;
    const capacity = 0.76; // yan şeritlerle köşede çakışmayacak genişlik
    const maxRows = focus ? 4 : 3;
    const firstRowZ = -0.2; // ıstakanın iç kenarından sonra, merkeze doğru
    (p.opens || []).forEach((open) => {
      const seat = open.seat != null ? open.seat : (state.players || []).findIndex((pl) => pl && pl.id === open.player);
      if (seat == null || seat < 0) return;
      const yaw = yawOf(seat);
      const lane = new THREE.Group();
      place(lane, yaw, { x: 0, z: 0 });
      lane.rotation.y = yaw;
      let row = 0;
      let cursor = -capacity / 2;
      (open.melds || []).forEach((meld, index) => {
        const width = meld.tiles.length * pitch;
        if (cursor + width > capacity / 2) { row += 1; cursor = -capacity / 2; }
        if (row >= maxRows) return;
        const holder = new THREE.Group();
        const hot = attachSet.has(open.player + ":" + index);
        holder.position.set(cursor + width / 2 - pitch / 2, 0, firstRowZ - row * rowStep);
        if (hot) {
          const glow = new THREE.Mesh(new THREE.PlaneGeometry(width + 0.03, TILE_H * meldScale + 0.03), matte(0x22c55e, 0.55));
          glow.rotation.x = -Math.PI / 2;
          glow.position.y = 0.002;
          holder.add(glow);
        }
        meld.tiles.forEach((tile, i) => {
          const mesh = flatTile(tile, true, { c: tile.fc, v: tile.fv });
          mesh.scale.set(meldScale, meldScale, meldScale);
          mesh.position.set((i - (meld.tiles.length - 1) / 2) * pitch, TILE_D * meldScale / 2 + 0.002, 0);
          holder.add(mesh);
        });
        const box = new THREE.Mesh(new THREE.BoxGeometry(width + 0.02, 0.06, TILE_H * meldScale + 0.02), matte(0xffffff, 0));
        box.position.y = 0.03;
        box.userData = { kind: "meld", owner: open.player, index };
        holder.add(box);
        pub.picks.push(box);
        lane.add(holder);
        cursor += width + 0.03;
      });
      g.add(lane);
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

  // okey.gg kırmızı keçe — oyun boyunca masayı kaplar
  function buildFelt() {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 256;
    const g = c.getContext("2d");
    g.fillStyle = "#8b1e2d";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2200; i += 1) {
      g.fillStyle = "rgba(" + (i % 2 ? "255,200,200" : "40,0,10") + "," + (0.02 + (i % 5) * 0.008) + ")";
      g.fillRect((i * 97) % 256, (i * 57) % 256, 2, 2);
    }
    const soft = g.createRadialGradient(128, 128, 20, 128, 128, 160);
    soft.addColorStop(0, "rgba(180,40,55,0.25)");
    soft.addColorStop(1, "rgba(60,10,18,0.35)");
    g.fillStyle = soft;
    g.fillRect(0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    tex.colorSpace = THREE.SRGBColorSpace;
    const size = 1.95;
    const r = 0.12;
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
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) / size + 0.5, uv.getY(i) / size + 0.5);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.92, metalness: 0 }));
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
