// 3D oda karakteri parçaları: saç, sakal, şapka, gözlük, kulaklık, kıyafet detayları, sırt eşyaları.
// office.js bu modülü kullanır (GLB karakterin üstüne prosedürel parçalar). Ölçüler "referans kafa" uzayındadır:
// metre, orijin göz hizasının 0,4 cm altı, +z yüz, +y yukarı. Kafatası ≈ elipsoid (merkez 0, 0.040, 0.004; yarıçap ~0.106).
import * as THREE from "three";

export const HAIR_STYLES = ["bald", "short", "crop", "fade", "buzz", "spikes", "quiff", "undercut", "mohawk", "afro", "curly", "long", "bob", "ponytail", "bun", "braid"];
export const BEARD_STYLES = ["none", "stubble", "mustache", "goatee", "full", "chinstrap"];

const SKULL = { c: [0, 0.045, -0.004], r: [0.119, 0.12, 0.124] }; // saç kabuğu: kafatasından 1,2–1,8 cm dışarıda
const UP = new THREE.Vector3(0, 1, 0);

const unit = (segments) => new THREE.SphereGeometry(1, segments, Math.max(8, Math.round(segments * 0.72)));
const sphereCache = new Map();
function sphereGeo(segments) {
  if (!sphereCache.has(segments)) sphereCache.set(segments, unit(segments));
  return sphereCache.get(segments);
}

