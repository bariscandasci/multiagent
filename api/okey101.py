"""Okey 101 motoru: per/puan kuralları, açılış, işlek, el sonu puanı ve bot kararları.

Masa sözlüğü (api/table_games.py) üzerinde çalışır; ağ ya da zamanlayıcı bilmez. Zaman aşımı ve bot
adımlarını arka plan sürücüsü (api/table_driver.py) `next_due` / `run_due` ile ilerletir.

Kurallar
- 106 taş: 2×4 renk×13 sayı + 2 sahte okey. Gösterge taşının bir üstü "okey"dir (13 → 1).
- Gerçek okey (okey yüzlü taş) JOKER'dir. Sahte okey, okeyin yüzünü taşıyan sıradan bir taştır.
- Dağıtım: herkese 21 taş, başlayana 22. Sıra saat yönünün tersinedir; taş sağdaki oyuncunun önüne atılır,
  soldan atılan taş alınabilir.
- Per: aynı renkten ≥3 ardışık seri (1-2-3 ve 11-12-13 geçerli; 12-13-1 / 13-1-2 HİÇBİR modda geçersiz) ya da farklı
  renkten 3-4 aynı sayı (aynı renkten iki taş aynı grupta olamaz).
- Açılış: perlerin toplamı ≥101 ya da ≥5 çift. Açtıktan sonra ıstakadaki başka perler de açılabilir, işlek
  taşlar (çift dışındaki) masadaki perlere eklenebilir.
- El bitişi: eli boşaltan kazanır. Puan: kazanan -101 (çiftle açıp bitirme ya da okey atarak bitirme -202),
  açamayan +202, açanlar elde kalan taş toplamı (okey ve sahte okey 101).
- Atış kuralları (el bitirme dışı): gerçek okey atmak +101. Elini açmamış oyuncu masadaki bir pere işlenebilecek
  (işlek) taş atamaz (elinde başka taş varken hata verir); elini açmış oyuncu işlek taşı cezasız bırakabilir.
- Yandan taş: 101'de ancak o taşla el açılabiliyorsa (açmış oyuncu için taş işlenebiliyorsa) alınır ve o tur taş
  açılana / işlenene kadar atış yapılamaz (süre dolarsa serbest).
"""

from __future__ import annotations

import itertools
import os
import random
import time
from typing import Any

COLORS = ("K", "M", "S", "L")  # kırmızı, mavi, siyah, sarı
RACK_COLS = 15
RACK_ROWS = 2
RACK_SIZE = RACK_COLS * RACK_ROWS  # 30 yuva
HAND_SIZE = 21
HAND_CLASSIC = 14  # Düz Okey: 14 taş (başlayan 15)
CLASSIC_START_SCORE = 20
OPEN_GOAL = 101
PAIR_GOAL = 5
WIN_NORMAL = -101
WIN_SPECIAL = -202
LOSS_NOT_OPENED = 202
OKEY_LEFTOVER = 101
DISCARD_PENALTY = 101  # okey veya işlek atma (el bitirme hariç)
BOT_NAMES = ("Kyron", "Daria", "Pofu", "Umay")


def is_classic(table: dict[str, Any]) -> bool:
    """Düz Okey (kind "duzokey"): 101 masasıyla aynı arayüz, 14 taş, el açma yok, perler bitişte açılır."""
    return table.get("kind") == "duzokey"


class RuleError(ValueError):
    """İstemciye gösterilecek kural hatası."""


# ---------------------------------------------------------------- taş yardımcıları


def new_deck(rng: random.Random | None = None) -> list[dict[str, Any]]:
    deck: list[dict[str, Any]] = []
    for copy in range(2):
        for color in COLORS:
            for value in range(1, 14):
                deck.append({"id": f"{color}{value}-{copy}", "c": color, "v": value, "joker": False})
    deck.append({"id": "J0", "c": "J", "v": 0, "joker": True})
    deck.append({"id": "J1", "c": "J", "v": 0, "joker": True})
    (rng or random).shuffle(deck)
    return deck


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


def _best_melds_py(hand: list[dict[str, Any]], okey: dict[str, Any], objective: str = "score", wrap: bool = False) -> dict[str, Any]:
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


try:  # Rust çözücü (rust/okey101-rs); yoksa ya da OKEY101_NATIVE=0 ise Python çözücü çalışır.
    if os.environ.get("OKEY101_NATIVE", "1") == "0":
        raise ImportError
    from okey101_rs import best_melds as _best_melds_native
except ImportError:
    _best_melds_native = None


def best_melds(hand: list[dict[str, Any]], okey: dict[str, Any], objective: str = "score", wrap: bool = False) -> dict[str, Any]:
    """Elden ayrık perlerin en iyi seçimi (Rust varsa Rust, yoksa Python). Dönen taşlar ``hand``'deki nesnelerdir."""
    if _best_melds_native is None:
        return _best_melds_py(hand, okey, objective, wrap)
    plan = _best_melds_native(hand, okey, objective, wrap)
    by_id = {t["id"]: t for t in hand}
    plan["groups"] = [[by_id[t["id"]] for t in group] for group in plan["groups"]]
    plan["rest"] = [by_id[t["id"]] for t in plan["rest"]]
    return plan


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


