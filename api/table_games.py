"""3D Oyun Odası: Okey, 101 Okey, Pişti ve Tavla kural motoru."""

from __future__ import annotations

import itertools
import random
import time
from typing import Any

TABLE_DEFS = {
    "okey": {"kind": "okey", "seats": 4, "label": "Okey"},
    "okey101": {"kind": "okey101", "seats": 4, "label": "Okey 101"},
    "pisti": {"kind": "pisti", "seats": 4, "label": "Pişti"},
    "tavla": {"kind": "tavla", "seats": 2, "label": "Tavla"},
}

COLORS = ["K", "M", "S", "L"]  # kırmızı, mavi, siyah, sarı


def _now() -> float:
    return time.time()


def _tile_deck() -> list[dict[str, Any]]:
    deck: list[dict[str, Any]] = []
    for copy in range(2):
        for color in COLORS:
            for value in range(1, 14):
                deck.append({"id": f"{color}{value}-{copy}", "c": color, "v": value, "joker": False})
    deck.append({"id": "J0", "c": "J", "v": 0, "joker": True})
    deck.append({"id": "J1", "c": "J", "v": 0, "joker": True})
    random.shuffle(deck)
    return deck


def _card_deck() -> list[dict[str, Any]]:
    suits = ["S", "H", "D", "C"]
    deck = [{"id": f"{suit}{rank}-{i}", "s": suit, "r": rank} for i, suit in enumerate(suits) for rank in range(1, 14)]
    random.shuffle(deck)
    return deck


def _blank_table(table_id: str) -> dict[str, Any]:
    meta = TABLE_DEFS[table_id]
    return {
        "id": table_id,
        "kind": meta["kind"],
        "label": meta["label"],
        "seats": meta["seats"],
        "phase": "lobby",
        "players": [None] * meta["seats"],
        "turn": 0,
        "updated_at": _now(),
        "public": {},
        "hands": {},
        "secret": {},
        "scores": {},
        "log": [],
        "turn_seconds": 30,
        "turn_deadline": 0.0,
        "deal_seq": 0,
    }


def _clone_tile(tile: dict[str, Any]) -> dict[str, Any]:
    return dict(tile)


def _tile_point(tile: dict[str, Any], okey: dict[str, Any] | None) -> int:
    if tile.get("joker"):
        return int((okey or {}).get("v") or 0)
    if okey and tile.get("c") == okey.get("c") and tile.get("v") == okey.get("v"):
        return 0  # gerçek okey açılışta 0 sayılır; elde kalırsa cezada ayrıca işlenir
    return int(tile.get("v") or 0)


def _is_real_okey(tile: dict[str, Any], okey: dict[str, Any]) -> bool:
    return (not tile.get("joker")) and tile.get("c") == okey.get("c") and tile.get("v") == okey.get("v")


def _normalize_tile(tile: dict[str, Any], okey: dict[str, Any]) -> dict[str, Any]:
    """Sahte okey gerçek okey değerini taşır; gerçek okey joker gibi davranır."""
    out = _clone_tile(tile)
    if out.get("joker"):
        out["c"] = okey["c"]
        out["v"] = okey["v"]
        out["wild"] = True
        return out
    if _is_real_okey(out, okey):
        out["wild"] = True
        return out
    out["wild"] = False
    return out


def _hand_can_finish_okey(hand: list[dict[str, Any]], okey: dict[str, Any]) -> bool:
    """14 taş (veya daha az kalan) geçerli perler veya 7 çift mi?"""
    if len(hand) == 0:
        return True
    if len(hand) > 14:
        return False
    tiles = [_normalize_tile(t, okey) for t in hand]
    if _can_partition_melds(tiles):
        return True
    if len(hand) == 14 and _is_seven_pairs(tiles):
        return True
    return False


def _hand_is_pairs_finish(hand: list[dict[str, Any]], okey: dict[str, Any]) -> bool:
    if len(hand) != 14:
        return False
    return _is_seven_pairs([_normalize_tile(t, okey) for t in hand])


RACK_COLS = 15
RACK_ROWS = 2
RACK_SIZE = RACK_COLS * RACK_ROWS  # 30 — 2 katlı ıstaka


def _uses_rack(kind: str) -> bool:
    return kind in {"okey", "okey101"}


def _empty_rack(size: int = RACK_SIZE) -> list[str | None]:
    return [None] * size


def _pack_rack(hand: list[dict[str, Any]], size: int = RACK_SIZE) -> list[str | None]:
    rack = _empty_rack(size)
    for i, tile in enumerate(hand[:size]):
        rack[i] = tile["id"]
    return rack


def _rack_ids_to_hand(hand: list[dict[str, Any]], rack: list[Any]) -> list[dict[str, Any]]:
    by_id = {tile["id"]: tile for tile in hand}
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in rack:
        tid = item if isinstance(item, str) else None
        if tid and tid in by_id and tid not in seen:
            out.append(by_id[tid])
            seen.add(tid)
    for tile in hand:
        if tile["id"] not in seen:
            out.append(tile)
    return out


def _place_tile_on_rack(rack: list[str | None], tile_id: str) -> None:
    for i, slot in enumerate(rack):
        if slot is None:
            rack[i] = tile_id
            return
    rack.append(tile_id)


def _remove_tile_from_rack(rack: list[str | None], tile_id: str) -> None:
    for i, slot in enumerate(rack):
        if slot == tile_id:
            rack[i] = None
            return


