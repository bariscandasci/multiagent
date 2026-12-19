"""Okey 101 kural katmanı: taş yüzü, per tanıma, ıstaka değerlendirme, en iyi per bölümü ve dizilim.

Saf veri → veri fonksiyonları (masa durumu, zaman, rastgelelik yok); `rust/okey101-rules-rs` bunların Rust karşılığıdır.
`api/okey101.py` bu adları yeniden dışa aktarır.
"""

from __future__ import annotations

import itertools
import os
from typing import Any

COLORS = ("K", "M", "S", "L")  # kırmızı, mavi, siyah, sarı
RACK_COLS = 15
RACK_ROWS = 2
RACK_SIZE = RACK_COLS * RACK_ROWS  # 30 yuva
OPEN_GOAL = 101
PAIR_GOAL = 5
OKEY_LEFTOVER = 101


def okey_for(indicator: dict[str, Any]) -> dict[str, Any]:
    value = 1 if int(indicator["v"]) == 13 else int(indicator["v"]) + 1
    return {"c": indicator["c"], "v": value}


def is_wild(tile: dict[str, Any], okey: dict[str, Any]) -> bool:
    """Gerçek okey: joker gibi her taşın yerine geçer."""
    return (not tile.get("joker")) and tile.get("c") == okey["c"] and int(tile.get("v") or 0) == int(okey["v"])


def face(tile: dict[str, Any], okey: dict[str, Any]) -> tuple[str, int] | None:
    """Taşın per içindeki yüzü; gerçek okey için None (joker). Sahte okey okeyin yüzünü taşır."""
    if is_wild(tile, okey):
        return None
    if tile.get("joker"):
        return (str(okey["c"]), int(okey["v"]))
    return (str(tile["c"]), int(tile["v"]))


def tile_points(tile: dict[str, Any], okey: dict[str, Any]) -> int:
    """Elde kalan taşın ceza puanı."""
    if tile.get("joker") or is_wild(tile, okey):
        return OKEY_LEFTOVER
    return int(tile.get("v") or 0)


def _tile_key(tile: dict[str, Any]) -> tuple[int, int]:
    color = COLORS.index(tile["c"]) if tile.get("c") in COLORS else 9
    return (color, int(tile.get("v") or 0))


# ---------------------------------------------------------------- per tanıma


def run_fit(group: list[dict[str, Any]], okey: dict[str, Any], wrap: bool = False, ordered: bool = False) -> tuple[int, int, int] | None:
    """Seri ise (puan, başlangıç konumu, bitiş konumu); değilse None.

    Okey 101'de "1" yalnız serinin başında kullanılır (1-2-3); 12-13-1 ve 13-1-2 geçersizdir.
    wrap=True: konum 14, "1" taşının 13'ten sonraki yeridir (12-13-1). Oyun hiçbir modda kullanmaz (12-13-1 geçersiz);
    parametre yalnız geriye dönük testler içindir.
    Jokerler boşlukları doldurur ya da uçlara eklenir; en yüksek puanlı yerleşim seçilir.
    """
    n = len(group)
    if n < 3 or n > 13:
        return None
    if ordered:
        # Yükselen ya da alçalan dizilim (13-12-11) ikisi de geçerlidir.
        forward = _ordered_run_fit(group, okey, wrap)
        backward = _ordered_run_fit(list(reversed(group)), okey, wrap)
        options = [fit for fit in (forward, backward) if fit is not None]
        return max(options, key=lambda fit: fit[0]) if options else None
    fixed: list[tuple[str, int]] = []
    wilds = 0
    for tile in group:
        f = face(tile, okey)
        if f is None:
            wilds += 1
        else:
            fixed.append(f)
    if not fixed or len({c for c, _ in fixed}) != 1:
        return None
    values = [v for _, v in fixed]
    if len(set(values)) != len(values):
        return None
    options = [values]
    if wrap and 1 in values:
        options.append([14 if v == 1 else v for v in values])
    best: tuple[int, int, int] | None = None
    for positions in options:
        lo, hi = min(positions), max(positions)
        gaps = (hi - lo + 1) - len(positions)
        if gaps > wilds:
            continue
        spare = wilds - gaps
        for left in range(spare + 1):
            start, end = lo - left, hi + (spare - left)
            if start < 1 or end > (14 if wrap else 13) or (start == 1 and end == 14) or end - start + 1 != n:
                continue
            score = sum(q if q <= 13 else 1 for q in range(start, end + 1))
            if best is None or score > best[0]:
                best = (score, start, end)
    return best