export function createParts({ standard, shade, faceZ }) {
  const flat = (color, extra = {}) => standard(color, Object.assign({ flatShading: true }, extra));

  const blob = (parent, mat, p, r, segments = 14, rot) => {
    const mesh = new THREE.Mesh(sphereGeo(segments), mat);
    mesh.position.set(p[0], p[1], p[2]);
    mesh.scale.set(r[0], r[1], r[2]);
    if (rot) mesh.rotation.set(rot[0], rot[1], rot[2]);
    parent.add(mesh);
    return mesh;
  };

  // Elipsoit kabuk: theta üst kutuptan aşağı, phi yatay (phi = π/2 yüz yönü); phiCut yüz tarafını açık bırakır.
  const shell = (parent, mat, c, r, theta1 = Math.PI * 0.4, theta0 = 0, phiCut = 0, segments = 28) => {
    const phiStart = Math.PI / 2 + phiCut;
    const phiLength = Math.PI * 2 - phiCut * 2;
    const geometry = new THREE.SphereGeometry(1, segments, 18, phiStart, phiLength, theta0, theta1 - theta0);
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.set(c[0], c[1], c[2]);
    mesh.scale.set(r[0], r[1], r[2]);
    parent.add(mesh);
    return mesh;
  };

  const cone = (parent, mat, base, dir, length, radius, segments = 8) => {
    const mesh = new THREE.Mesh(new THREE.ConeGeometry(radius, length, segments), mat);
    const d = new THREE.Vector3(...dir).normalize();
    mesh.position.set(base[0], base[1], base[2]).addScaledVector(d, length / 2);
    mesh.quaternion.setFromUnitVectors(UP, d);
    parent.add(mesh);
    return mesh;
  };

  const tube = (parent, mat, pts, radius, segments = 24, scale) => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 8), mat);
    if (scale) mesh.scale.set(scale[0], scale[1], scale[2]);
    parent.add(mesh);
    return mesh;
  };

  const rod = (parent, mat, p0, p1, thickness) => {
    const a = new THREE.Vector3(...p0);
    const b = new THREE.Vector3(...p1);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, thickness, a.distanceTo(b)), mat);
    mesh.position.copy(a).add(b).multiplyScalar(0.5);
    mesh.lookAt(b);
    parent.add(mesh);
    return mesh;
  };

  // ------------------------------------------------------------------ SAÇ
  // mats: { hair, hairDark } — hairDark traş edilmiş yanlar için (saç rengi ile ten arası).
  function hair(style, mats, opts = {}) {
    const g = new THREE.Group();
    const cov = Boolean(opts.covered); // şapka takılı: tepe ve alın saçı gizlenir (şapkadan taşmasın)
    const { c, r } = SKULL;
    const hm = mats.hair;
    const topCap = (scale = 1, lift = 0, theta = Math.PI * 0.36) => cov ? null : shell(g, hm, [c[0], c[1] + lift, c[2]], [r[0] * scale, r[1] * scale, r[2] * scale], theta);
    const skirt = (mat, scale = 1, theta1 = Math.PI * 0.74, cut = 0.86, theta0 = Math.PI * 0.34) => shell(g, mat, c, [r[0] * scale, r[1] * scale, r[2] * scale], theta1, theta0, cut);
    const fringe = (low = 0.103, depth = 0.1) => {
      if (cov) return;
      // Alın saçı: iki yana taranmış kısa perçem şeritleri.
      blob(g, hm, [-0.048, low, depth - 0.012], [0.062, 0.024, 0.032], 12, [0.5, 0, 0.22]);
      blob(g, hm, [0.05, low + 0.002, depth - 0.016], [0.062, 0.022, 0.03], 12, [0.5, 0, -0.18]);
      blob(g, hm, [0, low + 0.01, depth - 0.02], [0.05, 0.028, 0.03], 12, [0.6, 0, 0]);
    };
    const sideburns = (mat) => cov ? null : [-1, 1].forEach((s) => blob(g, mat, [s * 0.1, 0.024, 0.02], [0.012, 0.04, 0.026], 10));

    switch (style) {
      case "crop":
        topCap();
        skirt(hm, 0.995, Math.PI * 0.7);
        fringe(0.1, 0.1);
        sideburns(hm);
        break;
      case "buzz": {
        const thin = mats.hairDark;
        shell(g, thin, c, [r[0] * 0.945, r[1] * 0.935, r[2] * 0.945], Math.PI * 0.62, 0, 0.9);
        shell(g, thin, c, [r[0] * 0.945, r[1] * 0.935, r[2] * 0.945], Math.PI * 0.34, 0, 0);
        break;
      }
      case "fade":
        // Yanlar ve arka kısa (koyu, ince), üstte kısa yükselen tepe.
        skirt(mats.hairDark, 0.955, Math.PI * 0.8, 0.95, Math.PI * 0.3);
        shell(g, mats.hairDark, c, [r[0] * 0.955, r[1] * 0.955, r[2] * 0.955], Math.PI * 0.32, 0, 0);
        if (!cov) blob(g, hm, [0, 0.128, 0.03], [0.088, 0.044, 0.1], 18, [0.18, 0, 0]);
        fringe(0.108, 0.106);
        break;
      case "spikes":
        topCap();
        skirt(hm, 0.995, Math.PI * 0.68);
        for (let i = 0; i < (cov ? 0 : 9); i += 1) {
          const a = (i / 8) * Math.PI * 2;
          const ring = i === 8 ? 0 : 1;
          const x = ring ? Math.cos(a) * 0.07 : 0;
          const z = ring ? Math.sin(a) * 0.08 - 0.004 : -0.004;
          const y = ring ? 0.135 : 0.166;
          cone(g, hm, [x, y, z], [x * 3, 1, (z + 0.004) * 3], ring ? 0.075 : 0.09, 0.024, 7);
        }
        break;
      case "quiff":
        topCap();
        skirt(mats.hairDark, 0.985, Math.PI * 0.72, 0.9, Math.PI * 0.4);
        if (!cov) {
          blob(g, hm, [0, 0.148, 0.052], [0.082, 0.05, 0.1], 18, [-0.38, 0, 0]);
          blob(g, hm, [0, 0.172, 0.088], [0.068, 0.034, 0.06], 14, [-0.5, 0, 0]);
        }
        sideburns(hm);
        break;
      case "undercut":
        skirt(mats.hairDark, 0.955, Math.PI * 0.78, 0.95, Math.PI * 0.3);
        if (!cov) {
          shell(g, mats.hairDark, c, [r[0] * 0.955, r[1] * 0.955, r[2] * 0.955], Math.PI * 0.3, 0, 0);
          blob(g, hm, [0, 0.14, -0.012], [0.092, 0.052, 0.112], 18, [0.1, 0, 0]);
          blob(g, hm, [0, 0.118, 0.07], [0.078, 0.03, 0.05], 14, [0.6, 0, 0]);
        }
        break;
      case "mohawk": {
        skirt(mats.hairDark, 0.955, Math.PI * 0.78, 0.95, Math.PI * 0.3);
        shell(g, mats.hairDark, c, [r[0] * 0.955, r[1] * 0.955, r[2] * 0.955], Math.PI * 0.32, 0, 0);
        const pts = [[0.1, 0.12], [0.065, 0.15], [0.03, 0.17], [-0.005, 0.175], [-0.04, 0.17], [-0.075, 0.15], [-0.105, 0.12], [-0.12, 0.085]];
        pts.forEach(([z, y], i) => {
          if (cov) return;
          blob(g, hm, [0, y, z], [0.02, 0.05 - i * 0.002, 0.034], 10, [0.0, 0, 0]);
        });
        break;
      }
      case "afro":
        if (cov) { skirt(hm, 1.0, Math.PI * 0.74, 0.86); break; }
        shell(g, hm, [0, 0.07, 0.0], [0.172, 0.164, 0.172], Math.PI * 0.74, 0, 0.55, 30);
        shell(g, hm, [0, 0.07, 0.0], [0.172, 0.164, 0.172], Math.PI * 0.3, 0, 0, 30);
        for (let i = 0; i < 16; i += 1) {
          const a = i * 2.4;
          const t = 0.18 + (i / 16) * 0.55;
          blob(g, hm, [Math.cos(a) * 0.172 * Math.sin(t * 2.4), 0.07 + 0.164 * Math.cos(t * 2.4), Math.sin(a) * 0.172 * Math.sin(t * 2.4)], [0.03, 0.03, 0.03], 8);
        }
        break;
      case "curly": {
        topCap(1.0);
        skirt(hm, 1.0, Math.PI * 0.72, 0.8);
        const n = cov ? 0 : 26;
        for (let i = 0; i < n; i += 1) {
          const y = 1 - (i / (n - 1)) * 1.4; // kutup → kafa tabanı
          const rad = Math.sqrt(Math.max(0, 1 - y * y));
          const a = i * 2.39996;
          const px = Math.cos(a) * rad;
          const pz = Math.sin(a) * rad;
          if (pz > 0.45 && y < 0.55) continue; // yüz açık
          blob(g, hm, [px * r[0] * 1.02, c[1] + y * r[1] * 1.02, c[2] + pz * r[2] * 1.02], [0.034, 0.034, 0.034], 8);
        }
        break;
      }
      case "long": {
        topCap();
        skirt(hm, 1.0, Math.PI * 0.72, 0.86);
        fringe(0.1, 0.1);
        // Arkada omuz altına inen saç perdesi + yüzün iki yanında uzun tutamlar.
        const back = new THREE.Mesh(new THREE.CylinderGeometry(0.126, 0.092, 0.38, 22, 1, true, Math.PI * 0.42, Math.PI * 1.16), hm);
        back.material = hm.clone();
        back.material.side = THREE.DoubleSide;
        back.position.set(0, -0.135, -0.014);
        g.add(back);
        [-1, 1].forEach((s) => {
          tube(g, hm, [[s * 0.108, 0.04, 0.03], [s * 0.112, -0.04, 0.02], [s * 0.1, -0.13, 0.016], [s * 0.092, -0.22, 0.022]], 0.02, 14, [0.8, 1, 1.5]);
        });
        break;
      }
      case "bob": {
        topCap();
        skirt(hm, 1.0, Math.PI * 0.72, 0.86);
        fringe(0.105, 0.102);
        const back = new THREE.Mesh(new THREE.CylinderGeometry(0.128, 0.116, 0.17, 22, 1, true, Math.PI * 0.46, Math.PI * 1.08), hm);
        back.material = hm.clone();
        back.material.side = THREE.DoubleSide;
        back.position.set(0, -0.045, -0.012);
        g.add(back);
        [-1, 1].forEach((s) => blob(g, hm, [s * 0.112, -0.03, 0.02], [0.022, 0.07, 0.048], 12, [0, 0, s * -0.08]));
        break;
      }
      case "ponytail":
        topCap();
        skirt(hm, 1.0, Math.PI * 0.7, 0.9);
        fringe(0.105, 0.1);
        blob(g, mats.band, [0, 0.092, -0.128], [0.028, 0.014, 0.028], 10, [0.6, 0, 0]);
        tube(g, hm, [[0, 0.09, -0.134], [0, 0.05, -0.19], [0, -0.04, -0.205], [0, -0.14, -0.18], [0, -0.21, -0.15]], 0.034, 20, [1, 1, 0.9]);
        break;
      case "bun":
        topCap();
        skirt(hm, 1.0, Math.PI * 0.7, 0.9);
        fringe(0.106, 0.1);
        if (!cov) {
          blob(g, hm, [0, 0.175, -0.07], [0.058, 0.054, 0.058], 16);
          blob(g, mats.band, [0, 0.142, -0.07], [0.056, 0.01, 0.056], 14);
        }
        break;
      case "braid":
        topCap();
        skirt(hm, 1.0, Math.PI * 0.72, 0.86);
        fringe(0.104, 0.1);
        for (let i = 0; i < 9; i += 1) {
          const t = i / 8;
          blob(g, hm, [(i % 2 ? 0.012 : -0.012), 0.07 - t * 0.31, -0.13 - Math.sin(t * Math.PI) * 0.035], [0.03 - t * 0.006, 0.034, 0.03 - t * 0.006], 10);
        }
        blob(g, mats.band, [0, -0.255, -0.135], [0.022, 0.012, 0.022], 8);
        break;
      default:
        break; // bald / short (taban modelin kendi saçı)
    }
    return g;
  }

  // ------------------------------------------------------------------ SAKAL
  function beard(style, mats) {
    const g = new THREE.Group();
    if (!style || style === "none") return g;
    const bm = mats.hair;
    const z = (x, y, fallback) => faceZ(x, y, fallback);
    const strand = (x, y, rx, ry, rz, back = 0) => blob(g, bm, [x, y, z(x, y, 0.1) - back], [rx, ry, rz], 10);
    if (style === "stubble") {
      const m = flat(mats.hair.color, { roughness: 1, transparent: true, opacity: 0.55 });
      for (let i = 0; i < 9; i += 1) {
        const t = i / 8;
        const x = Math.sin(t * Math.PI - Math.PI / 2) * 0.072;
        const y = -0.05 - Math.cos(t * Math.PI - Math.PI / 2) * 0.03 - 0.02;
        blob(g, m, [x, y, z(x, y, 0.08) - 0.004], [0.017, 0.022, 0.009], 8);
      }
      blob(g, m, [0, -0.1, z(0, -0.1, 0.07) - 0.004], [0.034, 0.016, 0.01], 8);
    }
    if (style === "mustache" || style === "full" || style === "goatee") {
      [-1, 1].forEach((s) => blob(g, bm, [s * 0.021, -0.036, z(s * 0.021, -0.036, 0.118) + 0.004], [0.026, 0.0115, 0.013], 10, [0, 0, s * -0.22]));
    }
    if (style === "goatee" || style === "chinstrap") {
      blob(g, bm, [0, -0.082, z(0, -0.082, 0.095) - 0.002], [0.026, 0.03, 0.02], 10);
      blob(g, bm, [0, -0.1, z(0, -0.1, 0.085) - 0.004], [0.022, 0.02, 0.018], 10);
    }
    if (style === "chinstrap" || style === "full") {
      // Çene hattını izleyen sakal: kulak önünden çeneye tek şerit.
      [-1, 1].forEach((s) => {
        const path = [[0.094, -0.012], [0.09, -0.04], [0.079, -0.066], [0.062, -0.086], [0.04, -0.098], [0.012, -0.102]].map(([x, y]) => [s * x, y, z(s * x, y, 0.07) - 0.004]);
        tube(g, bm, path, 0.017, 18, [1, 1.05, 0.9]);
      });
    }
    if (style === "full") {
      blob(g, bm, [0, -0.062, z(0, -0.062, 0.108) + 0.002], [0.05, 0.022, 0.016], 12);
      blob(g, bm, [0, -0.09, z(0, -0.09, 0.098) - 0.002], [0.04, 0.034, 0.024], 12);
      [-1, 1].forEach((s) => blob(g, bm, [s * 0.048, -0.075, z(s * 0.048, -0.075, 0.1) - 0.002], [0.026, 0.024, 0.02], 10));
    }
    return g;
  }

  // ------------------------------------------------------------------ ŞAPKA / BAŞLIK
  // opts: { color: THREE.Color | hex | null (otomatik), phones: bool }
  const HAT_DEFAULTS = {
    cap: 0xda373c, beanie: 0x3b82f6, bucket: 0x7c8a5a, tophat: 0x16161a, fedora: 0x6b4a2f, cowboy: 0x8a5a2b, wizard: 0x5b3cc4,
    headband: 0xe5393e, crown: 0xf2c94c, halo: 0xf2c94c, horns: 0x8b1e2d,
  };
  const dim = (c, k) => new THREE.Color(c).multiplyScalar(k);
  function hat(model, opts = {}) {
    const g = new THREE.Group();
    const base = opts.color ? new THREE.Color(opts.color) : new THREE.Color(HAT_DEFAULTS[model] || 0x888888);
    const cloth = flat(base, { roughness: 0.78 });
    const dark = flat(dim(base, 0.72), { roughness: 0.8 });
    const light = flat(new THREE.Color(base).lerp(new THREE.Color(0xffffff), 0.35), { roughness: 0.8 });
    const gold = standard(opts.color ? base : 0xf2c94c, { roughness: 0.28, metalness: 0.8, emissive: opts.color ? base : 0xf2c94c, emissiveIntensity: 0.16, side: THREE.DoubleSide });
    const wide = opts.phones ? 1.04 : 1;
    if (model === "cap") {
      shell(g, cloth, [0, 0.058, -0.004], [0.13 * wide, 0.122, 0.146], Math.PI * 0.5);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.116, 0.008, 28, 1, false, -Math.PI / 2, Math.PI), dark);
      brim.position.set(0, 0.052, 0.108);
      brim.rotation.x = 0.12;
      brim.scale.set(1, 1, 1.12);
      g.add(brim);
      blob(g, light, [0, 0.18, -0.004], [0.012, 0.009, 0.012], 8);
      for (let i = 0; i < 4; i += 1) {
        const a = (i / 4) * Math.PI;
        const seam = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.0016, 4, 24, Math.PI), dark);
        seam.rotation.set(0, a, 0);
        seam.scale.set(1, 0.94, 1.1);
        seam.position.set(0, 0.058, -0.004);
        g.add(seam);
      }
    } else if (model === "beanie") {
      shell(g, cloth, [0, 0.04, -0.004], [0.127 * wide, 0.152, 0.158], Math.PI * 0.5);
      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.131 * wide, 0.134 * wide, 0.05, 28, 1, true), dark);
      cuff.material = dark.clone();
      cuff.material.side = THREE.DoubleSide;
      cuff.position.set(0, 0.052, -0.004);
      cuff.scale.set(1, 1, 1.18);
      g.add(cuff);
      blob(g, light, [0, 0.2, -0.004], [0.03, 0.03, 0.03], 12);
    } else if (model === "bucket") {
      const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.112, 0.126, 0.1, 24, 1, true), cloth);
      crown.material = cloth.clone();
      crown.material.side = THREE.DoubleSide;
      crown.position.set(0, 0.1, -0.006);
      crown.scale.set(wide, 1, 1.12);
      g.add(crown);
      shell(g, cloth, [0, 0.148, -0.006], [0.112 * wide, 0.04, 0.126], Math.PI * 0.5);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.158, 0.012, 28, 1, false), dark);
      brim.position.set(0, 0.052, 0.0);
      brim.scale.set(1, 1, 1.05);
      g.add(brim);
    } else if (model === "tophat") {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.108, 0.114, 0.19, 28), cloth);
      tube.position.set(0, 0.178, -0.006);
      tube.scale.set(wide, 1, 1.1);
      g.add(tube);
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.01, 30), cloth);
      brim.position.set(0, 0.084, -0.004);
      brim.scale.set(1, 1, 1.06);
      g.add(brim);
      const ribbon = new THREE.Mesh(new THREE.CylinderGeometry(0.1095, 0.1155, 0.034, 28), flat(0xc0392b, { roughness: 0.6 }));
      ribbon.position.set(0, 0.104, -0.006);
      ribbon.scale.set(wide, 1, 1.1);
      g.add(ribbon);
    } else if (model === "fedora") {
      shell(g, cloth, [0, 0.062, -0.006], [0.124 * wide, 0.118, 0.14], Math.PI * 0.5);
      blob(g, dark, [0, 0.176, -0.004], [0.04, 0.012, 0.09], 10); // tepe çukuru
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.176, 0.176, 0.008, 32), dark);
      brim.position.set(0, 0.058, -0.004);
      brim.scale.set(1, 1, 1.08);
      brim.rotation.x = -0.04;
      g.add(brim);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.1255 * wide, 0.1275 * wide, 0.03, 28, 1, true), flat(0x1a1a1e, { roughness: 0.6 }));
      band.material.side = THREE.DoubleSide;
      band.position.set(0, 0.082, -0.006);
      band.scale.set(1, 1, 1.12);
      g.add(band);
    } else if (model === "cowboy") {
      shell(g, cloth, [0, 0.066, -0.006], [0.122 * wide, 0.118, 0.138], Math.PI * 0.5);
      blob(g, dark, [0, 0.178, -0.004], [0.03, 0.012, 0.08], 10);
      const geometry = new THREE.CylinderGeometry(0.205, 0.205, 0.008, 36, 1, false);
      const pos = geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        const x = pos.getX(i);
        const z = pos.getZ(i);
        pos.setY(i, pos.getY(i) + 0.075 * Math.pow(Math.abs(x) / 0.205, 2.2) - 0.012 * Math.pow(Math.abs(z) / 0.205, 2));
      }
      geometry.computeVertexNormals();
      const brim = new THREE.Mesh(geometry, dark);
      brim.position.set(0, 0.064, -0.004);
      brim.scale.set(1, 1, 0.96);
      g.add(brim);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.1235 * wide, 0.126 * wide, 0.024, 28, 1, true), flat(0x3a2414, { roughness: 0.7 }));
      band.material.side = THREE.DoubleSide;
      band.position.set(0, 0.082, -0.006);
      band.scale.set(1, 1, 1.12);
      g.add(band);
    } else if (model === "wizard") {
      const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.008, 32), dark);
      brim.position.set(0, 0.056, -0.004);
      brim.scale.set(1, 1, 1.05);
      g.add(brim);
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.122 * wide, 0.34, 28, 4, true), cloth);
      body.material = cloth.clone();
      body.material.side = THREE.DoubleSide;
      body.position.set(0, 0.2, -0.02);
      body.rotation.x = -0.14;
      body.scale.set(1, 1, 1.1);
      g.add(body);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.1235 * wide, 0.126 * wide, 0.03, 28, 1, true), gold);
      band.position.set(0, 0.07, -0.006);
      band.scale.set(1, 1, 1.12);
      g.add(band);
      [[0.11, 0.1, 0.014], [0.07, 0.22, 0.01]].forEach(([y, x, r]) => blob(g, gold, [x, y + 0.07, 0.084 - y * 0.2], [r, r, r], 6));
    } else if (model === "headband") {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.108, 0.011, 8, 32), cloth);
      ring.rotation.x = Math.PI / 2;
      ring.scale.set(1.03 * wide, 1.2, 1);
      ring.position.set(0, 0.062, -0.006);
      g.add(ring);
      blob(g, cloth, [0.03, 0.058, -0.138], [0.026, 0.018, 0.018], 8, [0, 0, 0.5]);
      blob(g, cloth, [-0.03, 0.058, -0.138], [0.026, 0.018, 0.018], 8, [0, 0, -0.5]);
      tube(g, cloth, [[0.02, 0.055, -0.14], [0.05, 0.02, -0.15], [0.07, -0.02, -0.14]], 0.008, 8);
      tube(g, cloth, [[-0.02, 0.055, -0.14], [-0.05, 0.015, -0.152], [-0.08, -0.03, -0.14]], 0.008, 8);
    } else if (model === "crown") {
      const rx = opts.phones ? 0.125 : 0.115;
      const rz = opts.phones ? 0.148 : 0.138;
      const bandMesh = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.045, 28, 1, true), gold);
      bandMesh.position.set(0, 0.128, 0);
      bandMesh.scale.set(rx, 1, rz);
      g.add(bandMesh);
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2 + 0.26;
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.015, 0.055, 8), gold);
        spike.position.set(Math.sin(a) * rx, 0.178, Math.cos(a) * rz);
        g.add(spike);
        blob(g, flat(0xe0245e, { roughness: 0.25, metalness: 0.2 }), [Math.sin(a) * rx * 1.0, 0.134, Math.cos(a) * rz * 1.004], [0.0075, 0.0075, 0.0075], 8);
      }
    } else if (model === "halo") {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.008, 10, 40), standard(0xf2c94c, { roughness: 0.2, metalness: 0.7, emissive: 0xf2c94c, emissiveIntensity: 0.55 }));
      ring.rotation.x = Math.PI / 2 - 0.08;
      ring.position.set(0, 0.24, -0.01);
      g.add(ring);
    } else if (model === "horns") {
      const horn = standard(0x8b1e2d, { roughness: 0.5, metalness: 0.15 });
      [-1, 1].forEach((side) => {
        const pts = [[0.07, 0.1, 0.03], [0.1, 0.15, 0.02], [0.12, 0.2, -0.01], [0.11, 0.245, -0.045]].map(([x, y, z]) => [side * x, y, z]);
        const mesh = tube(g, horn, pts, 0.02, 14);
        mesh.geometry.dispose();
        const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2])));
        const taper = new THREE.TubeGeometry(curve, 14, 0.02, 8);
        const pos = taper.attributes.position;
        for (let i = 0; i < pos.count; i += 1) {
          const t = Math.floor(i / 9) / 14;
          const c = curve.getPoint(Math.min(1, t));
          const k = 1 - 0.85 * t;
          pos.setXYZ(i, c.x + (pos.getX(i) - c.x) * k, c.y + (pos.getY(i) - c.y) * k, c.z + (pos.getZ(i) - c.z) * k);
        }
        mesh.geometry = taper;
      });
    }
    return g;
  }

  // ------------------------------------------------------------------ GÖZLÜK
  function glasses(model, zFace, color) {
    const g = new THREE.Group();
    const frame = standard(color || 0x141418, { roughness: 0.3, metalness: 0.45 });
    const z = zFace + 0.012;
    const lensX = 0.036;
    const temples = (zOut, y = 0.01) => [-1, 1].forEach((side) => rod(g, frame, [side * (lensX + 0.03), y, zOut], [side * 0.104, y - 0.002, -0.012], 0.0045));
    const clear = standard(0xbfe3ff, { roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.16 });
    const tint = (hex, op = 0.78) => standard(hex, { roughness: 0.08, metalness: 0.5, transparent: true, opacity: op });
    if (model === "round") {
      [-1, 1].forEach((side) => {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0036, 8, 24), frame);
        ring.position.set(side * lensX, 0.005, z);
        g.add(ring);
        const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0265, 20), clear);
        lens.position.set(side * lensX, 0.005, z);
        g.add(lens);
      });
      rod(g, frame, [-0.01, 0.011, z], [0.01, 0.011, z], 0.004);
      temples(z - 0.002);
    } else if (model === "shades") {
      const lens = tint(0x0b0b10, 1);
      [-1, 1].forEach((side) => {
        const piece = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.034, 0.006), lens);
        piece.position.set(side * lensX, 0.005, z + 0.001);
        g.add(piece);
      });
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.152, 0.007, 0.007), frame);
      bar.position.set(0, 0.024, z + 0.001);
      g.add(bar);
      temples(z);
    } else if (model === "square") {
      [-1, 1].forEach((side) => {
        const x = side * lensX;
        const w = 0.058;
        const h = 0.04;
        [[0, h / 2, w, 0.005], [0, -h / 2, w, 0.005]].forEach(([dx, dy, ww, hh]) => {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(ww, hh, 0.005), frame);
          bar.position.set(x + dx, 0.005 + dy, z);
          g.add(bar);
        });
        [-1, 1].forEach((sd) => {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.005, h, 0.005), frame);
          bar.position.set(x + sd * (w / 2), 0.005, z);
          g.add(bar);
        });
        const lens = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.004, h - 0.004), clear);
        lens.position.set(x, 0.005, z);
        g.add(lens);
      });
      rod(g, frame, [-0.008, 0.016, z], [0.008, 0.016, z], 0.005);
      temples(z - 0.002);
    } else if (model === "aviator") {
      const lens = tint(0x3a5a3a, 0.72);
      [-1, 1].forEach((side) => {
        const x = side * lensX;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0028, 8, 28), frame);
        ring.scale.set(1.05, 1.0, 1);
        ring.position.set(x, 0.0, z);
        g.add(ring);
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.0305, 24), lens);
        disc.scale.set(1.05, 1.0, 1);
        disc.position.set(x, 0.0, z);
        g.add(disc);
      });
      rod(g, frame, [-0.012, 0.016, z], [0.012, 0.016, z], 0.0035);
      rod(g, frame, [-0.012, 0.006, z], [0.012, 0.006, z], 0.0028);
      temples(z, 0.014);
    } else if (model === "monocle") {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0032, 8, 28), standard(0xd4af37, { roughness: 0.25, metalness: 0.9 }));
      ring.position.set(lensX, 0.005, z);
      g.add(ring);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.0295, 24), clear);
      lens.position.set(lensX, 0.005, z);
      g.add(lens);
      tube(g, standard(0xd4af37, { roughness: 0.3, metalness: 0.9 }), [[lensX + 0.026, -0.015, z], [lensX + 0.045, -0.05, z - 0.006], [lensX + 0.05, -0.09, z - 0.02]], 0.0016, 12);
    } else if (model === "goggles") {
      const rim = standard(color || 0xf59e0b, { roughness: 0.4, metalness: 0.3 });
      const lens = tint(0x1b6ca8, 0.7);
      [-1, 1].forEach((side) => {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.0085, 8, 24), rim);
        ring.position.set(side * lensX, 0.012, z + 0.002);
        g.add(ring);
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.03, 20), lens);
        disc.position.set(side * lensX, 0.012, z + 0.002);
        g.add(disc);
      });
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.014, 0.012), rim);
      bridge.position.set(0, 0.012, z + 0.002);
      g.add(bridge);
      const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.116, 0.116, 0.036, 28, 1, true, Math.PI * 0.55, Math.PI * 1.4), standard(0x1c1d22, { roughness: 0.6, side: THREE.DoubleSide }));
      strap.scale.set(1, 1, 1.18);
      strap.position.set(0, 0.012, -0.006);
      g.add(strap);
    } else if (model === "visor") {
      const lens = standard(color || 0x38bdf8, { roughness: 0.1, metalness: 0.3, emissive: color || 0x38bdf8, emissiveIntensity: 0.4, transparent: true, opacity: 0.82, side: THREE.DoubleSide });
      const visor = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.036, 32, 1, true, -1.45, 2.9), lens);
      visor.position.set(0, 0.008, 0);
      visor.scale.set(0.108, 1, zFace + 0.012);
      g.add(visor);
    }
    return g;
  }

  // ------------------------------------------------------------------ KULAKLIK
  const HAIR_PROFILE = [[-0.055, 0.091], [-0.028, 0.106], [0, 0.104], [0.028, 0.106], [0.055, 0.1105], [0.083, 0.1105], [0.111, 0.1], [0.138, 0.085], [0.166, 0.058], [0.18, 0.02]];
  function hairHalfWidth(y, extra) {
    let w = 0;
    if (y <= HAIR_PROFILE[0][0]) w = HAIR_PROFILE[0][1];
    else {
      for (let i = 1; i < HAIR_PROFILE.length; i += 1) {
        const [y1, x1] = HAIR_PROFILE[i];
        if (y <= y1) { const [y0, x0] = HAIR_PROFILE[i - 1]; w = x0 + ((x1 - x0) * (y - y0)) / (y1 - y0); break; }
      }
    }
    return w + extra;
  }
  // opts: { hat, hair (stil), color }
  function headphones(kind, opts = {}) {
    const g = new THREE.Group();
    const neon = kind === "neon";
    const base = opts.color ? new THREE.Color(opts.color) : null;
    const bandMat = neon ? standard(base || 0x7c5cff, { roughness: 0.35, metalness: 0.35, emissive: base || 0x7c5cff, emissiveIntensity: 0.4 }) : standard(base || 0x1b1d22, { roughness: 0.5, metalness: 0.25 });
    const cupMat = neon ? standard(base ? dim(base, 0.7) : 0x4c3bb0, { roughness: 0.4, metalness: 0.3, emissive: base || 0x7c5cff, emissiveIntensity: 0.18 }) : standard(0x1b1d22, { roughness: 0.55, metalness: 0.2 });
    const padMat = neon ? standard(base ? dim(base, 1.2) : 0xa78bfa, { roughness: 0.3, metalness: 0.4, emissive: base || 0xa78bfa, emissiveIntensity: 0.4 }) : standard(0xd9dee7, { roughness: 0.6 });
    const hatTop = { cap: 0.185, beanie: 0.195, tophat: 0.07, fedora: 0.07, cowboy: 0.07, bucket: 0.07, wizard: 0.07, headband: 0.166 }[opts.hat] ?? 0.166;
    const capped = opts.hat === "cap" || opts.hat === "beanie";
    const volume = { afro: 0.05, curly: 0.025, spikes: 0.01, quiff: 0.03, undercut: 0.02, bun: 0.01 }[opts.hair] ?? 0.014;
    const clearance = 0.012 + volume;
    const top = Math.max(0.166, hatTop) + clearance;
    const half = [];
    const steps = 12;
    for (let i = 0; i < steps; i += 1) {
      const y = -0.018 + ((top - 0.012 + 0.018) * i) / steps;
      half.push([y, Math.max(hairHalfWidth(y, clearance), capped && y > 0.05 ? 0.13 + 0.006 : 0)]);
    }
    const pts = [];
    half.forEach(([y, x]) => pts.push(new THREE.Vector3(-x, y, -0.004)));
    pts.push(new THREE.Vector3(0, top, -0.004));
    half.slice().reverse().forEach(([y, x]) => pts.push(new THREE.Vector3(x, y, -0.004)));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.0075, 8), bandMat));
    const cupX = half[0][1] + 0.002;
    [-1, 1].forEach((side) => {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.026, 24), cupMat);
      cup.rotation.z = Math.PI / 2;
      cup.position.set(side * (cupX + 0.004), -0.018, -0.004);
      g.add(cup);
      const pad = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.009, 8, 24), padMat);
      pad.rotation.y = Math.PI / 2;
      pad.position.set(side * (cupX - 0.01), -0.018, -0.004);
      g.add(pad);
    });
    if (kind === "gaming") {
      // Mikrofon kolu: sol ahizeden yanağa uzanır.
      const micMat = standard(0x1b1d22, { roughness: 0.5 });
      tube(g, micMat, [[-(cupX + 0.012), -0.03, -0.004], [-(cupX + 0.004), -0.055, 0.04], [-0.06, -0.062, 0.1]], 0.004, 14);
      blob(g, standard(0xff4d4d, { roughness: 0.4, emissive: 0xff4d4d, emissiveIntensity: 0.4 }), [-0.056, -0.062, 0.104], [0.011, 0.011, 0.014], 10);
      [-1, 1].forEach((side) => blob(g, standard(0x22d3ee, { roughness: 0.3, emissive: 0x22d3ee, emissiveIntensity: 0.9 }), [side * (cupX + 0.018), -0.018, -0.004], [0.004, 0.022, 0.022], 10));
    } else if (kind === "cat") {
      const earMat = bandMat;
      [-1, 1].forEach((side) => {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.06, 4), earMat);
        ear.position.set(side * 0.062, top + 0.01, -0.004);
        ear.rotation.z = side * -0.32;
        ear.rotation.y = Math.PI / 4;
        g.add(ear);
        const inner = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.04, 4), padMat);
        inner.position.set(side * 0.062, top + 0.004, -0.0);
        inner.rotation.z = side * -0.32;
        inner.rotation.y = Math.PI / 4;
        g.add(inner);
      });
    }
    return g;
  }

  // ------------------------------------------------------------------ KIYAFET
  // Gövde kabuğu: Chest kemiğine göre dy (metre) seviyeleri boyunca ışınla ölçülen ön/arka yüzeye oturan elips halkalar.
  const TORSO_HALF = [[0.12, 0.17], [0.07, 0.162], [0.0, 0.146], [-0.09, 0.131], [-0.19, 0.13], [-0.29, 0.138], [-0.38, 0.15]];
  function torsoHalf(dy) {
    if (dy >= TORSO_HALF[0][0]) return TORSO_HALF[0][1];
    for (let i = 1; i < TORSO_HALF.length; i += 1) {
      const [y1, x1] = TORSO_HALF[i];
      if (dy >= y1) { const [y0, x0] = TORSO_HALF[i - 1]; return x1 + ((x0 - x1) * (dy - y1)) / (y0 - y1); }
    }
    return TORSO_HALF[TORSO_HALF.length - 1][1];
  }
  function loft(rows, mat, segments = 22, power = 2.3) {
    const positions = [];
    const indices = [];
    rows.forEach((row) => {
      const cz = (row.zf + row.zb) / 2;
      const rz = Math.max(0.05, (row.zf - row.zb) / 2);
      for (let i = 0; i < segments; i += 1) {
        const t = (i / segments) * Math.PI * 2;
        const cs = Math.cos(t);
        const sn = Math.sin(t);
        positions.push(Math.sign(sn) * Math.pow(Math.abs(sn), 2 / power) * row.hw, row.dy, cz + Math.sign(cs) * Math.pow(Math.abs(cs), 2 / power) * rz);
      }
    });
    for (let r = 0; r < rows.length - 1; r += 1) {
      for (let i = 0; i < segments; i += 1) {
        const i2 = (i + 1) % segments;
        const a = r * segments + i;
        const b = r * segments + i2;
        const c = (r + 1) * segments + i;
        const d = (r + 1) * segments + i2;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const m = mat.clone();
    m.side = THREE.DoubleSide;
    return new THREE.Mesh(geometry, m);
  }

  // Kemiğe bağlı kol kılıfı (omuz→dirsek→bilek). dims metre; kemik yerel uzayına ölçek telafisiyle yerleşir.
  function limbTube(bone, child, r0, r1, mat, figure, capMat, capRatio = 0) {
    const ws = new THREE.Vector3();
    bone.getWorldScale(ws);
    const fs = new THREE.Vector3();
    figure.getWorldScale(fs);
    const k = fs.x / ws.x; // metre → kemik yerel birimi
    const holder = new THREE.Group();
    holder.scale.setScalar(k);
    const v = child.position.clone().divideScalar(k); // kemik yerel uzayında, metre
    const length = v.length();
    const geometry = new THREE.CylinderGeometry(r1, r0, length, 14, 1, true);
    const m = mat.clone();
    m.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(geometry, m);
    const dir = v.clone().normalize();
    mesh.position.copy(v).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir);
    holder.add(mesh);
    if (capRatio > 0 && capMat) {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r1 * 1.07, r1 * 1.07, length * capRatio, 14, 1, true), capMat.clone());
      cap.material.side = THREE.DoubleSide;
      cap.position.copy(v).multiplyScalar(1 - capRatio / 2);
      cap.quaternion.copy(mesh.quaternion);
      holder.add(cap);
    }
    bone.add(holder);
    return { holder, v, k, length };
  }

  const OUTFITS = ["tee", "polo", "sweater", "hoodie", "jacket", "bomber", "suit", "vest"];
  // ctx: { a, figure, fz(x,dy), bz(x,dy), top, trim, bodyHolder, bones }
  function outfit(kind, ctx) {
    const { a, figure, fz, bz, bodyHolder } = ctx;
    const body = flat(ctx.top, { roughness: 0.82 });
    const trimMat = flat(ctx.trim, { roughness: 0.78 });
    const inner = flat(0xf1efe8, { roughness: 0.7 });
    const dark = flat(0x20232a, { roughness: 0.55, metalness: 0.15 });
    const metal = standard(0xcfd3da, { roughness: 0.3, metalness: 0.85 });
    const longSleeves = ["sweater", "hoodie", "jacket", "bomber", "suit"].includes(kind);
    const shellKinds = { sweater: -0.36, hoodie: -0.37, jacket: -0.37, bomber: -0.3, suit: -0.4, vest: -0.4 };
    const g = new THREE.Group();
    const T = 0.016; // kabuk kalınlığı

    if (shellKinds[kind] !== undefined) {
      const bottom = shellKinds[kind];
      const rows = [];
      const steps = 10;
      for (let i = 0; i <= steps; i += 1) {
        const dy = 0.1 + ((bottom - 0.1) * i) / steps;
        const fat = kind === "vest" ? 0.006 : kind === "hoodie" || kind === "bomber" ? 0.012 : 0;
        rows.push({ dy, hw: torsoHalf(dy) + T + fat, zf: fz(0, dy) + T + fat, zb: bz(0, dy) - T - fat });
      }
      const shellMesh = loft(rows, kind === "suit" ? flat(ctx.top, { roughness: 0.7 }) : body);
      g.add(shellMesh);
      // Etek / bel şeridi (ribana): sweater, bomber ve hoodie
      if (kind === "sweater" || kind === "bomber" || kind === "hoodie") {
        const last = rows[rows.length - 1];
        const hem = loft([{ ...last, dy: bottom + 0.045, hw: last.hw + 0.006, zf: last.zf + 0.006, zb: last.zb - 0.006 }, { ...last, hw: last.hw + 0.006, zf: last.zf + 0.006, zb: last.zb - 0.006 }], trimMat);
        g.add(hem);
      }
    }
    // Açık ceket / yelek önü: ön ortada iç gömlek V + düğme / fermuar
    const chestZ = fz(0, 0.03);
    const addFront = (dyTop, dyBot, w0, w1, mat, depth = 0.01, lift = 0.012) => {
      const n = 12;
      for (let i = 0; i < n; i += 1) {
        const t0 = i / n;
        const dy = dyTop + (dyBot - dyTop) * (t0 + 0.5 / n);
        const w = w0 + (w1 - w0) * (t0 + 0.5 / n);
        const strip = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.006, w), Math.abs(dyTop - dyBot) / n * 1.05, depth), mat);
        strip.position.set(0, dy, fz(0, dy) + T + lift);
        g.add(strip);
      }
    };
    const placeZ = (dy, extra = 0) => fz(0, dy) + T + extra;
    if (kind === "tee") {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.062, 0.008, 6, 20), trimMat);
      ring.rotation.x = Math.PI / 2 - 0.45;
      ring.scale.set(1, 1.15, 1);
      ring.position.set(0, 0.105, fz(0, 0.105) - 0.05);
      g.add(ring);
    } else if (kind === "polo") {
      [-1, 1].forEach((s) => {
        const flap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.012, 0.05), trimMat);
        flap.position.set(s * 0.036, 0.1, placeZ(0.1, -0.012));
        flap.rotation.set(0.7, 0, s * 0.45);
        g.add(flap);
      });
      addFront(0.09, -0.04, 0.018, 0.018, inner, 0.008, 0.004);
      [0.06, 0.02, -0.02].forEach((dy) => blob(g, dark, [0, dy, placeZ(dy, 0.01)], [0.006, 0.006, 0.004], 6));
    } else if (kind === "sweater") {
      const neck = new THREE.Mesh(new THREE.TorusGeometry(0.064, 0.013, 8, 22), trimMat);
      neck.rotation.x = Math.PI / 2 - 0.35;
      neck.scale.set(1, 1.1, 1);
      neck.position.set(0, 0.11, fz(0, 0.11) - 0.056);
      g.add(neck);
    } else if (kind === "hoodie") {
      // Kapüşon enseye yığılmış + kordonlar + kanguru cebi
      const hood = shell(g, body, [0, 0.12, bz(0, 0.12) + 0.01], [0.082, 0.07, 0.07], Math.PI * 0.7, 0, 0, 16);
      hood.rotation.x = 0.3;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.016, 8, 20), body);
      ring.rotation.x = Math.PI / 2 - 0.4;
      ring.position.set(0, 0.108, fz(0, 0.108) - 0.048);
      ring.scale.set(1, 1.1, 1);
      g.add(ring);
      [-1, 1].forEach((sd) => {
        tube(g, trimMat, [[sd * 0.03, 0.09, placeZ(0.09, 0.01)], [sd * 0.034, 0.02, placeZ(0.02, 0.012)], [sd * 0.032, -0.06, placeZ(-0.06, 0.012)]], 0.004, 10);
        blob(g, trimMat, [sd * 0.032, -0.064, placeZ(-0.064, 0.014)], [0.007, 0.012, 0.007], 6);
      });
      const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.014), trimMat);
      pocket.position.set(0, -0.255, placeZ(-0.255, 0.004));
      g.add(pocket);
    } else if (kind === "jacket") {
      [-1, 1].forEach((s) => {
        const collar = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.016, 0.06), trimMat);
        collar.position.set(s * 0.042, 0.11, fz(0, 0.11) - 0.03);
        collar.rotation.set(0.55, 0, s * 0.4);
        g.add(collar);
      });
      const zip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.46, 0.01), metal);
      zip.position.set(0, -0.12, placeZ(-0.12, 0.008));
      g.add(zip);
      [-1, 1].forEach((s) => {
        const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.014, 0.012), dark);
        pocket.position.set(s * 0.085, -0.26, placeZ(-0.26, 0.004));
        pocket.rotation.z = s * -0.22;
        g.add(pocket);
      });
    } else if (kind === "bomber") {
      const collarRing = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.013, 8, 22), trimMat);
      collarRing.rotation.x = Math.PI / 2 - 0.35;
      collarRing.scale.set(1, 1.1, 1);
      collarRing.position.set(0, 0.11, fz(0, 0.11) - 0.056);
      g.add(collarRing);
      const zip = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.4, 0.01), metal);
      zip.position.set(0, -0.1, placeZ(-0.1, 0.014));
      g.add(zip);
      const patch = new THREE.Mesh(new THREE.CircleGeometry(0.022, 14), flat(0xf59e0b, { roughness: 0.6 }));
      patch.position.set(0.075, -0.02, placeZ(-0.02, 0.014));
      g.add(patch);
    } else if (kind === "suit") {
      // Gömlek V yaka, kravat, ceket yakaları ve cep mendili
      const vWidth = (dy) => (0.15 * (dy + 0.16)) / 0.27;
      addFront(0.1, -0.16, 0.0, 0.15, inner, 0.008, 0.012);
      const edge = Math.atan2(0.075, 0.26);
      [-1, 1].forEach((s) => {
        const n = 12;
        for (let i = 0; i < n; i += 1) {
          const dy = 0.1 + (-0.16 - 0.1) * ((i + 0.5) / n);
          const w = vWidth(dy);
          const strip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.3 / n * 1.6, 0.011), flat(ctx.top, { roughness: 0.6 }));
          strip.position.set(s * (w / 2 + 0.018), dy, fz(0, dy) + T + 0.02);
          strip.rotation.z = s * edge;
          g.add(strip);
        }
      });
      const tieMat = flat(ctx.trim, { roughness: 0.5 });
      const knot = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.026, 0.016), tieMat);
      knot.position.set(0, 0.07, placeZ(0.07, 0.03));
      g.add(knot);
      const tie = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.026, 0.25, 4), tieMat);
      tie.rotation.y = Math.PI / 4;
      tie.scale.set(1, 1, 0.5);
      tie.position.set(0, -0.07, placeZ(-0.07, 0.028));
      g.add(tie);
      [-0.2, -0.3].forEach((dy) => blob(g, dark, [0, dy, placeZ(dy, 0.03)], [0.008, 0.008, 0.005], 6));
      const hankie = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.016, 0.01), inner);
      hankie.position.set(-0.075, -0.02, placeZ(-0.02, 0.012));
      hankie.rotation.z = 0.12;
      g.add(hankie);
    } else if (kind === "vest") {
      addFront(0.1, -0.2, 0.0, 0.12, inner, 0.008, 0.012);
      [0.0, -0.08, -0.16, -0.24].forEach((dy) => blob(g, dark, [0.0, dy, placeZ(dy, 0.03)], [0.008, 0.008, 0.005], 6));
    }
    bodyHolder.add(g);

    // Uzun kollar: omuz → dirsek → bilek kılıfları + manşet
    const bones = a.bones;
    if (longSleeves || kind === "polo") {
      ["L", "R"].forEach((side) => {
        const upper = bones["UpperArm" + side];
        const lower = bones["LowerArm" + side];
        const wrist = bones["Wrist" + side];
        if (!upper || !lower || !wrist) return;
        if (kind === "polo") {
          limbTube(upper, lower, 0.07, 0.062, body, figure, trimMat, 0.14);
        } else {
          limbTube(upper, lower, 0.07, 0.056, body, figure);
          limbTube(lower, wrist, 0.056, 0.044, body, figure, trimMat, kind === "suit" ? 0.0 : 0.12);
          if (kind === "suit") limbTube(lower, wrist, 0.047, 0.043, inner, figure, inner, 0.1);
        }
      });
    }
    return g;
  }

  return { hair, beard, hat, glasses, headphones, outfit, flat, blob, shell, cone, tube, rod };
}

export const OUTFIT_STYLES = ["tee", "polo", "sweater", "hoodie", "jacket", "bomber", "suit", "vest"];

export function hairMaterials({ standard, shade }, hairHex, skinHex) {
  const hair = standard(hairHex, { roughness: 0.62, flatShading: true });
  const dark = new THREE.Color(hairHex).lerp(new THREE.Color(skinHex), 0.26);
  const hairDark = standard(dark, { roughness: 0.8, flatShading: true });
  const band = standard(shade(hairHex, -0.28), { roughness: 0.6 });
  return { hair, hairDark, band };
}