def _is_seven_pairs(tiles: list[dict[str, Any]]) -> bool:
    if len(tiles) != 14:
        return False
    # Jokerler (wild) serbest eşleşir: tekleri tamamlar, kalanlar kendi aralarında çift olur
    normals = [t for t in tiles if not t.get("wild")]
    wilds = len(tiles) - len(normals)
    counts: dict[tuple[str, int], int] = {}
    for t in normals:
        key = (str(t["c"]), int(t["v"]))
        counts[key] = counts.get(key, 0) + 1
    odd = sum(1 for n in counts.values() if n % 2 == 1)
    if wilds < odd:
        return False
    pairs = sum(n // 2 for n in counts.values()) + odd + (wilds - odd) // 2
    return pairs == 7


def _is_run(group: list[dict[str, Any]]) -> bool:
    if len(group) < 3:
        return False
    colors = {t["c"] for t in group if not t.get("wild")}
    if len(colors) > 1:
        return False
    color = next(iter(colors)) if colors else None
    wilds = [t for t in group if t.get("wild")]
    fixed = sorted([int(t["v"]) for t in group if not t.get("wild")])
    if not fixed:
        return len(wilds) >= 3
    # 12-13-1 geçerli; 13-1-2 geçersiz. Wrap yalnızca 12,13,1 kombinasyonu.
    if set(fixed) <= {12, 13, 1} and 1 in fixed and 13 in fixed:
        if any(v not in {12, 13, 1} for v in fixed):
            return False
        return len(group) <= 3 + len(wilds) and len(group) >= 3
    # Normal ardışık (joker boşluk doldurur)
    if fixed[-1] - fixed[0] + 1 > len(group):
        return False
    # Yinelenen sayı olamaz (wild hariç)
    if len(fixed) != len(set(fixed)):
        return False
    gaps = 0
    for a, b in zip(fixed, fixed[1:]):
        gaps += b - a - 1
    return gaps <= len(wilds) and len(group) >= 3


def _is_set(group: list[dict[str, Any]]) -> bool:
    if len(group) not in {3, 4}:
        return False
    values = {int(t["v"]) for t in group if not t.get("wild")}
    if len(values) > 1:
        return False
    colors = [t["c"] for t in group if not t.get("wild")]
    if len(colors) != len(set(colors)):
        return False
    return True


def _is_meld(group: list[dict[str, Any]]) -> bool:
    return _is_set(group) or _is_run(group)


def _can_partition_melds(tiles: list[dict[str, Any]]) -> bool:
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
                if not _is_meld(group):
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


def _is_real_okey_wild(tile: dict[str, Any], okey: dict[str, Any]) -> bool:
    """Normalize edilmiş gerçek okey (joker olarak kullanılan gösterge+1)."""
    if tile.get("joker"):
        return False
    if not tile.get("wild"):
        return False
    return tile.get("c") == okey.get("c") and int(tile.get("v") or 0) == int(okey.get("v") or -1)


def _run_wild_face_values(group: list[dict[str, Any]]) -> list[int]:
    """Serideki jokerlerin doldurduğu yüz değerleri (soldan sağa eksikler)."""
    fixed = sorted(int(t["v"]) for t in group if not t.get("wild"))
    wild_n = sum(1 for t in group if t.get("wild"))
    if not fixed:
        return [1] * wild_n
    if set(fixed) <= {12, 13, 1} and 1 in fixed and 13 in fixed:
        missing = [v for v in (12, 13, 1) if v not in fixed]
        while len(missing) < wild_n:
            missing.append(12)
        return missing[:wild_n]
    start, end = fixed[0], fixed[-1]
    missing: list[int] = []
    for a, b in zip(fixed, fixed[1:]):
        missing.extend(range(a + 1, b))
    extra = wild_n - len(missing)
    left = start - 1
    right = end + 1
    while extra > 0:
        if left >= 1:
            missing.insert(0, left)
            left -= 1
            extra -= 1
        elif right <= 13:
            missing.append(right)
            right += 1
            extra -= 1
        else:
            break
    return missing[:wild_n]


def _meld_score(group: list[dict[str, Any]], okey: dict[str, Any]) -> int:
    """Geçerli perin yüz değeri toplamı. Gerçek okey joker = 0; sahte okey doldurduğu sayı."""
    if _is_set(group):
        face = next((int(t["v"]) for t in group if not t.get("wild")), int(okey.get("v") or 0))
        total = 0
        for tile in group:
            if _is_real_okey_wild(tile, okey):
                continue
            if tile.get("wild"):
                total += face
            else:
                total += int(tile.get("v") or 0)
        return total
    if _is_run(group):
        wild_faces = _run_wild_face_values(group)
        wi = 0
        total = 0
        for tile in group:
            if _is_real_okey_wild(tile, okey):
                wi += 1
                continue
            if tile.get("wild"):
                total += wild_faces[wi] if wi < len(wild_faces) else int(okey.get("v") or 0)
                wi += 1
            else:
                total += int(tile.get("v") or 0)
        return total
    return 0


def _is_pair_group(group: list[dict[str, Any]]) -> bool:
    """Aynı renk+sayı çift (joker tek taşı tamamlayabilir)."""
    if len(group) != 2:
        return False
    a, b = group
    if a.get("wild") and b.get("wild"):
        return True
    if a.get("wild") or b.get("wild"):
        return True
    return str(a.get("c")) == str(b.get("c")) and int(a.get("v") or 0) == int(b.get("v") or 0)


def _contiguous_rack_groups(rack: list[Any]) -> list[tuple[int, list[dict[str, Any]]]]:
    """Her satırı (0–14, 15–29) boş yuvalara göre bitişik taş bloklarına ayır.

    Dönen her öğe: (blok_bitiş_slotu, orijinal_taş_listesi) — rozet için son yuva.
    """
    out: list[tuple[int, list[dict[str, Any]]]] = []
    for row_start in (0, RACK_COLS):
        row = list(rack[row_start : row_start + RACK_COLS])
        while len(row) < RACK_COLS:
            row.append(None)
        cur: list[dict[str, Any]] = []
        cur_end = row_start
        for col, tile in enumerate(row):
            slot = row_start + col
            if tile:
                cur.append(tile)
                cur_end = slot
            else:
                if cur:
                    out.append((cur_end, cur))
                    cur = []
        if cur:
            out.append((cur_end, cur))
    return out


def _tile_brief(tile: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": tile.get("id"),
        "c": tile.get("c"),
        "v": tile.get("v"),
        "joker": bool(tile.get("joker")),
        "is_okey": bool(tile.get("is_okey")),
    }


def _score_rack_melds(rack: list[Any], okey: dict[str, Any]) -> dict[str, Any]:
    """Istaka dizilimine göre yalnızca geçerli per/çiftleri puanla.

    Tek taş veya geçersiz bloklar skor üretmez.
    """
    melds: list[dict[str, Any]] = []
    pair_groups: list[list[dict[str, Any]]] = []
    for end_slot, raw in _contiguous_rack_groups(rack):
        if not raw:
            continue
        norm = [_normalize_tile(dict(t), okey) for t in raw]
        if len(norm) >= 3 and _is_meld(norm):
            sc = _meld_score(norm, okey)
            melds.append(
                {
                    "score": sc,
                    "end_slot": end_slot,
                    "tiles": [_tile_brief(t) for t in raw],
                }
            )
        elif _is_pair_group(norm):
            pair_groups.append(raw)

    score = sum(int(m["score"]) for m in melds)
    pairs = len(pair_groups)
    ready = score >= 101 or pairs >= 5
    return {
        "score": score,
        "ready": ready,
        "pairs": pairs,
        "melds": melds,
        "pair_groups": [[_tile_brief(t) for t in g] for g in pair_groups],
        "goal": 101,
        "mode": "pairs" if pairs >= 5 and score < 101 else "points",
    }


def _quick_opening_preview(
    hand: list[dict[str, Any]],
    okey: dict[str, Any],
    rack: list[Any] | None = None,
) -> dict[str, Any]:
    """Canlı açılış önizlemesi — öncelik ıstaka yuvaları (boşluklara göre per)."""
    if rack is not None and len(rack) >= RACK_SIZE:
        slots = list(rack[:RACK_SIZE])
        while len(slots) < RACK_SIZE:
            slots.append(None)
        # Eksik eldeki taşları ilk boşlara koyma: rack zaten senkron olmalı
        preview = _score_rack_melds(slots, okey)
        # pair_groups istemciye gerekmez
        return {
            "score": preview["score"],
            "ready": preview["ready"],
            "pairs": preview["pairs"],
            "melds": preview["melds"],
            "goal": 101,
            "mode": preview["mode"],
        }
    # Rack yoksa: boşluksuz paket rack üzerinde aynı kurallar
    packed = _empty_rack(RACK_SIZE)
    for i, tile in enumerate(hand[:RACK_SIZE]):
        packed[i] = tile
    preview = _score_rack_melds(packed, okey)
    return {
        "score": preview["score"],
        "ready": preview["ready"],
        "pairs": preview["pairs"],
        "melds": preview["melds"],
        "goal": 101,
        "mode": preview["mode"],
    }


def _find_opening_from_rack(
    rack: list[Any],
    okey: dict[str, Any],
    min_score: int = 101,
    min_pairs: int = 5,
) -> list[list[dict[str, Any]]] | None:
    preview = _score_rack_melds(rack, okey)
    if preview["pairs"] >= min_pairs:
        # Çift açılışı: bitişik çift bloklarından ilk min_pairs
        groups: list[list[dict[str, Any]]] = []
        for end_slot, raw in _contiguous_rack_groups(rack):
            norm = [_normalize_tile(dict(t), okey) for t in raw]
            if _is_pair_group(norm):
                groups.append(list(raw))
            if len(groups) >= min_pairs:
                return groups[:min_pairs]
        return groups if len(groups) >= min_pairs else None
    if preview["score"] >= min_score:
        groups = []
        for end_slot, raw in _contiguous_rack_groups(rack):
            norm = [_normalize_tile(dict(t), okey) for t in raw]
            if len(norm) >= 3 and _is_meld(norm):
                groups.append(list(raw))
        if groups and sum(_meld_score([_normalize_tile(dict(t), okey) for t in g], okey) for g in groups) >= min_score:
            return groups
    return None


def _find_opening(hand: list[dict[str, Any]], okey: dict[str, Any], min_score: int = 101, min_pairs: int = 5) -> list[list[dict[str, Any]]] | None:
    """101 açılışı: rack yoksa elden çift / geçerli per ara."""
    tiles = [_normalize_tile(t, okey) for t in hand]
    originals = {t["id"]: t for t in hand}
    # Çift açılışı
    normals = [t for t in tiles if not t.get("wild")]
    wilds = [t for t in tiles if t.get("wild")]
    by_key: dict[tuple[str, int], list[dict[str, Any]]] = {}
    for t in normals:
        by_key.setdefault((str(t["c"]), int(t["v"])), []).append(t)
    pairs: list[list[dict[str, Any]]] = []
    spare_wilds = list(wilds)
    for _key, group in by_key.items():
        while len(group) >= 2:
            a, b = group.pop(), group.pop()
            pairs.append([originals.get(a["id"], a), originals.get(b["id"], b)])
        if len(group) == 1 and spare_wilds:
            a = group.pop()
            w = spare_wilds.pop()
            pairs.append([originals.get(a["id"], a), originals.get(w["id"], w)])
    while len(spare_wilds) >= 2:
        a, b = spare_wilds.pop(), spare_wilds.pop()
        pairs.append([originals.get(a["id"], a), originals.get(b["id"], b)])
    if len(pairs) >= min_pairs:
        return pairs[:min_pairs]

    n = len(tiles)
    melds: list[tuple[tuple[int, ...], int]] = []
    for size in (3, 4, 5, 6):
        for combo in itertools.combinations(range(n), size):
            group = [tiles[i] for i in combo]
            if _is_meld(group):
                melds.append((combo, _meld_score(group, okey)))
                if len(melds) > 100:
                    break
        if len(melds) > 100:
            break
    for r in range(1, min(6, len(melds)) + 1):
        for chosen in itertools.combinations(melds, r):
            used: set[int] = set()
            conflict = False
            score = 0
            groups: list[list[dict[str, Any]]] = []
            for combo, sc in chosen:
                if used.intersection(combo):
                    conflict = True
                    break
                used.update(combo)
                score += sc
                groups.append([originals.get(tiles[i]["id"], tiles[i]) for i in combo])
            if conflict:
                continue
            if score >= min_score:
                return groups
    return None


class TableGames:
    def __init__(self, bot_delay: float = 1.0) -> None:
        self.tables = {key: _blank_table(key) for key in TABLE_DEFS}
        self.bot_delay = float(bot_delay)

    def activity_of(self, peer_ids: set[str]) -> dict[str, Any] | None:
        """Profil kartı "Oyunda" bilgisi: kişinin oturduğu masa (yoksa None)."""
        for table in self.tables.values():
            if any(seat and not seat.get("bot") and seat.get("id") in peer_ids for seat in table["players"]):
                return {
                    "type": "game",
                    "game": table["kind"],
                    "name": table["label"],
                    "state": "Oynuyor" if table["phase"] not in {"lobby", "ended"} else "Masada bekliyor",
                    "players": len(self._filled(table)),
                    "seats": table["seats"],
                }
        return None

    def snapshot(self) -> dict[str, Any]:
        return {key: self.public_state(key) for key in self.tables}

    def public_state(self, table_id: str, peer_id: str = "") -> dict[str, Any]:
        table = self.tables[table_id]
        view = {
            "id": table["id"],
            "kind": table["kind"],
            "label": table["label"],
            "seats": table["seats"],
            "phase": table["phase"],
            "turn": table["turn"],
            "players": table["players"],
            "updated_at": table["updated_at"],
            "public": dict(table.get("public") or {}),
            "scores": dict(table.get("scores") or {}),
            "log": list(table.get("log") or [])[-10:],
        }
        if peer_id and peer_id in (table.get("hands") or {}):
            view["hand"] = list(table["hands"][peer_id])
            if _uses_rack(table["kind"]):
                rack_ids = (table.get("secret") or {}).get("racks", {}).get(peer_id)
                if not rack_ids or len(rack_ids) != RACK_SIZE:
                    rack_ids = _pack_rack(view["hand"], RACK_SIZE)
                by_id = {tile["id"]: tile for tile in view["hand"]}
                view["rack"] = [by_id.get(tid) if tid else None for tid in rack_ids]
            # 101: canlı per puan — ıstaka boşluklarına göre yalnızca geçerli perler
            if table["kind"] == "okey101":
                okey = (table.get("secret") or {}).get("okey") or (table.get("public") or {}).get("okey")
                view["opening_preview"] = (
                    _quick_opening_preview(view["hand"], okey, view.get("rack"))
                    if okey
                    else {"score": 0, "ready": False, "pairs": 0, "melds": [], "goal": 101, "mode": "points"}
                )
        seat = self._seat_of(table, peer_id)
        if seat >= 0:
            view["you"] = seat
        return view

    def handle(self, peer_id: str, peer: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any] | None:
        table_id = str(payload.get("table_id") or "")
        if table_id not in self.tables:
            return {"type": "game", "error": "Masa bulunamadı.", "_direct": True}
        action = str(payload.get("action") or "")
        table = self.tables[table_id]
        # Her istekte süresi dolmuş turu otomatik oynat — 0 sn'de kilitlenmesin
        if action in {"state", "move", "timeout", "start"} and table["phase"] == "play":
            enforced = self._enforce_deadline(table)
            if enforced and action == "timeout":
                # İstemci timeout istedi; süre zaten işlendiyse güncel state dön
                if table["phase"] == "play":
                    self._bots_play(table)
                enforced["state"] = self.public_state(table_id, peer_id)
                return enforced
        if action == "state":
            return {"type": "game", "action": "state", "table_id": table_id, "state": self.public_state(table_id, peer_id), "_direct": True}
        if action == "join":
            secs = payload.get("turn_seconds") or payload.get("timer")
            if secs is not None:
                try:
                    table["turn_seconds"] = max(5, min(120, int(secs)))
                except (TypeError, ValueError):
                    pass
            return self._join(table, peer_id, peer, int(payload.get("seat", -1)))
        if action == "leave":
            return self._leave(table, peer_id)
        if action == "add_bot":
            return self._add_bot(table)
        if action == "start":
            secs = payload.get("turn_seconds") or payload.get("timer")
            if secs is not None:
                try:
                    table["turn_seconds"] = max(5, min(120, int(secs)))
                except (TypeError, ValueError):
                    pass
            return self._start(table, peer_id)
        if action == "move":
            event = self._move(table, peer_id, payload)
            if event and not event.get("error") and table["phase"] == "play":
                self._bots_play(table)
                event["state"] = self.public_state(table_id, peer_id)
            return event
        if action == "timeout":
            event = self._timeout(table, peer_id)
            if event and not event.get("error") and table["phase"] == "play":
                self._bots_play(table)
                event["state"] = self.public_state(table_id, peer_id)
            return event
        return {"type": "game", "error": "Bilinmeyen oyun komutu.", "_direct": True}

    def detach_peer(self, peer_id: str) -> list[dict[str, Any]]:
        events = []
        for table in self.tables.values():
            if self._seat_of(table, peer_id) >= 0:
                events.append(self._leave(table, peer_id))
        return [event for event in events if event]

    def _seat_of(self, table: dict[str, Any], peer_id: str) -> int:
        for index, seat in enumerate(table["players"]):
            if seat and seat.get("id") == peer_id:
                return index
        return -1

    def _filled(self, table: dict[str, Any]) -> list[dict[str, Any]]:
        return [seat for seat in table["players"] if seat]

    def _filled_indices(self, table: dict[str, Any]) -> list[int]:
        return [index for index, seat in enumerate(table["players"]) if seat]

    def _join(self, table: dict[str, Any], peer_id: str, peer: dict[str, Any], seat: int) -> dict[str, Any]:
        if self._seat_of(table, peer_id) >= 0:
            return {"type": "game", "action": "state", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        if table["phase"] not in {"lobby", "ended"}:
            return {"type": "game", "error": "El devam ederken katılınamaz.", "_direct": True}
        if table["phase"] == "ended":
            self._reset_lobby(table)
        slots = [index for index, row in enumerate(table["players"]) if row is None]
        if seat not in slots:
            seat = slots[0] if slots else -1
        if seat < 0:
            return {"type": "game", "error": "Masa dolu.", "_direct": True}
        table["players"][seat] = {
            "id": peer_id,
            "name": peer.get("name") or "Oyuncu",
            "bot": False,
            "avatar": peer.get("avatar") or "",
        }
        table["updated_at"] = _now()
        return {"type": "game", "action": "joined", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _leave(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        seat = self._seat_of(table, peer_id)
        if seat < 0:
            return {"type": "game", "action": "state", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        table["players"][seat] = None
        if table["phase"] == "play":
            self._reset_lobby(table)
        table["updated_at"] = _now()
        return {"type": "game", "action": "left", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _add_bot(self, table: dict[str, Any]) -> dict[str, Any]:
        if table["phase"] not in {"lobby", "ended"}:
            return {"type": "game", "error": "El sırasında bot eklenemez.", "_direct": True}
        if table["phase"] == "ended":
            self._reset_lobby(table)
        for index, seat in enumerate(table["players"]):
            if seat is None:
                names = ("Kyron", "Daria", "Pofu", "Umay")
                table["players"][index] = {
                    "id": f"bot-{table['id']}-{index}",
                    "name": f"{names[index % len(names)]} Bot",
                    "bot": True,
                    "avatar": "",
                }
                table["updated_at"] = _now()
                return {"type": "game", "action": "bot", "table_id": table["id"], "state": self.public_state(table["id"])}
        return {"type": "game", "error": "Boş koltuk yok.", "_direct": True}

    def _reset_lobby(self, table: dict[str, Any]) -> None:
        kept = []
        for seat in table["players"]:
            if seat and not seat.get("bot"):
                kept.append(seat)
            else:
                kept.append(None)
        while len(kept) < table["seats"]:
            kept.append(None)
        table["players"] = kept[: table["seats"]]
        table["phase"] = "lobby"
        table["hands"] = {}
        table["secret"] = {}
        table["public"] = {}
        table["turn"] = 0
        table["log"] = []

    def _start(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        if self._seat_of(table, peer_id) < 0:
            return {"type": "game", "error": "Önce masaya oturun.", "_direct": True}
        filled = self._filled(table)
        if len(filled) < 2:
            return {"type": "game", "error": "En az iki oyuncu gerekli (bot ekleyebilirsiniz).", "_direct": True}
        if table["kind"] in {"okey", "okey101"}:
            self._deal_okey(table)
        elif table["kind"] == "pisti":
            self._deal_pisti(table)
        else:
            self._deal_tavla(table)
        table["phase"] = "play"
        table["updated_at"] = _now()
        table["log"] = ["El başladı."]
        self._bots_play(table)
        return {"type": "game", "action": "started", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _current_index(self, table: dict[str, Any]) -> int:
        seats = self._filled_indices(table)
        if not seats:
            return -1
        if table["turn"] in seats:
            return table["turn"]
        return seats[0]

    def _current_player(self, table: dict[str, Any]) -> dict[str, Any] | None:
        index = self._current_index(table)
        if index < 0:
            return None
        return table["players"][index]

    def _arm_deadline(self, table: dict[str, Any]) -> None:
        secs = int(table.get("turn_seconds") or 30)
        table["turn_seconds"] = secs
        table["turn_deadline"] = _now() + secs
        pub = table.setdefault("public", {})
        pub["turn_deadline"] = table["turn_deadline"]
        pub["turn_seconds"] = secs
        pub["deal_seq"] = int(table.get("deal_seq") or 0)

    def _enforce_deadline(self, table: dict[str, Any]) -> dict[str, Any] | None:
        """Süre dolduysa mevcut oyuncu için otomatik hamle yapıp yeni deadline ata."""
        if table["phase"] != "play" or table["kind"] not in {"okey", "okey101"}:
            return None
        deadline = float(table.get("turn_deadline") or 0)
        if deadline <= 0 or _now() < deadline:
            return None
        current = self._current_player(table)
        if not current:
            return None
        event = self._timeout_okey(table, current["id"])
        if event and not event.get("error") and table["phase"] == "play":
            self._bots_play(table)
        return event

    def _advance(self, table: dict[str, Any]) -> None:
        seats = self._filled_indices(table)
        if not seats:
            return
        current = self._current_index(table)
        pos = seats.index(current) if current in seats else 0
        # Saat yönünün tersi: bir önceki indeks (azalan)
        table["turn"] = seats[(pos - 1) % len(seats)]
        self._arm_deadline(table)

    def _prev_index(self, table: dict[str, Any]) -> int:
        """Sol komşu = bir önceki turda oynayan (advance sonrası current'ın saati yönünde komşusu)."""
        seats = self._filled_indices(table)
        current = self._current_index(table)
        pos = seats.index(current) if current in seats else 0
        # Saat yönünün tersine gidildiği için "solundaki" = bir sonraki seat (pos+1)
        return seats[(pos + 1) % len(seats)]

    def _deal_okey(self, table: dict[str, Any]) -> None:
        deck = _tile_deck()
        indicator = deck.pop()
        while indicator.get("joker"):
            deck.insert(0, indicator)
            indicator = deck.pop()
        okey_value = 1 if indicator["v"] == 13 else int(indicator["v"]) + 1
        okey_color = indicator["c"]
        okey = {"c": okey_color, "v": okey_value}
        for tile in deck:
            tile["is_okey"] = tile.get("joker") or (tile["c"] == okey_color and tile["v"] == okey_value)
        seats = self._filled_indices(table)
        starter = seats[0]
        base = 21 if table["kind"] == "okey101" else 14
        table["hands"] = {}
        racks: dict[str, list[str | None]] = {}
        for index in seats:
            count = base + (1 if index == starter else 0)
            pid = table["players"][index]["id"]
            table["hands"][pid] = [deck.pop() for _ in range(count)]
            if _uses_rack(table["kind"]):
                racks[pid] = _pack_rack(table["hands"][pid], RACK_SIZE)
        discards = {str(i): [] for i in range(table["seats"])}
        table["secret"] = {
            "stock": deck,
            "okey": okey,
            "indicator": indicator,
            "opened": {seat["id"]: [] for seat in self._filled(table)},
            "has_opened": {seat["id"]: False for seat in self._filled(table)},
            "racks": racks,
        }
        # Starter 15/22 taşla başlar → discard aşamasında
        turn_phase = "discard"
        table["public"] = {
            "indicator": indicator,
            "okey": okey,
            "discards": discards,
            "stock_left": len(deck),
            "turn_phase": turn_phase,
            "opens": [],
            "hand_counts": {seat["id"]: len(table["hands"][seat["id"]]) for seat in self._filled(table)},
        }
        table["turn"] = starter
        table["deal_seq"] = int(table.get("deal_seq") or 0) + 1
        # Klasik Okey: herkes 20 puanla başlar
        start = 20 if table["kind"] == "okey" else 0
        table["scores"] = {seat["id"]: start for seat in self._filled(table)}
        table["secret"]["indicator_shown"] = {seat["id"]: False for seat in self._filled(table)}
        self._arm_deadline(table)

    def _deal_pisti(self, table: dict[str, Any]) -> None:
        deck = _card_deck()
        floor = [deck.pop() for _ in range(4)]
        for card in floor[:3]:
            card["hidden"] = True
        floor[-1]["hidden"] = False
        table["hands"] = {}
        order = self._filled_indices(table)
        for index in order:
            seat = table["players"][index]
            table["hands"][seat["id"]] = [deck.pop() for _ in range(4)]
        table["secret"] = {
            "stock": deck,
            "taken": {seat["id"]: [] for seat in self._filled(table)},
            "pisti": {seat["id"]: 0 for seat in self._filled(table)},
        }
        table["public"] = {
            "floor": [{"id": c["id"], "s": c["s"], "r": c["r"], "hidden": c.get("hidden", False)} for c in floor],
            "stock_left": len(deck),
            "hand_counts": {seat["id"]: 4 for seat in self._filled(table)},
            "last_capture": "",
        }
        table["turn"] = order[0]
        table["scores"] = {seat["id"]: 0 for seat in self._filled(table)}

    def _deal_tavla(self, table: dict[str, Any]) -> None:
        # Index 0 = hane 1 ... 23 = hane 24. Negatif = beyaz, pozitif = siyah.
        board = [0] * 24
        board[0] = 2  # 1: +2 siyah
        board[5] = -5  # 6: -5 beyaz
        board[7] = -3  # 8: -3 beyaz
        board[11] = 5  # 12: +5 siyah
        board[12] = -5  # 13: -5 beyaz
        board[16] = 3  # 17: +3 siyah
        board[18] = 5  # 19: +5 siyah
        board[23] = -2  # 24: -2 beyaz
        filled = self._filled(table)
        white = filled[0]["id"]
        black = filled[1]["id"] if len(filled) > 1 else filled[0]["id"]
        table["secret"] = {"white": white, "black": black}
        table["public"] = {
            "board": board,
            "bar": {white: 0, black: 0},
            "off": {white: 0, black: 0},
            "dice": [],
            "moves_left": [],
            "white": white,
            "black": black,
            "turn_phase": "roll",
        }
        table["hands"] = {white: [], black: []}
        table["turn"] = self._seat_of(table, white)
        table["scores"] = {white: 0, black: 0}

    def _move(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        if table["phase"] != "play":
            return {"type": "game", "error": "El henüz başlamadı.", "_direct": True}
        current = self._current_player(table)
        if not current or current["id"] != peer_id:
            return {"type": "game", "error": "Sıra sizde değil.", "_direct": True}
        if table["kind"] in {"okey", "okey101"}:
            return self._move_okey(table, peer_id, payload)
        if table["kind"] == "pisti":
            return self._move_pisti(table, peer_id, payload)
        return self._move_tavla(table, peer_id, payload)

    def _sync_okey_public(self, table: dict[str, Any]) -> None:
        pub = table["public"]
        pub["stock_left"] = len(table["secret"].get("stock") or [])
        pub["hand_counts"] = {seat["id"]: len(table["hands"].get(seat["id"], [])) for seat in self._filled(table)}
        pub["turn_deadline"] = float(table.get("turn_deadline") or 0)
        pub["turn_seconds"] = int(table.get("turn_seconds") or 30)
        pub["deal_seq"] = int(table.get("deal_seq") or 0)
        opens = []
        for seat in self._filled(table):
            melds = table["secret"]["opened"].get(seat["id"]) or []
            if melds:
                opens.append({"player": seat["id"], "name": seat["name"], "melds": melds})
        pub["opens"] = opens

    def _move_okey(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        hand = table["hands"].setdefault(peer_id, [])
        step = str(payload.get("step") or "")
        pub = table["public"]
        secret = table["secret"]
        okey = secret["okey"]
        turn_phase = pub.get("turn_phase") or "draw"
        seat = self._seat_of(table, peer_id)

        if step == "arrange":
            by_id = {tile["id"]: tile for tile in hand}
            slots = payload.get("slots")
            if _uses_rack(table["kind"]) and isinstance(slots, list):
                rack: list[str | None] = []
                seen: set[str] = set()
                for item in slots[:RACK_SIZE]:
                    tid = item if isinstance(item, str) and item in by_id and item not in seen else None
                    if tid:
                        seen.add(tid)
                    rack.append(tid)
                while len(rack) < RACK_SIZE:
                    rack.append(None)
                for tile in hand:
                    if tile["id"] not in seen:
                        _place_tile_on_rack(rack, tile["id"])
                        seen.add(tile["id"])
                secret.setdefault("racks", {})[peer_id] = rack
                table["hands"][peer_id] = _rack_ids_to_hand(hand, rack)
            else:
                order = payload.get("order") or []
                arranged = [by_id[item] for item in order if item in by_id]
                for tile in hand:
                    if tile["id"] not in order:
                        arranged.append(tile)
                table["hands"][peer_id] = arranged
                if _uses_rack(table["kind"]):
                    secret.setdefault("racks", {})[peer_id] = _pack_rack(arranged, RACK_SIZE)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "auto_arrange":
            mode = str(payload.get("mode") or "series")
            arranged, rack = self._auto_arrange(hand, okey, mode=mode)
            table["hands"][peer_id] = arranged
            if _uses_rack(table["kind"]):
                secret.setdefault("racks", {})[peer_id] = rack
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "show_indicator":
            if table["kind"] != "okey":
                return {"type": "game", "error": "Yalnız klasik Okey.", "_direct": True}
            ind = secret.get("indicator") or pub.get("indicator")
            if not ind:
                return {"type": "game", "error": "Gösterge yok.", "_direct": True}
            if secret.setdefault("indicator_shown", {}).get(peer_id):
                return {"type": "game", "error": "Gösterge zaten gösterildi.", "_direct": True}
            twin = next(
                (
                    t
                    for t in hand
                    if (not t.get("joker"))
                    and t.get("c") == ind.get("c")
                    and t.get("v") == ind.get("v")
                ),
                None,
            )
            if not twin:
                return {"type": "game", "error": "Elde gösterge çifti yok.", "_direct": True}
            secret["indicator_shown"][peer_id] = True
            table["scores"][peer_id] = table["scores"].get(peer_id, 20) + 1
            table["log"].append((table["players"][seat]["name"] if seat >= 0 else "Oyuncu") + " gösterge gösterdi (+1).")
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step in {"draw_stock", "draw_deck"}:
            if turn_phase != "draw":
                return {"type": "game", "error": "Şimdi taş çekme sırası değil.", "_direct": True}
            stock = secret["stock"]
            if not stock:
                return {"type": "game", "error": "Deste bitti.", "_direct": True}
            drawn = stock.pop()
            hand.append(drawn)
            if _uses_rack(table["kind"]):
                rack = secret.setdefault("racks", {}).setdefault(peer_id, _pack_rack(hand, RACK_SIZE))
                _place_tile_on_rack(rack, drawn["id"])
            pub["turn_phase"] = "discard"
            self._sync_okey_public(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "draw_discard":
            if turn_phase != "draw":
                return {"type": "game", "error": "Şimdi taş çekme sırası değil.", "_direct": True}
            left = self._prev_index(table)
            pile = pub.setdefault("discards", {}).setdefault(str(left), [])
            if not pile:
                return {"type": "game", "error": "Solda alınacak taş yok.", "_direct": True}
            top = pile[-1]
            # 101: açmadan önce yandan taş yalnızca el açabileceksek alınır
            if table["kind"] == "okey101" and not secret["has_opened"].get(peer_id):
                trial_hand = hand + [top]
                trial_rack = list(secret.get("racks", {}).get(peer_id) or _pack_rack(hand, RACK_SIZE))
                while len(trial_rack) < RACK_SIZE:
                    trial_rack.append(None)
                by_id = {t["id"]: t for t in trial_hand}
                placed = False
                for i, tid in enumerate(trial_rack):
                    if tid is None:
                        trial_rack[i] = top["id"]
                        placed = True
                        break
                if not placed:
                    trial_rack[0] = top["id"]
                trial_tiles = [by_id.get(tid) if tid else None for tid in trial_rack]
                preview = _score_rack_melds(trial_tiles, okey)
                if not preview.get("ready"):
                    # Alternatif: el açılış araması
                    if not _find_opening(trial_hand, okey):
                        return {
                            "type": "game",
                            "error": "Yandan taşı ancak el açabilecekken alabilirsiniz.",
                            "_direct": True,
                        }
            drawn = pile.pop()
            hand.append(drawn)
            if _uses_rack(table["kind"]):
                rack = secret.setdefault("racks", {}).setdefault(peer_id, _pack_rack(hand, RACK_SIZE))
                _place_tile_on_rack(rack, drawn["id"])
            pub["turn_phase"] = "discard"
            self._sync_okey_public(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "open":
            if table["kind"] != "okey101":
                return {"type": "game", "error": "Açılış yalnız 101 Okey'de.", "_direct": True}
            if secret["has_opened"].get(peer_id):
                return {"type": "game", "error": "Zaten açtınız.", "_direct": True}
            rack_ids = secret.get("racks", {}).get(peer_id)
            opening = None
            if rack_ids and len(rack_ids) == RACK_SIZE:
                by_id = {t["id"]: t for t in hand}
                rack_tiles = [by_id.get(tid) if tid else None for tid in rack_ids]
                opening = _find_opening_from_rack(rack_tiles, okey)
            if not opening:
                opening = _find_opening(hand, okey)
            if not opening:
                return {"type": "game", "error": "En az 101 puanlık per veya 5 çift gerekli.", "_direct": True}
            used_ids = {t["id"] for g in opening for t in g}
            # opening normalize id'leri kaybetmiş olabilir — orijinal elden eşle
            take: list[dict[str, Any]] = []
            remain = []
            matched = set()
            for tile in hand:
                key = (tile.get("joker"), tile.get("c"), tile.get("v"), tile.get("id"))
                # id bazlı: opening tiles may be normalized copies with same id
                found = False
                for group in opening:
                    for nt in group:
                        if nt.get("id") == tile["id"] and tile["id"] not in matched:
                            take.append(tile)
                            matched.add(tile["id"])
                            found = True
                            break
                    if found:
                        break
                if not found:
                    remain.append(tile)
            if len(matched) < 3:
                return {"type": "game", "error": "Geçerli açılış bulunamadı.", "_direct": True}
            secret["opened"][peer_id] = [[dict(t) for t in g] for g in opening]
            secret["has_opened"][peer_id] = True
            table["hands"][peer_id] = remain
            if _uses_rack(table["kind"]):
                # Açılan taşları yuvalarından çıkar; kalanların yerini koru
                old_rack = list(secret.get("racks", {}).get(peer_id) or _pack_rack(hand, RACK_SIZE))
                new_rack = [(tid if tid and tid not in matched else None) for tid in old_rack]
                while len(new_rack) < RACK_SIZE:
                    new_rack.append(None)
                for tile in remain:
                    if tile["id"] not in {t for t in new_rack if t}:
                        _place_tile_on_rack(new_rack, tile["id"])
                secret.setdefault("racks", {})[peer_id] = new_rack[:RACK_SIZE]
            table["log"].append((table["players"][seat]["name"] if seat >= 0 else "Oyuncu") + " el açtı.")
            self._sync_okey_public(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "add_to_open":
            if table["kind"] != "okey101" or not secret["has_opened"].get(peer_id):
                return {"type": "game", "error": "Önce elinizi açmalısınız.", "_direct": True}
            tile_id = str(payload.get("tile_id") or "")
            meld_ref = payload.get("meld") or {}
            owner = str(meld_ref.get("player") or "")
            meld_index = int(meld_ref.get("index", -1))
            tile = next((t for t in hand if t["id"] == tile_id), None)
            if not tile or owner not in secret["opened"] or meld_index < 0:
                return {"type": "game", "error": "Geçersiz işlek.", "_direct": True}
            melds = secret["opened"][owner]
            if meld_index >= len(melds):
                return {"type": "game", "error": "Per bulunamadı.", "_direct": True}
            base = list(melds[meld_index])
            trial = [_normalize_tile(dict(t), okey) for t in base] + [_normalize_tile(dict(tile), okey)]
            if not _is_meld(trial):
                return {"type": "game", "error": "Bu per'e eklenemez.", "_direct": True}
            hand.remove(tile)
            if _uses_rack(table["kind"]):
                rack = secret.setdefault("racks", {}).setdefault(peer_id, _pack_rack(hand + [tile], RACK_SIZE))
                _remove_tile_from_rack(rack, tile["id"])
            melds[meld_index] = base + [dict(tile)]
            self._sync_okey_public(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "discard":
            if turn_phase != "discard":
                return {"type": "game", "error": "Önce taş çekin.", "_direct": True}
            tile_id = str(payload.get("tile_id") or "")
            match = next((tile for tile in hand if tile["id"] == tile_id), None)
            if not match:
                return {"type": "game", "error": "Taş elde yok.", "_direct": True}
            hand.remove(match)
            if _uses_rack(table["kind"]):
                rack = secret.setdefault("racks", {}).setdefault(peer_id, _pack_rack(hand + [match], RACK_SIZE))
                _remove_tile_from_rack(rack, match["id"])
            pub.setdefault("discards", {}).setdefault(str(seat), []).append(match)
            # Bitme kontrolü: elde kalan taşlar geçerli perler mi?
            finish = False
            if table["kind"] == "okey":
                finish = _hand_can_finish_okey(hand, okey)
                if finish:
                    secret["finish_pairs"] = _hand_is_pairs_finish(hand, okey)
                    secret["finish_okey_discard"] = bool(match.get("is_okey") or match.get("joker") or _is_real_okey(match, okey))
            else:
                # 101: açmış ve el boş veya kalanlar geçerli / işlenebilir — basit: el boş
                finish = secret["has_opened"].get(peer_id) and (len(hand) == 0 or _hand_can_finish_okey(hand, okey))
            if finish or (table["kind"] == "okey101" and secret["has_opened"].get(peer_id) and len(hand) == 0):
                self._finish_okey(table, peer_id)
            else:
                self._advance(table)
                pub["turn_phase"] = "draw"
            self._sync_okey_public(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "finish":
            # Oyuncu bitirdiğini iddia eder (discard sonrası veya çekmeden 15. taşla)
            if table["kind"] == "okey":
                if turn_phase == "discard" and len(hand) >= 15:
                    tile_id = str(payload.get("tile_id") or "")
                    match = next((t for t in hand if t["id"] == tile_id), None) if tile_id else None
                    if not match:
                        # tile_id yoksa: atılınca 14'ü bitiren taşı bul
                        for cand in list(hand):
                            remain = [t for t in hand if t["id"] != cand["id"]]
                            if _hand_can_finish_okey(remain, okey):
                                match = cand
                                break
                    if not match:
                        return {
                            "type": "game",
                            "error": "Bitiremezsiniz: 15 taştan birini atınca kalan 14 geçerli per / 7 çift olmalı.",
                            "_direct": True,
                        }
                    check_hand = [t for t in hand if t["id"] != match["id"]]
                    if not _hand_can_finish_okey(check_hand, okey):
                        return {
                            "type": "game",
                            "error": "Geçersiz el: kalan taşlar 3'lü/4'lü seri-grup veya 7 çift değil (12-13-1 seri geçerli).",
                            "_direct": True,
                        }
                    hand.remove(match)
                    rack = secret.setdefault("racks", {}).setdefault(peer_id, _pack_rack(hand + [match], RACK_SIZE))
                    _remove_tile_from_rack(rack, match["id"])
                    secret["finish_pairs"] = _hand_is_pairs_finish(check_hand, okey)
                    secret["finish_okey_discard"] = bool(
                        match.get("is_okey") or match.get("joker") or _is_real_okey(match, okey)
                    )
                    pub.setdefault("discards", {}).setdefault(str(seat), []).append(match)
                    self._finish_okey(table, peer_id)
                    self._sync_okey_public(table)
                    table["updated_at"] = _now()
                    return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
                if _hand_can_finish_okey(hand, okey):
                    self._finish_okey(table, peer_id)
                    self._sync_okey_public(table)
                    table["updated_at"] = _now()
                    return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
                return {
                    "type": "game",
                    "error": "Geçersiz el: önce taş çekin; 14 taş geçerli per veya 7 çift olmalı.",
                    "_direct": True,
                }
            # 101
            if not secret["has_opened"].get(peer_id):
                return {"type": "game", "error": "Önce el açın.", "_direct": True}
            if len(hand) > 0 and not _hand_can_finish_okey(hand, okey):
                return {"type": "game", "error": "El bitmedi.", "_direct": True}
            self._finish_okey(table, peer_id)
            self._sync_okey_public(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        return {"type": "game", "error": "Geçersiz okey hamlesi.", "_direct": True}

    def _auto_arrange(
        self, hand: list[dict[str, Any]], okey: dict[str, Any], mode: str = "series"
    ) -> tuple[list[dict[str, Any]], list[str | None]]:
        if mode == "pairs":
            groups = self._group_pairs(hand, okey)
        else:
            groups = self._group_series(hand, okey)
        rack = _empty_rack(RACK_SIZE)
        cursor = 0
        arranged: list[dict[str, Any]] = []
        for gi, group in enumerate(groups):
            if not group:
                continue
            if gi > 0 and cursor < RACK_SIZE:
                cursor += 1  # perler arası 1 boş yuva
            # Satır taşması: üst satır (0..14) dolmadan alta geç
            if cursor < RACK_COLS and cursor + len(group) > RACK_COLS:
                cursor = RACK_COLS
            for tile in group:
                if cursor >= RACK_SIZE:
                    _place_tile_on_rack(rack, tile["id"])
                else:
                    rack[cursor] = tile["id"]
                    cursor += 1
                arranged.append(tile)
        return arranged, rack

    def _group_pairs(self, hand: list[dict[str, Any]], okey: dict[str, Any]) -> list[list[dict[str, Any]]]:
        remaining = list(hand)
        groups: list[list[dict[str, Any]]] = []
        used: set[str] = set()
        # Önce normal eşler
        for i, a in enumerate(remaining):
            if a["id"] in used or a.get("joker") or _is_real_okey(a, okey):
                continue
            for b in remaining[i + 1 :]:
                if b["id"] in used:
                    continue
                if b.get("joker") or _is_real_okey(b, okey):
                    continue
                if a.get("c") == b.get("c") and a.get("v") == b.get("v"):
                    groups.append([a, b])
                    used.add(a["id"])
                    used.add(b["id"])
                    break
        wilds = [t for t in remaining if t["id"] not in used and (t.get("joker") or _is_real_okey(t, okey))]
        singles = [t for t in remaining if t["id"] not in used and t not in wilds]
        while singles and wilds:
            groups.append([singles.pop(0), wilds.pop(0)])
        while len(wilds) >= 2:
            groups.append([wilds.pop(0), wilds.pop(0)])
        for tile in singles + wilds:
            groups.append([tile])
        return groups

    def _group_series(self, hand: list[dict[str, Any]], okey: dict[str, Any]) -> list[list[dict[str, Any]]]:
        remaining = list(hand)
        groups: list[list[dict[str, Any]]] = []
        wilds = [t for t in remaining if t.get("joker") or _is_real_okey(t, okey)]
        normals = [t for t in remaining if t not in wilds]

        def take(ids: set[str]) -> None:
            nonlocal normals, wilds
            normals = [t for t in normals if t["id"] not in ids]
            wilds = [t for t in wilds if t["id"] not in ids]

        # Setler: aynı sayı, farklı renk
        by_val: dict[int, list[dict[str, Any]]] = {}
        for tile in normals:
            by_val.setdefault(int(tile["v"]), []).append(tile)
        for value, tiles in list(by_val.items()):
            colors: dict[str, dict[str, Any]] = {}
            for tile in tiles:
                colors.setdefault(str(tile["c"]), tile)
            uniq = list(colors.values())
            while len(uniq) + len(wilds) >= 3 and len(uniq) >= 2:
                need = max(0, 3 - len(uniq[:3]))
                if need > len(wilds):
                    break
                pick = uniq[: min(4, len(uniq))]
                used_w = [wilds.pop(0) for _ in range(max(0, 3 - len(pick)))]
                group = pick[:3] + used_w if len(pick) < 3 else pick[:4]
                if len(group) < 3:
                    break
                groups.append(group)
                take({t["id"] for t in group})
                uniq = [t for t in uniq if t["id"] not in {g["id"] for g in group}]

        # Seriler: renk bazlı ardışık (+ 12-13-1 wrap)
        by_color: dict[str, list[dict[str, Any]]] = {}
        for tile in normals:
            by_color.setdefault(str(tile["c"]), []).append(tile)
        for color, tiles in by_color.items():
            tiles = sorted(tiles, key=lambda t: int(t["v"]))
            run: list[dict[str, Any]] = []
            for tile in tiles:
                if not run or int(tile["v"]) == int(run[-1]["v"]) + 1:
                    run.append(tile)
                elif int(tile["v"]) == int(run[-1]["v"]):
                    continue
                else:
                    if len(run) >= 3:
                        groups.append(list(run))
                        take({t["id"] for t in run})
                    run = [tile]
            if len(run) >= 3:
                groups.append(list(run))
                take({t["id"] for t in run})
            # 12-13-1: aynı renkte kalanlardan wrap dene
            left = [t for t in normals if str(t["c"]) == color]
            have = {int(t["v"]): t for t in left}
            if 12 in have and 13 in have and 1 in have:
                wrap = [have[12], have[13], have[1]]
                groups.append(wrap)
                take({t["id"] for t in wrap})

        leftovers = sorted(
            normals + wilds,
            key=lambda t: (0 if t.get("joker") or t.get("is_okey") else 1, str(t.get("c") or ""), int(t.get("v") or 0)),
        )
        for tile in leftovers:
            groups.append([tile])
        return groups

    def _finish_okey(self, table: dict[str, Any], winner_id: str) -> None:
        okey = table["secret"]["okey"]
        table["phase"] = "ended"
        name = next((p["name"] for p in table["players"] if p and p["id"] == winner_id), "Oyuncu")
        pairs = bool(table["secret"].get("finish_pairs"))
        okey_discard = bool(table["secret"].get("finish_okey_discard"))
        note = name + " bitirdi!"
        bonus = 1
        if pairs:
            note = name + " çifte bitti!"
            bonus += 1
        if okey_discard:
            note = name + " okey atarak bitti!"
            bonus += 1
        table["log"].append(note)
        if table["kind"] == "okey101":
            for seat in self._filled(table):
                pid = seat["id"]
                if pid == winner_id:
                    table["scores"][pid] = table["scores"].get(pid, 0)
                    continue
                pen = 0
                for tile in table["hands"].get(pid, []):
                    if tile.get("joker") or _is_real_okey(tile, okey):
                        pen += 101
                    else:
                        pen += int(tile.get("v") or 0)
                table["scores"][pid] = table["scores"].get(pid, 0) + pen
            table["scores"][winner_id] = table["scores"].get(winner_id, 0)
        else:
            # 20 puan sistemi: normal 2, okey veya çift 4, ikisi birden 8
            if pairs and okey_discard:
                penalty = 8
            elif pairs or okey_discard:
                penalty = 4
            else:
                penalty = 2
            for seat in self._filled(table):
                pid = seat["id"]
                if pid == winner_id:
                    continue
                table["scores"][pid] = table["scores"].get(pid, 20) - penalty
            table["log"].append("Rakiplerden " + str(penalty) + " puan düşüldü.")

    def _move_pisti(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        hand = table["hands"].setdefault(peer_id, [])
        card_id = str(payload.get("card_id") or "")
        card = next((item for item in hand if item["id"] == card_id), None)
        if not card:
            return {"type": "game", "error": "Kart elde yok.", "_direct": True}
        hand.remove(card)
        floor = table["public"].setdefault("floor", [])
        top = next((item for item in reversed(floor) if not item.get("hidden")), None)
        visible_before = [item for item in floor if not item.get("hidden")]
        captured = False
        pisti = False
        jack_pisti = False
        if top and (top["r"] == card["r"] or card["r"] == 11):
            taken = list(floor) + [card]
            table["secret"]["taken"].setdefault(peer_id, []).extend(taken)
            if len(visible_before) == 1:
                if card["r"] == 11 and top["r"] != 11:
                    # Vale ile tek kart alma: Vale pişti +20 (vale ile aynı vale alma da pişti)
                    jack_pisti = True
                    bonus = 20
                elif card["r"] == top["r"]:
                    pisti = True
                    bonus = 20 if card["r"] == 11 else 10
                else:
                    bonus = 0
                if bonus:
                    table["secret"]["pisti"][peer_id] = table["secret"]["pisti"].get(peer_id, 0) + bonus
                    table["log"].append("Pişti!" if bonus == 10 else "Vale Pişti!")
                    table["public"]["last_capture"] = "jack_pisti" if bonus == 20 else "pisti"
            table["public"]["floor"] = []
            captured = True
        else:
            card = dict(card)
            card["hidden"] = False
            floor.append(card)
            table["public"]["floor"] = floor
            table["public"]["last_capture"] = ""

        # Kartlar bittiğinde yeniden dağıt veya bitir
        if not any(table["hands"].get(seat["id"]) for seat in self._filled(table)):
            stock = table["secret"]["stock"]
            players = self._filled(table)
            if len(stock) >= 4 * len(players):
                for seat in players:
                    table["hands"][seat["id"]] = [stock.pop() for _ in range(4)]
                table["public"]["stock_left"] = len(stock)
            else:
                # Kalan yerdeki kartlar son alan oyuncuya
                if floor and captured:
                    pass
                elif floor:
                    last = table["public"].get("last_taker") or peer_id
                    table["secret"]["taken"].setdefault(last, []).extend(floor)
                    table["public"]["floor"] = []
                self._score_pisti(table)
                table["phase"] = "ended"
                table["log"].append("El bitti.")
                table["updated_at"] = _now()
                return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if captured:
            table["public"]["last_taker"] = peer_id
        if not captured:
            self._advance(table)
        table["public"]["hand_counts"] = {seat["id"]: len(table["hands"].get(seat["id"], [])) for seat in self._filled(table)}
        table["public"]["stock_left"] = len(table["secret"]["stock"])
        table["updated_at"] = _now()
        return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _score_pisti(self, table: dict[str, Any]) -> None:
        card_counts = {}
        for seat in self._filled(table):
            pid = seat["id"]
            cards = table["secret"]["taken"].get(pid, [])
            score = table["secret"]["pisti"].get(pid, 0)
            score += sum(1 for card in cards if card["r"] == 1)  # As
            score += sum(1 for card in cards if card["r"] == 11)  # Vale
            score += sum(3 for card in cards if card["s"] == "D" and card["r"] == 10)  # Karo 10
            score += sum(2 for card in cards if card["s"] == "C" and card["r"] == 2)  # Sinek 2
            table["scores"][pid] = score
            card_counts[pid] = len(cards)
        if card_counts:
            best = max(card_counts.values())
            winners = [pid for pid, n in card_counts.items() if n == best]
            if len(winners) == 1:
                table["scores"][winners[0]] = table["scores"].get(winners[0], 0) + 3

    def _tavla_home_range(self, is_white: bool) -> range:
        return range(0, 6) if is_white else range(18, 24)

    def _tavla_can_bear_off(self, board: list[int], is_white: bool) -> bool:
        home = self._tavla_home_range(is_white)
        for i, n in enumerate(board):
            if is_white and n < 0 and i not in home:
                return False
            if (not is_white) and n > 0 and i not in home:
                return False
        return True

    def _tavla_entry(self, is_white: bool, die: int) -> int:
        # Beyaz 24→1: bar girişi rakip evi 19-24 → index 24-die
        # Siyah 1→24: bar girişi 1-6 → index die-1
        if is_white:
            return 24 - die
        return die - 1

    def _move_tavla(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        step = str(payload.get("step") or "")
        pub = table["public"]
        secret = table["secret"]
        white = secret["white"]
        is_white = peer_id == white
        board = pub["board"]
        bar = pub["bar"]
        off = pub["off"]

        if step == "roll":
            if pub.get("moves_left"):
                return {"type": "game", "error": "Önce hamleleri bitirin.", "_direct": True}
            a, b = random.randint(1, 6), random.randint(1, 6)
            dice = [a, b] if a != b else [a, a, a, a]
            pub["dice"] = [a, b]
            pub["moves_left"] = dice[:]
            pub["turn_phase"] = "play"
            # Bar'dan giriş zorunlu; mümkün hamle yoksa tur geç
            if bar.get(peer_id, 0) > 0:
                entries = self._tavla_legal_from_bar(board, bar, peer_id, is_white, dice)
                if not entries:
                    pub["moves_left"] = []
                    pub["dice"] = []
                    pub["turn_phase"] = "roll"
                    self._advance(table)
                    table["log"].append("Bar'dan giriş yok, sıra geçti.")
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        if step == "play":
            moves = list(pub.get("moves_left") or [])
            if not moves:
                return {"type": "game", "error": "Önce zar atın.", "_direct": True}
            frm = int(payload.get("from", -1))
            to = int(payload.get("to", -1))

            if bar.get(peer_id, 0) > 0:
                # from = -1 bar
                die = None
                entry = to
                for d in moves:
                    if self._tavla_entry(is_white, d) == entry:
                        die = d
                        break
                if die is None:
                    return {"type": "game", "error": "Geçersiz giriş.", "_direct": True}
                target = board[entry]
                if (is_white and target > 1) or ((not is_white) and target < -1):
                    return {"type": "game", "error": "Giriş kapalı.", "_direct": True}
                if is_white and target == 1:
                    board[entry] = -1
                    bar[secret["black"]] = bar.get(secret["black"], 0) + 1
                elif (not is_white) and target == -1:
                    board[entry] = 1
                    bar[white] = bar.get(white, 0) + 1
                else:
                    board[entry] = board[entry] + (-1 if is_white else 1)
                bar[peer_id] -= 1
                moves.remove(die)
            else:
                # Bearing off: to == -1 or to == 24/-1 sentinel → use to= -2 for off? Use to=99 for off
                if to >= 100 or to == -2:
                    if not self._tavla_can_bear_off(board, is_white):
                        return {"type": "game", "error": "Önce tüm pulları eve toplayın.", "_direct": True}
                    stack = board[frm] if 0 <= frm <= 23 else 0
                    if (is_white and stack >= 0) or ((not is_white) and stack <= 0):
                        return {"type": "game", "error": "O nokta size ait değil.", "_direct": True}
                    distance = (frm + 1) if is_white else (24 - frm)
                    die = None
                    if distance in moves:
                        die = distance
                    else:
                        # Exact gerekmez: daha büyük zar ile en uzak pul
                        larger = [d for d in moves if d > distance]
                        if larger and self._is_farthest_home(board, frm, is_white):
                            die = min(larger)
                    if die is None:
                        return {"type": "game", "error": "Geçersiz toplama.", "_direct": True}
                    if is_white:
                        board[frm] = stack + 1
                    else:
                        board[frm] = stack - 1
                    off[peer_id] = off.get(peer_id, 0) + 1
                    moves.remove(die)
                else:
                    if not (0 <= frm <= 23 and 0 <= to <= 23):
                        return {"type": "game", "error": "Geçersiz hane.", "_direct": True}
                    distance = (frm - to) if is_white else (to - frm)
                    if distance not in moves:
                        return {"type": "game", "error": "Geçersiz zar.", "_direct": True}
                    stack = board[frm]
                    if (is_white and stack >= 0) or ((not is_white) and stack <= 0):
                        return {"type": "game", "error": "O nokta size ait değil.", "_direct": True}
                    target = board[to]
                    if (is_white and target > 1) or ((not is_white) and target < -1):
                        return {"type": "game", "error": "Hedef kapalı.", "_direct": True}
                    if is_white:
                        board[frm] = stack + 1
                        if target == 1:
                            board[to] = -1
                            bar[secret["black"]] = bar.get(secret["black"], 0) + 1
                        else:
                            board[to] = target - 1
                    else:
                        board[frm] = stack - 1
                        if target == -1:
                            board[to] = 1
                            bar[white] = bar.get(white, 0) + 1
                        else:
                            board[to] = target + 1
                    moves.remove(distance)

            pub["moves_left"] = moves
            pub["bar"] = bar
            pub["off"] = off
            pub["board"] = board
            if not moves:
                pub["dice"] = []
                pub["turn_phase"] = "roll"
                self._advance(table)
            if off.get(peer_id, 0) >= 15:
                table["phase"] = "ended"
                table["log"].append("Oyun bitti.")
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

        return {"type": "game", "error": "Geçersiz tavla hamlesi.", "_direct": True}

    def _is_farthest_home(self, board: list[int], frm: int, is_white: bool) -> bool:
        home = list(self._tavla_home_range(is_white))
        occupied = []
        for i in home:
            n = board[i]
            if is_white and n < 0:
                occupied.append(i)
            if (not is_white) and n > 0:
                occupied.append(i)
        if not occupied:
            return False
        return frm == (max(occupied) if is_white else min(occupied))

    def _tavla_legal_from_bar(self, board: list[int], bar: dict, peer_id: str, is_white: bool, moves: list[int]) -> list[int]:
        legal = []
        for d in moves:
            entry = self._tavla_entry(is_white, d)
            target = board[entry]
            if (is_white and target <= 1) or ((not is_white) and target >= -1):
                legal.append(entry)
        return legal

    def _tavla_legal_targets(self, table: dict[str, Any], peer_id: str, frm: int) -> list[int]:
        pub = table["public"]
        is_white = peer_id == pub["white"]
        board = pub["board"]
        bar = pub["bar"]
        moves = pub.get("moves_left") or []
        if not moves:
            return []
        if bar.get(peer_id, 0) > 0:
            return self._tavla_legal_from_bar(board, bar, peer_id, is_white, moves)
        targets = []
        if frm < 0 or frm > 23:
            return []
        stack = board[frm]
        if (is_white and stack >= 0) or ((not is_white) and stack <= 0):
            return []
        for d in moves:
            to = frm - d if is_white else frm + d
            if 0 <= to <= 23:
                target = board[to]
                if (is_white and target <= 1) or ((not is_white) and target >= -1):
                    targets.append(to)
            elif self._tavla_can_bear_off(board, is_white):
                distance = (frm + 1) if is_white else (24 - frm)
                if d == distance or (d > distance and self._is_farthest_home(board, frm, is_white)):
                    targets.append(100)  # bear off sentinel
        return targets

    def _bots_play(self, table: dict[str, Any]) -> None:
        guard = 0
        while table["phase"] == "play" and guard < 48:
            guard += 1
            current = self._current_player(table)
            if not current or not current.get("bot"):
                return
            if self.bot_delay > 0:
                time.sleep(self.bot_delay)
            if table["kind"] in {"okey", "okey101"}:
                self._bot_okey(table, current["id"])
            elif table["kind"] == "pisti":
                self._bot_pisti(table, current["id"])
            else:
                self._bot_tavla(table, current["id"])

    def _bot_tile_useful(self, hand: list[dict[str, Any]], tile: dict[str, Any], okey: dict[str, Any]) -> bool:
        trial = hand + [tile]
        # 101: yandan taş el açmayı mümkün kılıyorsa al
        if _find_opening(trial, okey):
            return True
        packed = _empty_rack(RACK_SIZE)
        for i, t in enumerate(trial[:RACK_SIZE]):
            packed[i] = t
        if _score_rack_melds(packed, okey).get("ready"):
            return True
        before = len(self._group_series(hand, okey))
        after = len(self._group_series(trial, okey))
        if after < before:
            return True
        for other in hand:
            if other.get("joker") or tile.get("joker") or _is_real_okey(other, okey) or _is_real_okey(tile, okey):
                return True
            if other.get("c") == tile.get("c") and abs(int(other.get("v") or 0) - int(tile.get("v") or 0)) <= 1:
                return True
            if other.get("v") == tile.get("v") and other.get("c") != tile.get("c"):
                return True
        return False

    def _timeout(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        """Tur süresi bitince otomatik çek/at — oyun donmasın."""
        if table["phase"] != "play":
            return {"type": "game", "error": "El devam etmiyor.", "_direct": True}
        current = self._current_player(table)
        if not current:
            return {"type": "game", "error": "Sıra yok.", "_direct": True}
        if table["kind"] not in {"okey", "okey101"}:
            return {"type": "game", "error": "Zaman aşımı bu oyunda yok.", "_direct": True}
        deadline = float(table.get("turn_deadline") or 0)
        # Süre dolduysa sıradaki oyuncu (bot dahil) otomatik oynar — istemci dürtmesi
        if deadline > 0 and _now() >= deadline - 0.05:
            return self._timeout_okey(table, current["id"])
        if current["id"] != peer_id:
            return {"type": "game", "error": "Sıra sizde değil.", "_direct": True}
        return self._timeout_okey(table, peer_id)

    def _worst_discard_tile(self, hand: list[dict[str, Any]], okey: dict[str, Any]) -> dict[str, Any]:
        groups = self._group_series(hand, okey)
        singles = [
            g[0]
            for g in groups
            if len(g) == 1 and not (g[0].get("joker") or _is_real_okey(g[0], okey))
        ]
        if singles:
            return max(singles, key=lambda t: int(t.get("v") or 0))
        normals = [t for t in hand if not (t.get("joker") or _is_real_okey(t, okey))]
        if normals:
            return max(normals, key=lambda t: int(t.get("v") or 0))
        return hand[-1]

    def _timeout_okey(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        pub = table["public"]
        hand = table["hands"].setdefault(peer_id, [])
        okey = table["secret"]["okey"]
        phase = pub.get("turn_phase") or "draw"
        if phase == "draw":
            drawn = self._move_okey(table, peer_id, {"step": "draw_stock"})
            if drawn.get("error"):
                # Deste bittiyse yandan dene
                drawn = self._move_okey(table, peer_id, {"step": "draw_discard"})
                if drawn.get("error"):
                    return drawn
            hand = table["hands"].get(peer_id) or []
            if not hand:
                return drawn
            tile = self._worst_discard_tile(hand, okey)
            return self._move_okey(table, peer_id, {"step": "discard", "tile_id": tile["id"]})
        if phase == "discard" and hand:
            # Bitirme mümkünse bitir
            for tile in list(hand):
                remain = [t for t in hand if t["id"] != tile["id"]]
                if table["kind"] == "okey" and _hand_can_finish_okey(remain, okey):
                    return self._move_okey(table, peer_id, {"step": "finish", "tile_id": tile["id"]})
            tile = self._worst_discard_tile(hand, okey)
            return self._move_okey(table, peer_id, {"step": "discard", "tile_id": tile["id"]})
        return {"type": "game", "error": "Zaman aşımı uygulanamadı.", "_direct": True}

    def _bot_try_attach(self, table: dict[str, Any], peer_id: str) -> bool:
        """Açılmış 101 elinde işlek taş ekle."""
        if table["kind"] != "okey101":
            return False
        secret = table["secret"]
        if not secret["has_opened"].get(peer_id):
            return False
        hand = table["hands"].get(peer_id) or []
        okey = secret["okey"]
        attached = False
        for owner, melds in list(secret.get("opened", {}).items()):
            for idx, meld in enumerate(list(melds)):
                for tile in list(hand):
                    trial = list(meld) + [_normalize_tile(tile, okey)]
                    if _is_meld(trial):
                        result = self._move_okey(
                            table,
                            peer_id,
                            {
                                "step": "add_to_open",
                                "tile_id": tile["id"],
                                "meld": {"player": owner, "index": idx},
                            },
                        )
                        if result and not result.get("error"):
                            attached = True
                            hand = table["hands"].get(peer_id) or []
                            melds = secret["opened"].get(owner) or melds
        return attached

    def _bot_okey(self, table: dict[str, Any], peer_id: str) -> None:
        pub = table["public"]
        hand = table["hands"].setdefault(peer_id, [])
        okey = table["secret"]["okey"]
        secret = table["secret"]
        if pub.get("turn_phase") == "draw":
            left = self._prev_index(table)
            pile = pub.get("discards", {}).get(str(left)) or []
            top = pile[-1] if pile else None
            took = False
            if top and self._bot_tile_useful(hand, top, okey):
                result = self._move_okey(table, peer_id, {"step": "draw_discard"})
                took = bool(result) and not result.get("error")
            if not took:
                self._move_okey(table, peer_id, {"step": "draw_stock"})
        if table["phase"] != "play" or self._current_player(table) is None or self._current_player(table)["id"] != peer_id:
            return
        hand = table["hands"].get(peer_id) or []
        # 101: perleri diziip 101/5 çift tamamsa aç
        if table["kind"] == "okey101" and not secret["has_opened"].get(peer_id):
            self._move_okey(table, peer_id, {"step": "auto_arrange", "mode": "series"})
            hand = table["hands"].get(peer_id) or []
            rack_ids = secret.get("racks", {}).get(peer_id)
            by_id = {t["id"]: t for t in hand}
            rack_tiles = [by_id.get(tid) if tid else None for tid in (rack_ids or [])]
            preview = _score_rack_melds(rack_tiles, okey) if len(rack_tiles) == RACK_SIZE else _quick_opening_preview(hand, okey)
            if preview.get("ready"):
                self._move_okey(table, peer_id, {"step": "open"})
            elif preview.get("pairs", 0) >= 3:
                self._move_okey(table, peer_id, {"step": "auto_arrange", "mode": "pairs"})
                self._move_okey(table, peer_id, {"step": "open"})
        if table["phase"] != "play":
            return
        if table["kind"] == "okey101" and secret["has_opened"].get(peer_id):
            self._bot_try_attach(table, peer_id)
        if table["phase"] != "play":
            return
        hand = table["hands"].get(peer_id) or []
        if pub.get("turn_phase") == "discard" and hand:
            for tile in list(hand):
                remain = [t for t in hand if t["id"] != tile["id"]]
                if table["kind"] == "okey" and _hand_can_finish_okey(remain, okey):
                    self._move_okey(table, peer_id, {"step": "finish", "tile_id": tile["id"]})
                    return
                if (
                    table["kind"] == "okey101"
                    and secret["has_opened"].get(peer_id)
                    and (len(remain) == 0 or _hand_can_finish_okey(remain, okey))
                ):
                    self._move_okey(table, peer_id, {"step": "discard", "tile_id": tile["id"]})
                    return
            choice = self._worst_discard_tile(hand, okey)
            self._move_okey(table, peer_id, {"step": "discard", "tile_id": choice["id"]})

    def _bot_pisti(self, table: dict[str, Any], peer_id: str) -> None:
        hand = table["hands"].get(peer_id) or []
        if not hand:
            return
        floor = table["public"].get("floor") or []
        top = next((item for item in reversed(floor) if not item.get("hidden")), None)
        choice = hand[0]
        if top:
            for card in hand:
                if card["r"] == top["r"] or card["r"] == 11:
                    choice = card
                    break
        self._move_pisti(table, peer_id, {"card_id": choice["id"]})

    def _bot_tavla(self, table: dict[str, Any], peer_id: str) -> None:
        pub = table["public"]
        if not pub.get("moves_left"):
            self._move_tavla(table, peer_id, {"step": "roll"})
        moves = list(pub.get("moves_left") or [])
        if not moves:
            return
        is_white = peer_id == pub["white"]
        board = pub["board"]
        bar = pub["bar"]
        played = False
        if bar.get(peer_id, 0) > 0:
            for entry in self._tavla_legal_from_bar(board, bar, peer_id, is_white, moves):
                result = self._move_tavla(table, peer_id, {"step": "play", "from": -1, "to": entry})
                if result and not result.get("error"):
                    played = True
                    break
        else:
            points = range(24) if not is_white else range(23, -1, -1)
            for point in points:
                stack = board[point]
                if (is_white and stack < 0) or ((not is_white) and stack > 0):
                    for to in self._tavla_legal_targets(table, peer_id, point):
                        result = self._move_tavla(table, peer_id, {"step": "play", "from": point, "to": to})
                        if result and not result.get("error"):
                            played = True
                            break
                if played:
                    break
        if not played:
            pub["moves_left"] = []
            pub["dice"] = []
            pub["turn_phase"] = "roll"
            self._advance(table)


_games: TableGames | None = None


def get_table_games() -> TableGames:
    global _games
    if _games is None:
        _games = TableGames(bot_delay=1.0)
    return _games


def reset_table_games(bot_delay: float = 0.0) -> TableGames:
    """Testler için taze motor."""
    global _games
    _games = TableGames(bot_delay=bot_delay)
    return _games