def _ordered_run_fit(group: list[dict[str, Any]], okey: dict[str, Any], wrap: bool) -> tuple[int, int, int] | None:
    """Konuma duyarlı seri: taşların ıstakadaki SIRASI sayıları belirler.

    Okey bir perin başına, ortasına ya da sonuna konabilir; temsil ettiği sayı 1-13 dışına taşmıyorsa geçerlidir
    ([Okey,2,3] -> 1, [4,Okey,6] -> 5, [11,12,Okey] -> 13; [Okey,1,2] ve [12,13,Okey] geçersiz)."""
    n = len(group)
    faces = [face(tile, okey) for tile in group]
    first = next((i for i, f in enumerate(faces) if f is not None), -1)
    if first < 0:
        return None
    color = faces[first][0]
    if any(f is not None and f[0] != color for f in faces):
        return None
    top = 14 if wrap else 13
    value = faces[first][1]
    best: tuple[int, int, int] | None = None
    for anchor in ([value] + ([14] if wrap and value == 1 else [])):
        start = anchor - first
        end = start + n - 1
        if start < 1 or end > top or (start == 1 and end == 14):
            continue
        ok = True
        for i, f in enumerate(faces):
            if f is None:
                continue
            pos = start + i
            if (pos if pos <= 13 else 1) != f[1] or (pos == 14 and not wrap):
                ok = False
                break
        if not ok:
            continue
        score = sum(q if q <= 13 else 1 for q in range(start, end + 1))
        if best is None or score > best[0]:
            best = (score, start, end)
    return best


def set_fit(group: list[dict[str, Any]], okey: dict[str, Any]) -> int | None:
    """Aynı sayı, farklı renk (3-4 taş) ise puanı."""
    if len(group) not in (3, 4):
        return None
    fixed = [f for f in (face(t, okey) for t in group) if f is not None]
    if not fixed:
        return None
    values = {v for _, v in fixed}
    colors = [c for c, _ in fixed]
    if len(values) != 1 or len(colors) != len(set(colors)):
        return None
    return values.pop() * len(group)


def is_pair(group: list[dict[str, Any]], okey: dict[str, Any]) -> bool:
    if len(group) != 2:
        return False
    a, b = (face(t, okey) for t in group)
    return a is None or b is None or a == b


def classify(group: list[dict[str, Any]], okey: dict[str, Any], wrap: bool = False, ordered: bool = False) -> dict[str, Any] | None:
    """{"kind": "set"|"run"|"pair", "score": int} ya da geçersizse None."""
    if len(group) >= 3:
        # Hem set hem seri olabilen gruplarda (ör. 1 + 2 okey) yüksek puanlı yorum seçilir.
        options: list[dict[str, Any]] = []
        score = set_fit(group, okey)
        if score is not None:
            options.append({"kind": "set", "score": score})
        fit = run_fit(group, okey, wrap, ordered)
        if fit is not None:
            options.append({"kind": "run", "score": fit[0]})
        return max(options, key=lambda item: item["score"]) if options else None
    if is_pair(group, okey):
        return {"kind": "pair", "score": 0}
    return None


def ordered_meld(group: list[dict[str, Any]], okey: dict[str, Any], kind: str, wrap: bool = False) -> list[dict[str, Any]]:
    """Masada gösterim sırası: her öğe {"tile", "c", "v"} (jokerin temsil ettiği yüzle)."""
    rows: list[dict[str, Any]] = []
    if kind == "run":
        fit = run_fit(group, okey, wrap)
        if fit:
            _score, first, last = fit
            fixed: dict[int, tuple[dict[str, Any], str]] = {}
            wilds: list[dict[str, Any]] = []
            for tile in group:
                f = face(tile, okey)
                if f:
                    fixed[f[1]] = (tile, f[0])
                else:
                    wilds.append(tile)
            color = next(iter(fixed.values()))[1]
            for q in range(first, last + 1):
                value = q if q <= 13 else 1
                if value in fixed:
                    rows.append({"tile": fixed[value][0], "c": color, "v": value})
                else:
                    rows.append({"tile": wilds.pop(0), "c": color, "v": value})
            return rows
    if kind == "set":
        fixed_tiles = [(t, face(t, okey)) for t in group if face(t, okey) is not None]
        value = fixed_tiles[0][1][1] if fixed_tiles else 1
        used = {f[0] for _, f in fixed_tiles}
        free = [c for c in COLORS if c not in used]
        for tile, f in sorted(fixed_tiles, key=lambda item: COLORS.index(item[1][0])):
            rows.append({"tile": tile, "c": f[0], "v": f[1]})
        for tile in group:
            if face(tile, okey) is None:
                rows.append({"tile": tile, "c": free.pop(0) if free else "K", "v": value})
        return rows
    for tile in group:
        f = face(tile, okey)
        rows.append({"tile": tile, "c": f[0] if f else str(okey["c"]), "v": f[1] if f else int(okey["v"])})
    return rows