# ---------------------------------------------------------------- masa durumu


def _seats(table: dict[str, Any]) -> list[int]:
    return [i for i, seat in enumerate(table["players"]) if seat]


def _player(table: dict[str, Any], seat: int) -> dict[str, Any]:
    return table["players"][seat]


def current_seat(table: dict[str, Any]) -> int:
    seats = _seats(table)
    if not seats:
        return -1
    return table["turn"] if table["turn"] in seats else seats[0]


def current_id(table: dict[str, Any]) -> str:
    seat = current_seat(table)
    return _player(table, seat)["id"] if seat >= 0 else ""


def seat_of(table: dict[str, Any], pid: str) -> int:
    for i, seat in enumerate(table["players"]):
        if seat and seat["id"] == pid:
            return i
    return -1


def _next_seat(table: dict[str, Any], seat: int) -> int:
    """Sıra saat yönünün tersine: bir önceki indeks."""
    seats = _seats(table)
    pos = seats.index(seat) if seat in seats else 0
    return seats[(pos - 1) % len(seats)]


def left_seat(table: dict[str, Any], seat: int) -> int:
    """Solundaki (taşını alabileceğin) oyuncu: bir önce oynayan."""
    seats = _seats(table)
    pos = seats.index(seat) if seat in seats else 0
    return seats[(pos + 1) % len(seats)]


