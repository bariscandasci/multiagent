"""Klasik okey per kontrolü: seri, set ve elin perlere bölünüp bölünemediği (saf fonksiyonlar).

Rust portu: rust/tablegames-rs. Seçim api/table_games.py içinde yapılır (modül yoksa ya da MELD_NATIVE=0 ise Python).
"""

from __future__ import annotations

import itertools
from typing import Any


def is_run(group: list[dict[str, Any]]) -> bool:
    """Klasik okey serisi: aynı renk, ardışık; 12-13-1 geçerli, 13-1-2 geçersiz. Her joker bağımsızdır."""
    n = len(group)
    if n < 3 or n > 13:
        return False
    colors = {t["c"] for t in group if not t.get("wild")}
    if len(colors) > 1:
        return False
    wilds = sum(1 for t in group if t.get("wild"))
    values = [int(t["v"]) for t in group if not t.get("wild")]
    if not values:
        return wilds >= 3
    if len(set(values)) != len(values):
        return False
    options = [values]
    if 1 in values:
        options.append([14 if v == 1 else v for v in values])
    for positions in options:
        lo, hi = min(positions), max(positions)
        gaps = (hi - lo + 1) - len(positions)
        if gaps > wilds:
            continue
        spare = wilds - gaps
        for left in range(spare + 1):
            start, end = lo - left, hi + (spare - left)
            if start >= 1 and end <= 14 and not (start == 1 and end == 14) and end - start + 1 == n:
                return True
    return False


def is_set(group: list[dict[str, Any]]) -> bool:
    if len(group) not in {3, 4}:
        return False
    values = {int(t["v"]) for t in group if not t.get("wild")}
    if len(values) > 1:
        return False
    colors = [t["c"] for t in group if not t.get("wild")]
    if len(colors) != len(set(colors)):
        return False
    return True


def is_meld(group: list[dict[str, Any]]) -> bool:
    return is_set(group) or is_run(group)


def can_partition_melds(tiles: list[dict[str, Any]]) -> bool:
    n = len(tiles)
    if n == 0:
        return True
    if n < 3:
        return False
    # Bitmask DP: küçük eller için (≤14)
    order = list(range(n))
    memo: dict[int, bool] = {}

    def ok(mask: int) -> bool:
        if mask in memo:
            return memo[mask]
        if mask == 0:
            memo[mask] = True
            return True
        remaining = [i for i in order if mask & (1 << i)]
        first = remaining[0]
        # En az 3'lü gruplar dene
        for size in (3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14):
            if size > len(remaining):
                break
            for combo in itertools.combinations(remaining[1:], size - 1):
                idxs = (first,) + combo
                group = [tiles[i] for i in idxs]
                if not is_meld(group):
                    continue
                sub = mask
                for i in idxs:
                    sub &= ~(1 << i)
                if ok(sub):
                    memo[mask] = True
                    return True
        memo[mask] = False
        return False

    return ok((1 << n) - 1)