# ---------------------------------------------------------------- ıstaka


def rack_blocks(slots: list[Any]) -> list[tuple[int, int, list[dict[str, Any]]]]:
    """Her satırı (0-14, 15-29) boş yuvalara göre bitişik taş bloklarına böler: (ilk yuva, son yuva, taşlar)."""
    blocks: list[tuple[int, int, list[dict[str, Any]]]] = []
    for row in range(RACK_ROWS):
        base = row * RACK_COLS
        current: list[dict[str, Any]] = []
        first = base
        for col in range(RACK_COLS + 1):
            tile = slots[base + col] if col < RACK_COLS and base + col < len(slots) else None
            if tile:
                if not current:
                    first = base + col
                current.append(tile)
            elif current:
                blocks.append((first, base + col - 1, current))
                current = []
    return blocks


def evaluate_rack(slots: list[Any], okey: dict[str, Any]) -> dict[str, Any]:
    """Dizilime göre yalnız geçerli perler puanlanır; tek taş ya da geçersiz blok puan üretmez."""
    melds: list[dict[str, Any]] = []
    pairs: list[dict[str, Any]] = []
    for first, last, tiles in rack_blocks(slots):
        info = classify(tiles, okey, ordered=True)
        entry = {"start": first, "end": last, "ids": [t["id"] for t in tiles]}
        if info and info["kind"] in {"set", "run"}:
            melds.append({**entry, "kind": info["kind"], "score": info["score"]})
        elif info and info["kind"] == "pair":
            pairs.append(entry)
    score = sum(m["score"] for m in melds)
    mode = "points" if score >= OPEN_GOAL else ("pairs" if len(pairs) >= PAIR_GOAL else None)
    return {"melds": melds, "pairs": pairs, "score": score, "pair_count": len(pairs), "mode": mode,
            "can_open": mode is not None}


# ---------------------------------------------------------------- çözücü (en iyi per bölümü)


def best_melds(hand: list[dict[str, Any]], okey: dict[str, Any], objective: str = "score", wrap: bool = False) -> dict[str, Any]:
    """Elden ayrık perlerin en iyi seçimi. objective: "score" (puan, sonra taş) ya da "cover" (taş, sonra puan).

    Dönüş: {"score", "covered", "groups": [[taş,...]], "rest": [taş,...]}.
    """
    wild_tiles = [t for t in hand if is_wild(t, okey)]
    buckets: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for tile in hand:
        f = face(tile, okey)
        if f is not None:
            buckets.setdefault(f, []).append(tile)
    keys = sorted(buckets, key=lambda k: (COLORS.index(k[0]), k[1]))
    index = {key: i for i, key in enumerate(keys)}
    start_counts = tuple(len(buckets[k]) for k in keys)
    memo: dict[tuple[tuple[int, ...], int], tuple[tuple[int, int], tuple[Any, ...]]] = {}

    def rank(score: int, covered: int) -> tuple[int, int]:
        return (score, covered) if objective == "score" else (covered, score)

    def solve(counts: tuple[int, ...], w: int) -> tuple[tuple[int, int], tuple[Any, ...]]:
        pos = next((i for i, c in enumerate(counts) if c > 0), -1)
        if pos < 0:
            return ((0, 0), ())
        state = (counts, w)
        if state in memo:
            return memo[state]
        color, value = keys[pos]

        def take(spent: dict[int, int]) -> tuple[int, ...]:
            lst = list(counts)
            for i, n in spent.items():
                lst[i] -= n
            return tuple(lst)

        # 1) bu taşı per dışında bırak
        best = solve(take({pos: 1}), w)
        best_rank = rank(*best[0])
        # 2) aynı sayı, farklı renk
        others = [j for j in range(pos + 1, len(keys)) if keys[j][1] == value and counts[j] > 0]
        for pick in range(0, min(3, len(others)) + 1):
            for combo in itertools.combinations(others, pick):
                have = 1 + pick
                for use_w in range(max(0, 3 - have), min(w, 4 - have) + 1):
                    size = have + use_w
                    if size < 3:
                        continue
                    spent = {pos: 1, **{j: 1 for j in combo}}
                    (sub_score, sub_cov), sub_groups = solve(take(spent), w - use_w)
                    score, covered = sub_score + value * size, sub_cov + size
                    if rank(score, covered) > best_rank:
                        best_rank = rank(score, covered)
                        best = ((score, covered), (("set", tuple(spent.items()), use_w),) + sub_groups)
        # 3) aynı renk seri
        anchors = [value] + ([14] if wrap and value == 1 else [])
        top = 14 if wrap else 13
        for anchor in anchors:
            for start in range(max(1, anchor - 12), anchor + 1):
                for end in range(max(start + 2, anchor), min(top, start + 12) + 1):
                    if start == 1 and end == 14:
                        continue
                    spent = {}
                    missing = 0
                    score = 0
                    ok = True
                    for q in range(start, end + 1):
                        val = q if q <= 13 else 1
                        score += val
                        if q == anchor:
                            spent[pos] = spent.get(pos, 0) + 1
                            continue
                        j = index.get((color, val))
                        if j is not None and counts[j] - spent.get(j, 0) > 0:
                            spent[j] = spent.get(j, 0) + 1
                        else:
                            missing += 1
                            if missing > w:
                                ok = False
                                break
                    if not ok:
                        continue
                    size = end - start + 1
                    (sub_score, sub_cov), sub_groups = solve(take(spent), w - missing)
                    total, covered = sub_score + score, sub_cov + size
                    if rank(total, covered) > best_rank:
                        best_rank = rank(total, covered)
                        best = ((total, covered), (("run", tuple(spent.items()), missing),) + sub_groups)
        memo[state] = best
        return best

    (score, covered), plan = solve(start_counts, len(wild_tiles))
    pools = {k: list(v) for k, v in buckets.items()}
    wilds = list(wild_tiles)
    groups: list[list[dict[str, Any]]] = []
    used: set[str] = set()
    for _kind, spent, wild_n in plan:
        group: list[dict[str, Any]] = []
        for i, n in spent:
            for _ in range(n):
                group.append(pools[keys[i]].pop())
        for _ in range(wild_n):
            group.append(wilds.pop())
        groups.append(group)
        used.update(t["id"] for t in group)
    rest = [t for t in hand if t["id"] not in used]
    return {"score": score, "covered": covered, "groups": groups, "rest": rest}


