/* Okey 101 kuralları (api/okey101.py'nin birebir istemci karşılığı): per tanıma, puan, ıstaka değerlendirmesi.
 * Saf fonksiyonlar; DOM'a dokunmaz. Tarayıcıda window.Okey101Rules, Node'da module.exports olarak görünür.
 * Sunucu her zaman yeniden doğrular; bu kod yalnız canlı rozet/sayaç ve sürükleme ipuçları içindir. */
(function (root, factory) {
  const rules = factory();
  if (typeof module === "object" && module.exports) module.exports = rules;
  else root.Okey101Rules = rules;
})(typeof self !== "undefined" ? self : this, function () {
  const COLORS = ["K", "M", "S", "L"];
  const RACK_COLS = 15;
  const RACK_ROWS = 2;
  const RACK_SIZE = RACK_COLS * RACK_ROWS;
  const OPEN_GOAL = 101;
  const PAIR_GOAL = 5;

  // Gerçek okey (gösterge+1 sayı taşı): joker. Sahte okey (joker:true): yalnız okey yüzü — joker değil.
  function isWild(tile, okey) {
    if (!tile || !okey || tile.joker) return false;
    return tile.c === okey.c && Number(tile.v) === Number(okey.v);
  }

  function face(tile, okey) {
    if (!tile) return null;
    if (isWild(tile, okey)) return null;
    if (tile.joker) return okey ? { c: okey.c, v: Number(okey.v) } : null;
    return { c: tile.c, v: Number(tile.v) };
  }

  // Seri ise {score, start, end}. Okey 101'de "1" yalnız serinin başında kullanılır (1-2-3): 12-13-1 ve 13-1-2 geçersizdir.
  // wrap=true (klasik okey kuralı): konum 14 = 12-13-1'deki "1".
  // Konuma duyarlı seri: taşların ıstakadaki sırası sayıları belirler ([Okey,2,3] -> 1; [Okey,1,2] ve [12,13,Okey] geçersiz).
  function orderedRunFit(group, okey, wrap) {
    const n = group.length;
    const faces = group.map((tile) => face(tile, okey));
    const first = faces.findIndex((f) => f);
    if (first < 0) return null;
    const color = faces[first].c;
    if (faces.some((f) => f && f.c !== color)) return null;
    const top = wrap ? 14 : 13;
    const value = faces[first].v;
    let best = null;
    const anchors = [value];
    if (wrap && value === 1) anchors.push(14);
    anchors.forEach((anchor) => {
      const start = anchor - first;
      const end = start + n - 1;
      if (start < 1 || end > top || (start === 1 && end === 14)) return;
      for (let i = 0; i < n; i += 1) {
        const f = faces[i];
        if (!f) continue;
        const pos = start + i;
        if ((pos <= 13 ? pos : 1) !== f.v || (pos === 14 && !wrap)) return;
      }
      let score = 0;
      for (let q = start; q <= end; q += 1) score += q <= 13 ? q : 1;
      if (!best || score > best.score) best = { score, start, end };
    });
    return best;
  }

  function runFit(group, okey, wrap, ordered) {
    const n = group.length;
    if (n < 3 || n > 13) return null;
    if (ordered) {
      // Yükselen ya da alçalan dizilim (13-12-11) ikisi de geçerlidir.
      const fwd = orderedRunFit(group, okey, wrap);
      const back = orderedRunFit(group.slice().reverse(), okey, wrap);
      if (fwd && back) return back.score > fwd.score ? back : fwd;
      return fwd || back;
    }
    const fixed = [];
    let wilds = 0;
    group.forEach((tile) => {
      const f = face(tile, okey);
      if (f) fixed.push(f); else wilds += 1;
    });
    if (!fixed.length || new Set(fixed.map((f) => f.c)).size !== 1) return null;
    const values = fixed.map((f) => f.v);
    if (new Set(values).size !== values.length) return null;
    const options = [values];
    if (wrap && values.includes(1)) options.push(values.map((v) => (v === 1 ? 14 : v)));
    let best = null;
    options.forEach((positions) => {
      const lo = Math.min.apply(null, positions);
      const hi = Math.max.apply(null, positions);
      const gaps = hi - lo + 1 - positions.length;
      if (gaps > wilds) return;
      const spare = wilds - gaps;
      for (let left = 0; left <= spare; left += 1) {
        const start = lo - left;
        const end = hi + (spare - left);
        if (start < 1 || end > (wrap ? 14 : 13) || (start === 1 && end === 14) || end - start + 1 !== n) continue;
        let score = 0;
        for (let q = start; q <= end; q += 1) score += q <= 13 ? q : 1;
        if (!best || score > best.score) best = { score, start, end };
      }
    });
    return best;
  }

  function setFit(group, okey) {
    if (group.length !== 3 && group.length !== 4) return null;
    const fixed = group.map((t) => face(t, okey)).filter(Boolean);
    if (!fixed.length) return null;
    const values = new Set(fixed.map((f) => f.v));
    const colors = fixed.map((f) => f.c);
    if (values.size !== 1 || colors.length !== new Set(colors).size) return null;
    return fixed[0].v * group.length;
  }

  function isPair(group, okey) {
    if (group.length !== 2) return false;
    const a = face(group[0], okey);
    const b = face(group[1], okey);
    return !a || !b || (a.c === b.c && a.v === b.v);
  }

  // {kind: "set"|"run"|"pair", score} ya da geçersizse null.
  function classify(group, okey, wrap, ordered) {
    if (group.length >= 3) {
      // Hem set hem seri olabilen gruplarda (ör. 1 + 2 okey) yüksek puanlı yorum seçilir.
      const set = setFit(group, okey);
      const run = runFit(group, okey, wrap, ordered);
      if (set !== null && run && run.score > set) return { kind: "run", score: run.score };
      if (set !== null) return { kind: "set", score: set };
      return run ? { kind: "run", score: run.score } : null;
    }
    return isPair(group, okey) ? { kind: "pair", score: 0 } : null;
  }

  // Her satır (0-14, 15-29) boş yuvalara göre bitişik bloklara ayrılır: {start, end, tiles}.
  function rackBlocks(slots) {
    const blocks = [];
    for (let row = 0; row < RACK_ROWS; row += 1) {
      const base = row * RACK_COLS;
      let current = [];
      let first = base;
      for (let col = 0; col <= RACK_COLS; col += 1) {
        const tile = col < RACK_COLS ? slots[base + col] : null;
        if (tile) {
          if (!current.length) first = base + col;
          current.push(tile);
        } else if (current.length) {
          blocks.push({ start: first, end: base + col - 1, tiles: current });
          current = [];
        }
      }
    }
    return blocks;
  }

  // Yalnız geçerli perler puanlanır; tek taş ya da geçersiz blok puan üretmez.
  function evaluateRack(slots, okey) {
    const melds = [];
    const pairs = [];
    rackBlocks(slots).forEach((block) => {
      const info = classify(block.tiles, okey, false, true);
      if (!info) return;
      const entry = { start: block.start, end: block.end, ids: block.tiles.map((t) => t.id) };
      if (info.kind === "pair") pairs.push(entry);
      else melds.push(Object.assign(entry, { kind: info.kind, score: info.score }));
    });
    const score = melds.reduce((sum, m) => sum + m.score, 0);
    const mode = score >= OPEN_GOAL ? "points" : (pairs.length >= PAIR_GOAL ? "pairs" : null);
    return { melds, pairs, score, pairCount: pairs.length, mode, canOpen: mode !== null };
  }

  // Taşı `from` yuvasından `to` yuvasına taşır. Hedef boşsa doğrudan yerleşir; doluysa en yakın boş yuva (aynı
  // satırda; eşitlikte kaynağın bıraktığı delik) yönünde komşular kayarak araya yer açılır; satır doluysa yer değiştirir.
  function moveTile(slots, from, to) {
    const next = slots.slice();
    const tile = next[from];
    if (!tile || from === to || to < 0 || to >= RACK_SIZE) return next;
    next[from] = null;
    if (!next[to]) {
      next[to] = tile;
      return next;
    }
    const base = Math.floor(to / RACK_COLS) * RACK_COLS;
    let best = -1;
    let bestDist = Infinity;
    for (let i = base; i < base + RACK_COLS; i += 1) {
      if (next[i]) continue;
      const dist = Math.abs(i - to);
      if (dist < bestDist || (dist === bestDist && i === from)) {
        best = i;
        bestDist = dist;
      }
    }
    if (best < 0) {
      next[from] = next[to];
      next[to] = tile;
      return next;
    }
    if (best > to) for (let i = best; i > to; i -= 1) next[i] = next[i - 1];
    else for (let i = best; i < to; i += 1) next[i] = next[i + 1];
    next[to] = tile;
    return next;
  }

  return { COLORS, RACK_COLS, RACK_ROWS, RACK_SIZE, OPEN_GOAL, PAIR_GOAL, isWild, face, runFit, setFit, isPair, classify, rackBlocks, evaluateRack, moveTile };
});