class Okey101:
    def __init__(self, bot_delay: float = 0.8) -> None:
        self.bot_delay = float(bot_delay)

    # ------------------------------------------------------------ dağıtım

    def deal(self, table: dict[str, Any], starter: int | None = None, keep_scores: bool = False) -> None:
        seats = _seats(table)
        deck = new_deck()
        indicator = deck.pop()
        while indicator.get("joker"):
            deck.insert(0, indicator)
            indicator = deck.pop()
        okey = okey_for(indicator)
        begin = starter if starter in seats else seats[0]
        hands: dict[str, list[dict[str, Any]]] = {}
        racks: dict[str, list[str | None]] = {}
        for seat in seats:
            pid = _player(table, seat)["id"]
            count = (HAND_CLASSIC if is_classic(table) else HAND_SIZE) + (1 if seat == begin else 0)
            hands[pid] = [deck.pop() for _ in range(count)]
            racks[pid] = [t["id"] for t in hands[pid]] + [None] * (RACK_SIZE - count)
        table["hands"] = hands
        table["secret"] = {
            "stock": deck,
            "okey": okey,
            "indicator": indicator,
            "racks": racks,
            "opened": {_player(table, s)["id"]: [] for s in seats},
            "open_mode": {_player(table, s)["id"]: "" for s in seats},
            "starter": begin,
        }
        table["public"] = {
            "indicator": indicator,
            "okey": okey,
            "discards": {str(i): [] for i in range(table["seats"])},
            "turn_phase": "discard",  # başlayan 22 taşla atarak başlar
            "opens": [],
            "result": None,
            "round": int(table.get("round") or 0) + 1,
        }
        table["round"] = table["public"]["round"]
        table["turn"] = begin
        table["phase"] = "play"
        table["deal_seq"] = int(table.get("deal_seq") or 0) + 1
        if not keep_scores or not table.get("scores"):
            table["scores"] = {_player(table, s)["id"]: (CLASSIC_START_SCORE if is_classic(table) else 0) for s in seats}
        table["log"] = ["El başladı."]
        table["bot_at"] = None
        self._sync(table)
        self._arm_deadline(table)

    def _sync(self, table: dict[str, Any]) -> None:
        pub = table["public"]
        secret = table["secret"]
        pub["stock_left"] = len(secret.get("stock") or [])
        pub["hand_counts"] = {_player(table, s)["id"]: len(table["hands"].get(_player(table, s)["id"], [])) for s in _seats(table)}
        pub["order"] = _seats(table)
        pub["turn_deadline"] = float(table.get("turn_deadline") or 0)
        pub["turn_seconds"] = int(table.get("turn_seconds") or 30)
        pub["deal_seq"] = int(table.get("deal_seq") or 0)
        pub["opened"] = {pid: mode for pid, mode in secret["open_mode"].items() if mode}
        opens = []
        for s in _seats(table):
            seat = _player(table, s)
            melds = secret["opened"].get(seat["id"]) or []
            if melds:
                opens.append({"player": seat["id"], "seat": s, "name": seat["name"], "mode": secret["open_mode"].get(seat["id"]),
                              "melds": [self._meld_view(m, secret["okey"]) for m in melds]})
        pub["opens"] = opens
        pub["server_now"] = time.time()

    @staticmethod
    def _meld_view(meld: dict[str, Any], okey: dict[str, Any], wrap: bool = False) -> dict[str, Any]:
        rows = ordered_meld(meld["tiles"], okey, meld["kind"], wrap)
        return {"kind": meld["kind"], "score": meld["score"],
                "tiles": [{**r["tile"], "fc": r["c"], "fv": r["v"]} for r in rows]}

    def _arm_deadline(self, table: dict[str, Any]) -> None:
        table["bot_at"] = None
        current = _player(table, current_seat(table))
        if current.get("bot") or table["phase"] != "play":
            table["turn_deadline"] = 0.0  # bot turları süreye bağlı değildir
        else:
            table["turn_deadline"] = time.time() + int(table.get("turn_seconds") or 30)
        table["public"]["turn_deadline"] = float(table["turn_deadline"])

    # ------------------------------------------------------------ ıstaka

    def _rack(self, table: dict[str, Any], pid: str) -> list[str | None]:
        """Sunucudaki yuva hafızası, eldeki taşlarla tutarlı hâle getirilir."""
        hand_ids = [t["id"] for t in table["hands"].get(pid, [])]
        rack = list(table["secret"]["racks"].get(pid) or [])
        rack = (rack + [None] * RACK_SIZE)[:RACK_SIZE]
        seen: set[str] = set()
        for i, tid in enumerate(rack):
            if tid is None:
                continue
            if tid not in hand_ids or tid in seen:
                rack[i] = None
            else:
                seen.add(tid)
        for tid in hand_ids:
            if tid not in seen:
                slot = next((i for i, v in enumerate(rack) if v is None), None)
                if slot is None:
                    rack.append(tid)
                else:
                    rack[slot] = tid
        table["secret"]["racks"][pid] = rack[:RACK_SIZE]
        return table["secret"]["racks"][pid]

    def arrange(self, table: dict[str, Any], pid: str, slots: Any) -> list[str | None]:
        """İstemcinin dizilimini kabul eder: yalnız eldeki, tekrarsız taşlar; eksikler ilk boşa."""
        if isinstance(slots, list):
            ids = {t["id"] for t in table["hands"].get(pid, [])}
            clean: list[str | None] = []
            seen: set[str] = set()
            for item in slots[:RACK_SIZE]:
                if isinstance(item, str) and item in ids and item not in seen:
                    seen.add(item)
                    clean.append(item)
                else:
                    clean.append(None)
            table["secret"]["racks"][pid] = (clean + [None] * RACK_SIZE)[:RACK_SIZE]
        return self._rack(table, pid)

    def rack_tiles(self, table: dict[str, Any], pid: str) -> list[dict[str, Any] | None]:
        by_id = {t["id"]: t for t in table["hands"].get(pid, [])}
        return [by_id.get(tid) if tid else None for tid in self._rack(table, pid)]

    def auto_arrange(self, table: dict[str, Any], pid: str, mode: str) -> list[str | None]:
        hand = table["hands"].get(pid, [])
        slots = auto_slots(hand, table["secret"]["okey"], "pairs" if mode == "pairs" else "series")
        table["secret"]["racks"][pid] = slots
        return self._rack(table, pid)

    # ------------------------------------------------------------ hamleler

    def _require_turn(self, table: dict[str, Any], pid: str, phase: str | None = None) -> None:
        if table["phase"] != "play":
            raise RuleError("El devam etmiyor.")
        if current_id(table) != pid:
            raise RuleError("Sıra sizde değil.")
        if phase and table["public"]["turn_phase"] != phase:
            raise RuleError("Önce taş çekin." if phase == "discard" else "Şimdi taş atma sırası.")

    def draw_stock(self, table: dict[str, Any], pid: str) -> None:
        self._require_turn(table, pid, "draw")
        stock = table["secret"]["stock"]
        if not stock:
            raise RuleError("Deste bitti.")
        self._take(table, pid, stock.pop(), "desteden çekti")

    def draw_discard(self, table: dict[str, Any], pid: str) -> None:
        self._require_turn(table, pid, "draw")
        seat = seat_of(table, pid)
        pile = table["public"]["discards"].get(str(left_seat(table, seat))) or []
        if not pile:
            raise RuleError("Solda alınacak taş yok.")
        top = pile[-1]
        secret = table["secret"]
        if not is_classic(table) and not secret["open_mode"].get(pid):
            hand = table["hands"][pid] + [top]
            if not self._can_open(hand, secret["okey"]):
                raise RuleError("Yandan taşı ancak el açabilecekken alabilirsiniz.")
        if not is_classic(table) and secret["open_mode"].get(pid) == "points" and not self._can_use_side(table, pid, top):
            raise RuleError("Bu taşı açamaz ya da işleyemezsiniz; yandan almayın.")
        pile.pop()
        self._take(table, pid, top, "soldan aldı")
        # Yandan alınan taş bu tur mutlaka açılır / işlenir (botlar zaten yalnız işine yarayınca alır).
        if not is_classic(table) and not _player(table, seat).get("bot"):
            secret["side_take"] = {"player": pid, "tile": top["id"]}

    def _can_use_side(self, table: dict[str, Any], pid: str, tile: dict[str, Any]) -> bool:
        """Elini açmış oyuncu yandan taşı alırsa: bir pere işlenebilmeli ya da yeni bir perin parçası olabilmeli."""
        if self.attach_targets(table, tile):
            return True
        hand = table["hands"][pid]
        okey = table["secret"]["okey"]
        plan = best_melds(hand + [tile], okey, "cover")
        return any(any(t["id"] == tile["id"] for t in group) for group in plan["groups"])

    def _can_open(self, hand: list[dict[str, Any]], okey: dict[str, Any]) -> bool:
        return best_melds(hand, okey, "score")["score"] >= OPEN_GOAL or best_pairs(hand, okey)["count"] >= PAIR_GOAL

    def _take(self, table: dict[str, Any], pid: str, tile: dict[str, Any], note: str) -> None:
        table["hands"][pid].append(tile)
        rack = self._rack(table, pid)
        if tile["id"] not in rack:
            slot = next((i for i, v in enumerate(rack) if v is None), None)
            if slot is not None:
                rack[slot] = tile["id"]
        table["public"]["turn_phase"] = "discard"
        table["public"]["last_draw"] = {"player": pid, "tile": tile["id"]}
        table["bot_at"] = None
        self._sync(table)

    def discard(self, table: dict[str, Any], pid: str, tile_id: str, force: bool = False) -> None:
        self._require_turn(table, pid, "discard")
        hand = table["hands"][pid]
        tile = next((t for t in hand if t["id"] == tile_id), None)
        if tile is None:
            raise RuleError("Taş elde yok.")
        secret = table["secret"]
        taken = secret.get("side_take")
        if taken and taken.get("player") == pid and not force and not is_classic(table):
            if any(t["id"] == taken["tile"] for t in hand):
                raise RuleError("Yandan aldığınız taşı açmalı ya da işlemelisiniz.")
        secret.pop("side_take", None)
        if (not force and not is_classic(table) and not secret["open_mode"].get(pid) and not is_wild(tile, table["secret"]["okey"])
                and self.attach_targets(table, tile)):
            free = [t for t in hand if t["id"] != tile["id"] and not is_wild(t, table["secret"]["okey"]) and not self.attach_targets(table, t)]
            if free:
                raise RuleError("El açmadan işlek taş atamazsınız.")
        hand.remove(tile)
        rack = self._rack(table, pid)
        for i, tid in enumerate(rack):
            if tid == tile_id:
                rack[i] = None
        seat = seat_of(table, pid)
        table["public"]["discards"][str(seat)].append(tile)
        okey = table["secret"]["okey"]
        table["public"]["last_penalty"] = None
        if is_classic(table):
            if self.classic_can_finish(hand, okey):
                self._finish_classic(table, pid, tile)
            else:
                self._advance(table)
            return
        # Eli bitirme: okey/işlek cezası yazılmaz (okeyle bitiş zaten -202).
        if not hand and table["secret"]["open_mode"].get(pid):
            special = bool(is_wild(tile, okey)) or table["secret"]["open_mode"].get(pid) == "pairs"
            self._finish(table, pid, special, "okey atarak" if is_wild(tile, okey) else "")
            return
        # Cezalı atış: gerçek okey → +101; eli kapalı oyuncunun zorunlu işlek atışı → +101. Açanlar işlek bırakabilir.
        reason = ""
        if is_wild(tile, okey):
            reason = "okey"
        elif not table["secret"]["open_mode"].get(pid) and self.attach_targets(table, tile):
            reason = "islek"  # yalnız atacak başka taşı kalmayan, eli kapalı oyuncu (açanlar işlek bırakabilir)
        if reason:
            table["scores"][pid] = int(table["scores"].get(pid, 0)) + DISCARD_PENALTY
            name = _player(table, seat)["name"]
            label = "Okey attı" if reason == "okey" else "İşlek attı"
            table["log"].append(f"{name} {label} (+{DISCARD_PENALTY}).")
            table["public"]["last_penalty"] = {
                "player": pid,
                "amount": DISCARD_PENALTY,
                "reason": reason,
                "at": time.time(),
            }
        self._advance(table)

    # ------------------------------------------------------------ Düz Okey (klasik) kuralları

    @staticmethod
    def classic_can_finish(hand: list[dict[str, Any]], okey: dict[str, Any]) -> bool:
        """14 taşın tamamı perlere (12-13-1 serisi dahil, her gerçek okey bağımsız joker) ya da 7 çifte bölünüyor mu?"""
        if len(hand) != HAND_CLASSIC:
            return False
        if best_melds(hand, okey, "cover", wrap=False)["covered"] == len(hand):
            return True
        return best_pairs(hand, okey)["count"] == HAND_CLASSIC // 2

    def finish(self, table: dict[str, Any], pid: str, tile_id: str = "") -> None:
        """Bitir: 15 taştan biri atılınca kalan 14 taş geçerliyse el biter (taş verilmezse uygun taş aranır)."""
        if not is_classic(table):
            raise RuleError("Bu masada Bitir yok.")
        self._require_turn(table, pid, "discard")
        okey = table["secret"]["okey"]
        hand = table["hands"][pid]
        candidates = [t for t in hand if t["id"] == tile_id] if tile_id else list(hand)
        if tile_id and not candidates:
            raise RuleError("Taş elde yok.")
        for tile in candidates:
            rest = [t for t in hand if t["id"] != tile["id"]]
            if self.classic_can_finish(rest, okey):
                self.discard(table, pid, tile["id"])
                return
        raise RuleError("Bitiremezsiniz: atınca kalan 14 taş geçerli per ya da 7 çift olmalı.")

    def _finish_classic(self, table: dict[str, Any], winner: str, last_tile: dict[str, Any]) -> None:
        """20 puan sistemi: normal bitiş 2, okey atarak ya da çiftle 4, ikisi birden 8 puan rakiplerden düşer."""
        secret = table["secret"]
        okey = secret["okey"]
        hand = table["hands"][winner]
        pairs = best_melds(hand, okey, "cover", wrap=False)["covered"] != len(hand)
        okey_discard = is_wild(last_tile, okey)
        penalty = 8 if (pairs and okey_discard) else (4 if (pairs or okey_discard) else 2)
        if pairs:
            groups = best_pairs(hand, okey)["groups"]
        else:
            groups = best_melds(hand, okey, "cover", wrap=False)["groups"]
        secret["opened"][winner] = [
            {"tiles": [dict(t) for t in group], "kind": ("pair" if pairs else (classify(group, okey, wrap=False) or {"kind": "run"})["kind"]),
             "score": 0}
            for group in groups
        ]
        secret["open_mode"][winner] = "pairs" if pairs else "points"
        rows = []
        for s_ in _seats(table):
            seat = _player(table, s_)
            pid = seat["id"]
            delta = 0 if pid == winner else -penalty
            table["scores"][pid] = table["scores"].get(pid, CLASSIC_START_SCORE) + delta
            note = "Bitirdi" + (" (okey atarak)" if okey_discard else "") + (" (çiftle)" if pairs else "") if pid == winner else f"-{penalty} puan"
            rows.append({"id": pid, "name": seat["name"], "bot": bool(seat.get("bot")), "delta": delta,
                         "total": table["scores"][pid], "note": note, "winner": pid == winner})
        winner_name = next((r["name"] for r in rows if r["winner"]), "")
        note_text = winner_name + (" çifte bitti!" if pairs else (" okey atarak bitti!" if okey_discard else " bitirdi!"))
        table["log"].append(note_text)
        table["log"].append(f"Rakiplerden {penalty} puan düşüldü.")
        table["phase"] = "ended"
        table["turn_deadline"] = 0.0
        table["bot_at"] = None
        table["public"]["result"] = {
            "rows": rows,
            "winner": winner,
            "special": bool(pairs or okey_discard),
            "draw": False,
            "penalty": penalty,
            "mode": "classic",
        }
        self._sync(table)

    def _advance(self, table: dict[str, Any]) -> None:
        table["secret"].pop("side_take", None)
        table["turn"] = _next_seat(table, current_seat(table))
        table["public"]["turn_phase"] = "draw"
        self._arm_deadline(table)
        if not table["secret"]["stock"]:
            self._finish(table, "", False, "")
            return
        self._sync(table)

    def open_hand(self, table: dict[str, Any], pid: str, slots: Any = None) -> str:
        """Istakadaki geçerli perleri (ya da çiftleri) masaya açar. Dönüş: açılış kipi."""
        if is_classic(table):
            raise RuleError("Düz Okey'de el açılmaz; eli bitirince perler açılır.")
        self._require_turn(table, pid, "discard")
        secret = table["secret"]
        okey = secret["okey"]
        self.arrange(table, pid, slots)
        evaluation = evaluate_rack(self.rack_tiles(table, pid), okey)
        opened = secret["open_mode"].get(pid)
        by_id = {t["id"]: t for t in table["hands"][pid]}
        if not opened:
            if evaluation["mode"] == "points":
                groups = [([by_id[i] for i in m["ids"]], m["kind"], m["score"]) for m in evaluation["melds"]]
                mode = "points"
            elif evaluation["mode"] == "pairs":
                groups = [([by_id[i] for i in p["ids"]], "pair", 0) for p in evaluation["pairs"]]
                mode = "pairs"
            else:
                raise RuleError("En az 101 puanlık geçerli per ya da 5 çift gerekli.")
        else:
            mode = opened
            if mode == "pairs":
                groups = [([by_id[i] for i in p["ids"]], "pair", 0) for p in evaluation["pairs"]]
            else:
                groups = [([by_id[i] for i in m["ids"]], m["kind"], m["score"]) for m in evaluation["melds"]]
            if not groups:
                raise RuleError("Açılacak geçerli per yok.")
        self._lay(table, pid, groups, mode)
        return mode

    def _lay(self, table: dict[str, Any], pid: str, groups: list[tuple[list[dict[str, Any]], str, int]], mode: str) -> None:
        secret = table["secret"]
        laid = {t["id"] for tiles, _k, _s in groups for t in tiles}
        table["hands"][pid] = [t for t in table["hands"][pid] if t["id"] not in laid]
        rack = self._rack(table, pid)
        for i, tid in enumerate(rack):
            if tid in laid:
                rack[i] = None
        first = not secret["open_mode"].get(pid)
        secret["open_mode"][pid] = mode
        for tiles, kind, score in groups:
            secret["opened"][pid].append({"tiles": [dict(t) for t in tiles], "kind": kind, "score": score})
        seat = _player(table, seat_of(table, pid))
        total = sum(s for _t, _k, s in groups)
        table["log"].append(f"{seat['name']} " + ("el açtı" if first else "per açtı") + (f" ({total})." if mode == "points" else " (çift)."))
        self._sync(table)
        if not table["hands"][pid]:
            self._finish(table, pid, mode == "pairs", "")

    @staticmethod
    def _pair_accepts(meld: dict[str, Any], tile: dict[str, Any], okey: dict[str, Any]) -> bool:
        """Çift perine uyumlu taş: aynı yüz (renk + sayı) ya da gerçek okey; en fazla 4 taş."""
        if len(meld["tiles"]) >= 4:
            return False
        faces = {f for f in (face(t, okey) for t in meld["tiles"]) if f is not None}
        f = face(tile, okey)
        if f is not None:
            faces.add(f)
        return len(faces) <= 1

    def pairs_opened(self, table: dict[str, Any]) -> bool:
        return any(mode == "pairs" or any(m["kind"] == "pair" for m in table["secret"]["opened"].get(pid, []))
                   for pid, mode in table["secret"]["open_mode"].items())

    def lay_pairs(self, table: dict[str, Any], pid: str, slots: Any = None) -> int:
        """Elini seri/grupla açmış oyuncu, masada biri çift açtıysa elindeki geçerli çiftleri indirir. Dönüş: çift sayısı."""
        if is_classic(table):
            raise RuleError("Düz Okey'de çift indirilmez.")
        self._require_turn(table, pid, "discard")
        secret = table["secret"]
        okey = secret["okey"]
        if secret["open_mode"].get(pid) != "points":
            raise RuleError("Çift indirmek için önce seri/grupla (101) el açmalısınız.")
        if not self.pairs_opened(table):
            raise RuleError("Masada henüz çift açan yok.")
        self.arrange(table, pid, slots)
        by_id = {t["id"]: t for t in table["hands"][pid]}
        evaluation = evaluate_rack(self.rack_tiles(table, pid), okey)
        groups = [[by_id[i] for i in p["ids"]] for p in evaluation["pairs"]]
        if not groups:  # dizilimde çift yoksa elindeki tüm çiftler
            groups = best_pairs(table["hands"][pid], okey)["groups"]
        if not groups:
            raise RuleError("Istakada indirilecek geçerli çift yok.")
        mark = len(table["log"])
        self._lay(table, pid, [(g, "pair", 0) for g in groups], "points")
        table["log"][mark] = f"{_player(table, seat_of(table, pid))['name']} {len(groups)} çift indirdi."
        return len(groups)

    def attach(self, table: dict[str, Any], pid: str, tile_id: str, owner: str, index: int, slots: Any = None) -> None:
        if is_classic(table):
            raise RuleError("Düz Okey'de per işlenmez.")
        self._require_turn(table, pid, "discard")
        secret = table["secret"]
        okey = secret["okey"]
        mode = secret["open_mode"].get(pid)
        if mode != "points":
            raise RuleError("İşlemek için önce puanla (101) el açmalısınız." if not mode else "Çift açanlar işleyemez.")
        melds = secret["opened"].get(owner) or []
        if not (0 <= index < len(melds)):
            raise RuleError("Per bulunamadı.")
        meld = melds[index]
        self.arrange(table, pid, slots)
        tile = next((t for t in table["hands"][pid] if t["id"] == tile_id), None)
        if tile is None:
            raise RuleError("Taş elde yok.")
        trial = meld["tiles"] + [tile]
        if meld["kind"] == "pair":
            # Çift perine yalnız elini seri/grupla açmış oyuncu, aynı yüzlü taş (ya da okey) işler.
            if not self._pair_accepts(meld, tile, okey):
                raise RuleError("Bu taş bu çifte işlemez.")
            info = {"kind": "pair", "score": 0}
        else:
            info = classify(trial, okey)
            if not info or info["kind"] == "pair":
                raise RuleError("Bu taş bu pere işlemez.")
        table["hands"][pid] = [t for t in table["hands"][pid] if t["id"] != tile_id]
        rack = self._rack(table, pid)
        for i, tid in enumerate(rack):
            if tid == tile_id:
                rack[i] = None
        meld["tiles"] = trial
        meld["kind"] = info["kind"]
        meld["score"] = info["score"]
        table["log"].append(f"{_player(table, seat_of(table, pid))['name']} işledi.")
        self._sync(table)
        if not table["hands"][pid]:
            self._finish(table, pid, False, "")

    def attach_targets(self, table: dict[str, Any], tile: dict[str, Any]) -> list[tuple[str, int]]:
        okey = table["secret"]["okey"]
        out = []
        for owner, melds in table["secret"]["opened"].items():
            for index, meld in enumerate(melds):
                if meld["kind"] == "pair":
                    continue
                info = classify(meld["tiles"] + [tile], okey)
                if info and info["kind"] != "pair":
                    out.append((owner, index))
        return out

    # ------------------------------------------------------------ el sonu

    def _finish(self, table: dict[str, Any], winner: str, special: bool, how: str) -> None:
        """winner boşsa deste bitmiştir (kazanan yok)."""
        secret = table["secret"]
        okey = secret["okey"]
        rows = []
        for s in _seats(table):
            seat = _player(table, s)
            pid = seat["id"]
            hand = table["hands"].get(pid, [])
            if is_classic(table):
                delta, note = 0, ("Deste bitti" if not winner else "")
            elif pid == winner:
                delta = WIN_SPECIAL if special else WIN_NORMAL
                note = "Bitirdi" + (" (okey atarak)" if how else (" (çiftle)" if special else ""))
            elif not secret["open_mode"].get(pid):
                delta, note = LOSS_NOT_OPENED, "El açamadı"
            else:
                delta = sum(tile_points(t, okey) for t in hand)
                note = f"Elde {len(hand)} taş"
            table["scores"][pid] = table["scores"].get(pid, 0) + delta
            rows.append({"id": pid, "name": seat["name"], "bot": bool(seat.get("bot")), "delta": delta,
                         "total": table["scores"][pid], "note": note, "winner": pid == winner})
        winner_name = next((r["name"] for r in rows if r["winner"]), "")
        table["log"].append((winner_name + " eli bitirdi!") if winner else "Deste bitti; el berabere.")
        table["phase"] = "ended"
        table["turn_deadline"] = 0.0
        table["bot_at"] = None
        table["public"]["result"] = {
            "rows": rows,
            "winner": winner,
            "special": bool(special and winner),
            "draw": not winner,
            "mode": "classic" if is_classic(table) else "101",
        }
        self._sync(table)

    def next_hand(self, table: dict[str, Any]) -> None:
        if table["phase"] != "ended":
            raise RuleError("El henüz bitmedi.")
        seats = _seats(table)
        previous = int(table["secret"].get("starter", seats[0]))
        pos = seats.index(previous) if previous in seats else 0
        self.deal(table, starter=seats[(pos - 1) % len(seats)], keep_scores=True)

    # ------------------------------------------------------------ zaman aşımı ve botlar

    def next_due(self, table: dict[str, Any], now: float | None = None) -> float | None:
        """Bir sonraki otomatik işlemin kaç saniye sonra olacağı; yoksa None."""
        if table["phase"] != "play":
            return None
        now = time.time() if now is None else now
        current = _player(table, current_seat(table))
        if current.get("bot"):
            if table.get("bot_at") is None:
                table["bot_at"] = now + self.bot_delay
            return max(0.0, table["bot_at"] - now)
        deadline = float(table.get("turn_deadline") or 0)
        return max(0.0, deadline - now) if deadline > 0 else None

    def run_due(self, table: dict[str, Any], now: float | None = None) -> bool:
        """Vadesi gelen tek bir otomatik adımı uygular (bot adımı ya da süre dolunca otomatik oyna)."""
        due = self.next_due(table, now)
        if due is None or due > 0:
            return False
        pid = current_id(table)
        current = _player(table, current_seat(table))
        try:
            if current.get("bot"):
                self.bot_step(table, pid)
                if table["phase"] == "play" and current_id(table) == pid:
                    table["bot_at"] = (time.time() if now is None else now) + self.bot_delay
            else:
                self.auto_turn(table, pid)
        except RuleError:
            # Beklenmedik durumda tur kilitlenmesin: en kötü taşı at.
            if table["phase"] == "play":
                self._fallback(table, pid)
        return True

    def pump(self, table: dict[str, Any], limit: int = 400) -> int:
        """Testler/sunucu içi: vadesi gelen her adımı (gecikmeler yok sayılarak) bitene kadar uygula."""
        steps = 0
        while table["phase"] == "play" and steps < limit:
            current = _player(table, current_seat(table))
            if not current.get("bot"):
                break
            table["bot_at"] = 0.0
            self.run_due(table, now=time.time())
            steps += 1
        return steps

    def auto_turn(self, table: dict[str, Any], pid: str) -> None:
        """İnsanın süresi dolunca: gerekirse desteden çek, en gereksiz taşı sağa at."""
        if table["public"]["turn_phase"] == "draw":
            if table["secret"]["stock"]:
                self.draw_stock(table, pid)
            else:
                self._finish(table, "", False, "")
                return
        hand = table["hands"][pid]
        if hand and table["phase"] == "play":
            table["log"].append(f"{_player(table, seat_of(table, pid))['name']} için süre doldu.")
            okey = table["secret"]["okey"]
            if is_classic(table):
                for tile in list(hand):
                    if self.classic_can_finish([t for t in hand if t["id"] != tile["id"]], okey):
                        self.discard(table, pid, tile["id"])
                        return
            self.discard(table, pid, self.worst_tile(hand, okey, is_classic(table))["id"], force=True)

    def _fallback(self, table: dict[str, Any], pid: str) -> None:
        try:
            if table["public"]["turn_phase"] == "draw" and table["secret"]["stock"]:
                self.draw_stock(table, pid)
            hand = table["hands"].get(pid) or []
            if hand and table["phase"] == "play":
                self.discard(table, pid, hand[-1]["id"], force=True)
        except RuleError:
            if table["phase"] == "play":
                self._finish(table, "", False, "")

    def worst_tile(self, hand: list[dict[str, Any]], okey: dict[str, Any], classic: bool = False) -> dict[str, Any]:
        """Perde olmayan, komşusuz ve en yüksek puanlı taş; jokerler korunur."""
        plan = best_melds(hand, okey, "cover", wrap=False) if classic else best_melds(hand, okey, "score")
        rest = [t for t in plan["rest"]] or list(hand)
        keep = [t for t in rest if not is_wild(t, okey)] or rest

        def neighbours(tile: dict[str, Any]) -> int:
            f = face(tile, okey) or (tile["c"], int(tile["v"]))
            score = 0
            for other in hand:
                if other["id"] == tile["id"]:
                    continue
                g = face(other, okey)
                if not g:
                    continue
                if g == f:
                    score += 2
                elif g[0] == f[0] and abs(g[1] - f[1]) in (1, 2, 12):
                    score += 1
                elif g[1] == f[1]:
                    score += 1
            return score

        return min(keep, key=lambda t: (neighbours(t), -tile_points(t, okey)))

    def bot_step(self, table: dict[str, Any], pid: str) -> None:
        """Botun tek bir adımı: çek → (aç) → (işle) → at. Her adım ayrı yayınlanır."""
        secret = table["secret"]
        okey = secret["okey"]
        hand = table["hands"][pid]
        pub = table["public"]
        if is_classic(table):
            self._bot_step_classic(table, pid)
            return
        if pub["turn_phase"] == "draw":
            seat = seat_of(table, pid)
            pile = pub["discards"].get(str(left_seat(table, seat))) or []
            if pile and self._bot_wants(hand, pile[-1], okey, bool(secret["open_mode"].get(pid))):
                try:
                    self.draw_discard(table, pid)
                    return
                except RuleError:
                    pass
            if secret["stock"]:
                self.draw_stock(table, pid)
            else:
                self._finish(table, "", False, "")
            return
        # taş atma aşaması
        mode = secret["open_mode"].get(pid)
        if not mode:
            plan = best_melds(hand, okey, "score")
            pairs = best_pairs(hand, okey)
            if plan["score"] >= OPEN_GOAL:
                table["secret"]["racks"][pid] = layout_slots(plan["groups"], plan["rest"], okey)
                self.open_hand(table, pid)
                return
            if pairs["count"] >= PAIR_GOAL:
                table["secret"]["racks"][pid] = layout_slots(pairs["groups"], pairs["rest"], okey)
                self.open_hand(table, pid)
                return
        elif mode == "points":
            for tile in list(hand):
                targets = self.attach_targets(table, tile)
                if targets:
                    owner, index = targets[0]
                    self.attach(table, pid, tile["id"], owner, index)
                    return
            plan = best_melds(hand, okey, "score")
            if plan["groups"]:
                table["secret"]["racks"][pid] = layout_slots(plan["groups"], plan["rest"], okey)
                self.open_hand(table, pid)
                return
        # İşlek/okey atmamaya çalış (ceza +101).
        safe = [t for t in hand if not is_wild(t, okey) and not self.attach_targets(table, t)]
        self.discard(table, pid, self.worst_tile(safe or hand, okey)["id"])

    def _bot_step_classic(self, table: dict[str, Any], pid: str) -> None:
        secret = table["secret"]
        okey = secret["okey"]
        hand = table["hands"][pid]
        pub = table["public"]
        if pub["turn_phase"] == "draw":
            seat = seat_of(table, pid)
            pile = pub["discards"].get(str(left_seat(table, seat))) or []
            if pile:
                before = best_melds(hand, okey, "cover", wrap=False)["covered"]
                after = best_melds(hand + [pile[-1]], okey, "cover", wrap=False)["covered"]
                if after > before:
                    self.draw_discard(table, pid)
                    return
            if secret["stock"]:
                self.draw_stock(table, pid)
            else:
                self._finish(table, "", False, "")
            return
        for tile in list(hand):
            if self.classic_can_finish([t for t in hand if t["id"] != tile["id"]], okey):
                self.discard(table, pid, tile["id"])
                return
        self.discard(table, pid, self.worst_tile(hand, okey, True)["id"])

    def _bot_wants(self, hand: list[dict[str, Any]], top: dict[str, Any], okey: dict[str, Any], opened: bool) -> bool:
        before = best_melds(hand, okey, "score")
        after = best_melds(hand + [top], okey, "score")
        if after["covered"] <= before["covered"]:
            return False
        return opened or self._can_open(hand + [top], okey)