def best_pairs(hand: list[dict[str, Any]], okey: dict[str, Any]) -> dict[str, Any]:
    """Çift açılışı için aynı yüzlü taş çiftleri (jokerler tekleri tamamlar)."""
    buckets: dict[tuple[str, int], list[dict[str, Any]]] = {}
    wilds = [t for t in hand if is_wild(t, okey)]
    for tile in hand:
        f = face(tile, okey)
        if f is not None:
            buckets.setdefault(f, []).append(tile)
    groups: list[list[dict[str, Any]]] = []
    singles: list[dict[str, Any]] = []
    for key in sorted(buckets, key=lambda k: (COLORS.index(k[0]), k[1])):
        tiles = list(buckets[key])
        while len(tiles) >= 2:
            groups.append([tiles.pop(), tiles.pop()])
        singles.extend(tiles)
    while singles and wilds:
        groups.append([singles.pop(0), wilds.pop()])
    while len(wilds) >= 2:
        groups.append([wilds.pop(), wilds.pop()])
    used = {t["id"] for g in groups for t in g}
    return {"count": len(groups), "groups": groups, "rest": [t for t in hand if t["id"] not in used]}


def _positional(group: list[dict[str, Any]], okey: dict[str, Any]) -> list[dict[str, Any]]:
    """Seri gruplarını ıstakada geçerli (konuma duyarlı) sıraya koyar: okey temsil ettiği sayının yerine oturur."""
    info = classify(group, okey)
    if info and info["kind"] == "run":
        rows = ordered_meld(group, okey, "run")
        if rows:
            return [row["tile"] for row in rows]
    return group


def layout_slots(groups: list[list[dict[str, Any]]], rest: list[dict[str, Any]], okey: dict[str, Any]) -> list[str | None]:
    """Grupları aralarında 1 boş yuva bırakıp 30 yuvaya dizer; satır sonunda grup bölünmez, artanlar sona gelir."""
    groups = [_positional(group, okey) for group in groups]

    def order(tile: dict[str, Any]) -> tuple[int, int, int]:
        f = face(tile, okey)
        return (0, 0, 0) if f is None else (1, COLORS.index(f[0]), f[1])

    leftovers = sorted(rest, key=order)

    def attempt(gap: int, split: bool) -> list[str | None] | None:
        slots: list[str | None] = [None] * RACK_SIZE
        row, col = 0, 0

        def put(tiles: list[dict[str, Any]], spacing: int, splittable: bool) -> bool:
            nonlocal row, col
            if not splittable and col + len(tiles) > RACK_COLS:
                row, col = row + 1, 0
            for tile in tiles:
                if col >= RACK_COLS:
                    row, col = row + 1, 0
                if row >= RACK_ROWS:
                    return False
                slots[row * RACK_COLS + col] = tile["id"]
                col += 1
            col += spacing
            return True

        for group in groups:
            if not put(group, gap, split):
                return None
        if leftovers and not put(leftovers, 0, True):
            return None
        return slots

    return attempt(1, False) or attempt(0, False) or attempt(0, True) or [None] * RACK_SIZE


def auto_slots(hand: list[dict[str, Any]], okey: dict[str, Any], mode: str) -> list[str | None]:
    """Seri Diz (geçerli perler) ya da Çift Diz (çiftler) dizilimi."""
    if mode == "pairs":
        plan = best_pairs(hand, okey)
        return layout_slots(plan["groups"], plan["rest"], okey)
    plan = best_melds(hand, okey, "cover")
    return layout_slots(plan["groups"], plan["rest"], okey)


# ---------------------------------------------------------------- Rust karşılığı (rust/okey101-rules-rs)
# Yukarıdaki Python işlevleri referanstır; Rust modülü kuruluysa ve OKEY101_NATIVE=0 değilse açık işlevlerin
# yerini alır. Rust yalnızca veri döndürür; taş nesneleri ``id`` ile çağıranın nesnelerine bağlanır.

PY = {name: globals()[name] for name in (
    "okey_for", "is_wild", "face", "tile_points", "run_fit", "set_fit", "is_pair", "classify", "ordered_meld",
    "rack_blocks", "evaluate_rack", "best_melds", "best_pairs", "layout_slots", "auto_slots",
)}
_best_melds_py = PY["best_melds"]

try:
    if os.environ.get("OKEY101_NATIVE", "1") == "0":
        raise ImportError
    import okey101_rules_rs as _native
except ImportError:
    _native = None


def _bind(hand: list[dict[str, Any]]) -> dict[Any, dict[str, Any]]:
    return {t["id"]: t for t in hand}


def _rebind(tiles: list[dict[str, Any]], by_id: dict[Any, dict[str, Any]]) -> list[dict[str, Any]]:
    return [by_id[t["id"]] for t in tiles]


def _ordered_meld(group, okey, kind, wrap=False):
    rows = _native.ordered_meld(group, okey, kind, wrap)
    by_id = _bind(group)
    for row in rows:
        row["tile"] = by_id[row["tile"]["id"]]
    return rows


def _rack_blocks(slots):
    by_id = _bind([t for t in slots if t])
    return [(first, last, _rebind(tiles, by_id)) for first, last, tiles in _native.rack_blocks(slots)]


def _best_melds(hand, okey, objective="score", wrap=False):
    """Elden ayrık perlerin en iyi seçimi. Dönen taşlar ``hand``'deki nesnelerdir."""
    plan = _native.best_melds(hand, okey, objective, wrap)
    by_id = _bind(hand)
    plan["groups"] = [_rebind(group, by_id) for group in plan["groups"]]
    plan["rest"] = _rebind(plan["rest"], by_id)
    return plan


def _best_pairs(hand, okey):
    plan = _native.best_pairs(hand, okey)
    by_id = _bind(hand)
    plan["groups"] = [_rebind(group, by_id) for group in plan["groups"]]
    plan["rest"] = _rebind(plan["rest"], by_id)
    return plan


# Sınır geçişinin (JSON) maliyeti küçük işlevlerde kazancı yer (`is_wild` çağrısı ~14x yavaşlar); bu yüzden
# yalnızca iş yükü ağır olanlar Rust'a bağlanır. Diğerleri Python'da kalır, Rust karşılıkları testlerle
# eşleşme için tutulur (`native_function`). Ölçüm: bot simülasyonunda yalnız bu beşi Python'a göre ~4x hızlı, hepsini
# bağlamak ~%40 yavaşlatır.
NATIVE_BOUND = ("best_melds", "best_pairs", "auto_slots", "layout_slots", "evaluate_rack")


def native_function(name: str):
    """Rust karşılığı (kuruluysa), nesne kimliği Python ile aynı olacak biçimde sarılmış."""
    if _native is None:
        return None
    wrapped = {"ordered_meld": _ordered_meld, "rack_blocks": _rack_blocks, "best_melds": _best_melds, "best_pairs": _best_pairs}
    return wrapped.get(name) or getattr(_native, name)


if _native is not None:
    for _name in NATIVE_BOUND:
        globals()[_name] = native_function(_name)
