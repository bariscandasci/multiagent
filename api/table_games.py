"""3D Oyun Odası: Okey, 101 Okey, Pişti ve Tavla kural motoru."""

from __future__ import annotations

import itertools
import random
import re
import time
from typing import Any

from api.okey101 import Okey101, RuleError, best_melds as _best_melds, is_classic as _is_classic_table

TABLE_DEFS = {
    "okey": {"kind": "okey", "seats": 4, "label": "Okey"},
    "okey101": {"kind": "okey101", "seats": 4, "label": "Okey 101"},
    # Düz Okey: 101 masasıyla aynı arayüz ve motor (api/okey101.py, klasik varyant). "okey" eski masadır (yalnız geriye dönük).
    "duzokey": {"kind": "duzokey", "seats": 4, "label": "Düz Okey"},
    "pisti": {"kind": "pisti", "seats": 4, "label": "Pişti"},
    "tavla": {"kind": "tavla", "seats": 2, "label": "Tavla"},
}

ENGINE_KINDS = {"okey101", "duzokey"}  # api/okey101.py motorunu kullanan masalar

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


def _rekey(value: Any, old: str, new: str) -> Any:
    """Bir oyuncu kimliğini (sözlük anahtarı ya da metin değeri olarak) her yerde yenisiyle değiştirir."""
    if isinstance(value, dict):
        return {(new if key == old else key): _rekey(item, old, new) for key, item in value.items()}
    if isinstance(value, list):
        return [_rekey(item, old, new) for item in value]
    if value == old:
        return new
    return value


MAX_SLOT_TABLES = 32  # "tür@masa" biçimindeki bağımsız masa sayısı üst sınırı
_SLOT_ID = re.compile(r"^([a-z0-9]+)@([A-Za-z0-9_]{1,24})$")


def _blank_table(table_id: str) -> dict[str, Any]:
    """Masa kimliği ya "okey101" (eski, tek masa) ya da "okey101@masa2" (odadaki fiziksel masaya özel) olur."""
    base, _, slot = table_id.partition("@")
    meta = TABLE_DEFS[base]
    return {
        "id": table_id,
        "slot": slot,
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
    """Sahte okey, gerçek okeyin yerine geçen sıradan taştır (okeyin yüzünü taşır, joker değildir).

    Gerçek okey (elde en fazla 2 tane olabilir) her biri bağımsız joker gibi davranır."""
    out = _clone_tile(tile)
    if out.get("joker"):
        out["c"] = okey["c"]
        out["v"] = okey["v"]
        out["wild"] = False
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
    """Yalnız klasik Okey 3D ıstakayı sunucuda tutar; Okey 101 api/okey101.py içindedir."""
    return kind == "okey"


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


class TableGames:
    def __init__(self, bot_delay: float = 1.0) -> None:
        self.tables = {key: _blank_table(key) for key in TABLE_DEFS}
        self.bot_delay = float(bot_delay)
        # Okey 101 botları arka planda 0,8 sn aralıkla oynar (testlerde gecikmesiz).
        self.okey101 = Okey101(bot_delay=0.8 if self.bot_delay > 0 else 0.0)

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

    @staticmethod
    def _is_empty(table: dict[str, Any]) -> bool:
        return table["phase"] == "lobby" and not any(table["players"])

    def ensure_table(self, table_id: str) -> dict[str, Any] | None:
        """Masaya özel kimlik (tür@masa) ilk kullanımda oluşur: her fiziksel masanın oyunu birbirinden bağımsızdır."""
        table = self.tables.get(table_id)
        if table is not None:
            return table
        match = _SLOT_ID.match(table_id)
        if not match or match.group(1) not in TABLE_DEFS:
            return None
        dynamic = [key for key in self.tables if "@" in key]
        if len(dynamic) >= MAX_SLOT_TABLES:
            for key in dynamic:  # boş masalar önce atılır
                if self._is_empty(self.tables[key]):
                    del self.tables[key]
                    break
            if sum(1 for key in self.tables if "@" in key) >= MAX_SLOT_TABLES:
                return None
        self.tables[table_id] = _blank_table(table_id)
        return self.tables[table_id]

    def _clear_if_deserted(self, table: dict[str, Any]) -> None:
        """Masada gerçek oyuncu kalmadıysa: taşlar, deste, atılanlar ve botlar tamamen temizlenir (resetTableGame)."""
        if any(seat and not seat.get("bot") for seat in table["players"]):
            return
        self._reset_lobby(table)
        table["players"] = [None] * table["seats"]
        table["scores"] = {}
        table["round"] = 0
        table["deal_seq"] = int(table.get("deal_seq") or 0) + 1
        table["updated_at"] = _now()

    def snapshot(self) -> dict[str, Any]:
        # Boş "tür@masa" kayıtları listelenmez; eski tek masalar (okey101 vb.) geriye dönük olarak hep gelir.
        return {key: self.public_state(key) for key, table in self.tables.items() if "@" not in key or not self._is_empty(table)}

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
            "slot": str(table.get("slot") or ""),
        }
        if peer_id and peer_id in (table.get("hands") or {}):
            view["hand"] = list(table["hands"][peer_id])
            if _uses_rack(table["kind"]):
                rack_ids = (table.get("secret") or {}).get("racks", {}).get(peer_id)
                if not rack_ids or len(rack_ids) != RACK_SIZE:
                    rack_ids = _pack_rack(view["hand"], RACK_SIZE)
                by_id = {tile["id"]: tile for tile in view["hand"]}
                view["rack"] = [by_id.get(tid) if tid else None for tid in rack_ids]
            if table["kind"] in ENGINE_KINDS:
                view["rack"] = self.okey101.rack_tiles(table, peer_id)
        seat = self._seat_of(table, peer_id)
        if seat >= 0:
            view["you"] = seat
        if table["kind"] in ENGINE_KINDS:
            view["server_now"] = time.time()
        return view

    def handle(self, peer_id: str, peer: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any] | None:
        event = self._handle_table(peer_id, peer, payload)
        # Pişti / Tavla da kişiye özel yayılır: her oyuncu kendi eliyle, izleyiciler eli olmayan görünümle alır.
        # (Önceden hamleyi yapanın görünümü — eli ve "you" alanıyla — herkese gidiyordu.)
        table = self.tables.get(str(payload.get("table_id") or ""))
        if table is not None and table["kind"] not in ENGINE_KINDS:
            return self._fan(table, event)
        return event

    def _handle_table(self, peer_id: str, peer: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any] | None:
        table_id = str(payload.get("table_id") or "")
        table = self.ensure_table(table_id)
        if table is None:
            return {"type": "game", "error": "Masa bulunamadı.", "_direct": True}
        action = str(payload.get("action") or "")
        if table["kind"] in ENGINE_KINDS:
            return self._handle101(table, peer_id, peer, action, payload)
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
        if action == "take_seat":
            return self._take_seat(table, peer_id, peer, int(payload.get("seat", -1)))
        if action == "add_bot":
            return self._add_bot(table)
        if action == "start":
            if table["phase"] == "play":
                # El zaten sürüyor: yeniden dağıtma, mevcut durumu geri ver.
                return {"type": "game", "action": "state", "table_id": table_id, "state": self.public_state(table_id, peer_id), "_direct": True}
            secs = payload.get("turn_seconds") or payload.get("timer")
            if secs is not None:
                try:
                    table["turn_seconds"] = max(5, min(120, int(secs)))
                except (TypeError, ValueError):
                    pass
            if payload.get("fill_bots") and self._seat_of(table, peer_id) >= 0:
                self._fill_bots(table)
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
                events.append(self._fan(table, self._leave(table, peer_id)))
        return [event for event in events if event]

    # ---- Okey 101 (api/okey101.py): kişiye özel durum yayını ve arka plan sürücüsü ----

    def _fan(self, table: dict[str, Any], event: dict[str, Any] | None) -> dict[str, Any] | None:
        """Okey 101 olayları hamle yapanın eliyle değil, her oyuncuya kendi görünümüyle yayılır."""
        if not isinstance(event, dict) or event.get("error") or event.get("_direct") or event.get("type") != "game":
            return event
        if table["kind"] not in ENGINE_KINDS:
            return {**event, "_fanout": table["id"]}  # state alanı testler / geriye dönük için korunur; yayın kişiye özel
        return {"type": "game", "action": event.get("action", "state"), "table_id": table["id"], "_fanout": table["id"]}

    def _handle101(self, table: dict[str, Any], peer_id: str, peer: dict[str, Any], action: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        tid = table["id"]
        engine = self.okey101
        slot = str(payload.get("slot") or "")
        if "@" not in tid and slot and action in {"join", "start"} and len(slot) <= 24 and slot.replace("_", "").isalnum():
            table["slot"] = slot  # odadaki hangi masa: izleyiciler 3D nesneleri doğru masada çizer

        def fail(message: str) -> dict[str, Any]:
            return {"type": "game", "error": message, "table_id": tid, "_direct": True}

        if action == "state":
            return {"type": "game", "action": "state", "table_id": tid, "state": self.public_state(tid, peer_id), "_direct": True}
        if action == "take_seat":
            return self._fan(table, self._take_seat(table, peer_id, peer, int(payload.get("seat", -1))))
        if action in {"join", "leave", "add_bot", "start"}:
            secs = payload.get("turn_seconds") or payload.get("timer")
            if secs is not None and action in {"join", "start"}:
                try:
                    table["turn_seconds"] = max(5, min(120, int(secs)))
                except (TypeError, ValueError):
                    pass
            if action == "join":
                event = self._join(table, peer_id, peer, int(payload.get("seat", -1)))
            elif action == "leave":
                event = self._leave(table, peer_id)
            elif action == "add_bot":
                event = self._add_bot(table)
            else:
                if table["phase"] == "play":
                    return self._fan(table, {"type": "game", "action": "state", "table_id": tid})
                if payload.get("fill_bots") and self._seat_of(table, peer_id) >= 0:
                    self._fill_bots(table)
                event = self._start(table, peer_id)
            return self._fan(table, event)
        if self._seat_of(table, peer_id) < 0:
            return fail("Önce masaya oturun.")
        try:
            if action == "next_hand":
                engine.next_hand(table)
            elif action == "move":
                step = str(payload.get("step") or "")
                slots = payload.get("slots")
                if step == "arrange":
                    engine.arrange(table, peer_id, slots)
                    return None  # yalnız oyuncunun kendi dizilimi; kimseye yayılmaz
                if step == "auto":
                    rack = engine.auto_arrange(table, peer_id, str(payload.get("mode") or "series"))
                    return {"type": "game", "action": "rack", "table_id": tid, "slots": rack, "_direct": True}
                if slots is not None:
                    engine.arrange(table, peer_id, slots)
                if step == "draw_stock":
                    engine.draw_stock(table, peer_id)
                elif step == "draw_discard":
                    engine.draw_discard(table, peer_id)
                elif step == "discard":
                    engine.discard(table, peer_id, str(payload.get("tile_id") or ""))
                elif step == "finish":
                    engine.finish(table, peer_id, str(payload.get("tile_id") or ""))
                elif step == "open":
                    engine.open_hand(table, peer_id, slots)
                elif step == "lay_pairs":
                    engine.lay_pairs(table, peer_id, slots)
                elif step == "attach":
                    target = payload.get("target") or {}
                    engine.attach(table, peer_id, str(payload.get("tile_id") or ""), str(target.get("player") or ""), int(target.get("index", -1)), slots)
                else:
                    return fail("Geçersiz hamle.")
            elif action == "timeout":
                return None  # süreyi sunucu izler
            else:
                return fail("Bilinmeyen oyun komutu.")
        except RuleError as exc:
            return fail(str(exc))
        table["updated_at"] = _now()
        return {"type": "game", "action": "state", "table_id": tid, "_fanout": tid}

    def next_due(self, table_id: str) -> float | None:
        table = self.tables.get(table_id)
        return self.okey101.next_due(table) if table and table["kind"] in ENGINE_KINDS else None

    def run_due(self, table_id: str) -> bool:
        table = self.tables.get(table_id)
        if not table or table["kind"] not in ENGINE_KINDS:
            return False
        changed = self.okey101.run_due(table)
        if changed:
            table["updated_at"] = _now()
        return changed

    def pump(self, table_id: str) -> int:
        """Testler: tüm bot adımlarını gecikmesiz uygular."""
        table = self.tables[table_id]
        return self.okey101.pump(table) if table["kind"] in ENGINE_KINDS else 0

    def _seat_of(self, table: dict[str, Any], peer_id: str) -> int:
        for index, seat in enumerate(table["players"]):
            if seat and seat.get("id") == peer_id:
                return index
        return -1

    def _filled(self, table: dict[str, Any]) -> list[dict[str, Any]]:
        return [seat for seat in table["players"] if seat]

    def _filled_indices(self, table: dict[str, Any]) -> list[int]:
        return [index for index, seat in enumerate(table["players"]) if seat]

    def _reclaim_stale(self, table: dict[str, Any], peer_id: str, peer: dict[str, Any]) -> None:
        """Önceki oturumdan kalmış el (aynı hesabın eski bağlantısı ya da yalnız botlar) sürüyorsa temiz başlar.

        Başka bir insan oyuncu varsa dokunulmaz."""
        if table["phase"] != "play" or self._seat_of(table, peer_id) >= 0:
            return
        uid = str(peer.get("user_id") or "")
        humans = [seat for seat in table["players"] if seat and not seat.get("bot")]
        if all(uid and str(human.get("user_id") or "") == uid for human in humans):
            self._reset_lobby(table)
            table["players"] = [None] * table["seats"]

    def _join(self, table: dict[str, Any], peer_id: str, peer: dict[str, Any], seat: int) -> dict[str, Any]:
        if self._seat_of(table, peer_id) >= 0:
            return {"type": "game", "action": "state", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        self._reclaim_stale(table, peer_id, peer)
        if table["phase"] not in {"lobby", "ended"}:
            return {"type": "game", "error": "El devam ederken katılınamaz.", "_direct": True}
        if table["phase"] == "ended":
            self._reset_lobby(table)
        # Boş koltuklar; bekleme salonunda bota ait koltuğu da insan alabilir.
        slots = [index for index, row in enumerate(table["players"]) if row is None or (row.get("bot") and table["phase"] == "lobby")]
        if seat not in slots:
            seat = slots[0] if slots else -1
        if seat < 0:
            return {"type": "game", "error": "Masa dolu.", "_direct": True}
        table["players"][seat] = {
            "id": peer_id,
            "name": peer.get("name") or "Oyuncu",
            "bot": False,
            "avatar": peer.get("avatar") or "",
            "user_id": str(peer.get("user_id") or ""),
        }
        table["updated_at"] = _now()
        return {"type": "game", "action": "joined", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _leave(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        seat = self._seat_of(table, peer_id)
        if seat < 0:
            return {"type": "game", "action": "state", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        others = [row for index, row in enumerate(table["players"]) if row and not row.get("bot") and index != seat]
        if table["phase"] == "play" and others:
            # Masada başka insan var: ayrılanın yerine bot geçer, el kesilmez (çok oyunculu akış).
            self._bot_replaces(table, seat)
            table["updated_at"] = _now()
            return {"type": "game", "action": "left", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        table["players"][seat] = None
        if table["phase"] == "play":
            self._reset_lobby(table)
        self._clear_if_deserted(table)
        table["updated_at"] = _now()
        return {"type": "game", "action": "left", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _bot_replaces(self, table: dict[str, Any], seat: int) -> None:
        """Oyuncu elin ortasında ayrılınca koltuğu (eliyle birlikte) bir bot devralır."""
        old = table["players"][seat]
        name = str((old or {}).get("name") or "Oyuncu")
        bot = {"id": f"bot-{table['id']}-{seat}", "name": f"{name} (Bot)", "bot": True, "avatar": ""}
        self._swap_player(table, seat, bot)
        table["log"].append(f"{name} ayrıldı; yerine bot geçti.")

    def _swap_player(self, table: dict[str, Any], seat: int, new: dict[str, Any]) -> None:
        """Koltuktaki oyuncuyu değiştirir; eli, ıstakası, puanı ve açtığı perler yeni kimliğe taşınır."""
        old_id = str((table["players"][seat] or {}).get("id") or "")
        for key in list(table):
            if key in {"players", "log", "id", "slot", "kind", "label"}:
                continue
            table[key] = _rekey(table[key], old_id, new["id"])
        table["players"][seat] = new
        table["updated_at"] = _now()
        if table["kind"] in ENGINE_KINDS and table["phase"] == "play":
            engine = self.okey101
            engine._sync(table)
            if int(table.get("turn", -1)) == seat:
                engine._arm_deadline(table)

    def _take_seat(self, table: dict[str, Any], peer_id: str, peer: dict[str, Any], seat: int) -> dict[str, Any]:
        """Süren elde bir botun koltuğunu (eliyle birlikte) insan oyuncu devralır."""
        if self._seat_of(table, peer_id) >= 0:
            return {"type": "game", "action": "state", "table_id": table["id"], "state": self.public_state(table["id"], peer_id), "_direct": True}
        if table["phase"] != "play":
            return {"type": "game", "error": "El başlamadı; masaya normal katılın.", "_direct": True}
        row = table["players"][seat] if 0 <= seat < len(table["players"]) else None
        if not row or not row.get("bot"):
            return {"type": "game", "error": "Bu koltuk bota ait değil.", "_direct": True}
        bot_name = str(row.get("name") or "Bot")
        human = {
            "id": peer_id,
            "name": peer.get("name") or "Oyuncu",
            "bot": False,
            "avatar": peer.get("avatar") or "",
            "user_id": str(peer.get("user_id") or ""),
        }
        self._swap_player(table, seat, human)
        table["log"].append(f"{human['name']}, {bot_name} yerine oyuna katıldı.")
        return {"type": "game", "action": "joined", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _seat_bot(self, table: dict[str, Any]) -> bool:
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
                return True
        return False

    def _fill_bots(self, table: dict[str, Any]) -> None:
        """El başlamadan ÖNCE boş koltukları botla doldurur (oyun 'play' olduktan sonra bot eklenemez)."""
        if table["phase"] == "ended":
            self._reset_lobby(table)
        if table["phase"] != "lobby":
            return
        while self._seat_bot(table):
            pass

    def _add_bot(self, table: dict[str, Any]) -> dict[str, Any]:
        if table["phase"] == "play":
            # El sürerken bot eklenmez; istek sessizce yok sayılır (hata göstergesi / arayüz kilidi yok).
            return {"type": "game", "action": "state", "table_id": table["id"], "state": self.public_state(table["id"]), "_direct": True}
        if table["phase"] == "ended":
            self._reset_lobby(table)
        if self._seat_bot(table):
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
        if table["kind"] in ENGINE_KINDS:
            table["scores"] = {}
            table["round"] = 0
            table["bot_at"] = None
            table["turn_deadline"] = 0.0

    def _start(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        if self._seat_of(table, peer_id) < 0:
            return {"type": "game", "error": "Önce masaya oturun.", "_direct": True}
        filled = self._filled(table)
        if len(filled) < 2:
            return {"type": "game", "error": "En az iki oyuncu gerekli (bot ekleyebilirsiniz).", "_direct": True}
        if table["kind"] in ENGINE_KINDS:
            if table["phase"] == "ended":
                table["scores"] = {}
            self.okey101.deal(table)
            table["updated_at"] = _now()
            return {"type": "game", "action": "started", "table_id": table["id"]}
        if table["kind"] == "okey":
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
        if table["phase"] != "play" or table["kind"] != "okey":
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
        base = 14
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
            "hand_counts": {seat["id"]: len(table["hands"][seat["id"]]) for seat in self._filled(table)},
        }
        table["turn"] = starter
        table["deal_seq"] = int(table.get("deal_seq") or 0) + 1
        # Klasik Okey: herkes 20 puanla başlar
        start = 20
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
        if (
            table["kind"] == "okey"
            and str(payload.get("step") or "") in {"arrange", "auto_arrange"}
            and self._seat_of(table, peer_id) >= 0
        ):
            # Istaka düzeni sıra beklemez; taşlar yalnız yer değiştirir (kaybolmaz, çoğalmaz).
            return self._move_okey(table, peer_id, payload)
        current = self._current_player(table)
        if not current or current["id"] != peer_id:
            return {"type": "game", "error": "Sıra sizde değil.", "_direct": True}
        if table["kind"] == "okey":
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
            drawn = pile.pop()
            hand.append(drawn)
            if _uses_rack(table["kind"]):
                rack = secret.setdefault("racks", {}).setdefault(peer_id, _pack_rack(hand, RACK_SIZE))
                _place_tile_on_rack(rack, drawn["id"])
            pub["turn_phase"] = "discard"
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
            finish = _hand_can_finish_okey(hand, okey)
            if finish:
                secret["finish_pairs"] = _hand_is_pairs_finish(hand, okey)
                secret["finish_okey_discard"] = bool(match.get("is_okey") or match.get("joker") or _is_real_okey(match, okey))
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

    @staticmethod
    def _face(tile: dict[str, Any], okey: dict[str, Any]) -> tuple[str, int] | None:
        """Taşın yüzü: gerçek okey None (joker); sahte okey okeyin yüzünü taşıyan sıradan taştır."""
        if _is_real_okey(tile, okey):
            return None
        if tile.get("joker"):
            return (str(okey["c"]), int(okey["v"]))
        return (str(tile["c"]), int(tile["v"]))

    def _group_pairs(self, hand: list[dict[str, Any]], okey: dict[str, Any]) -> list[list[dict[str, Any]]]:
        """Çift Diz: aynı yüzlü taşlar çift olur; gerçek okeylerin her biri bağımsız bir teki tamamlar."""
        buckets: dict[tuple[str, int], list[dict[str, Any]]] = {}
        wilds = [t for t in hand if _is_real_okey(t, okey)]
        for tile in hand:
            face = self._face(tile, okey)
            if face is not None:
                buckets.setdefault(face, []).append(tile)
        groups: list[list[dict[str, Any]]] = []
        singles: list[dict[str, Any]] = []
        for key in sorted(buckets):
            tiles = list(buckets[key])
            while len(tiles) >= 2:
                groups.append([tiles.pop(0), tiles.pop(0)])
            singles.extend(tiles)
        while singles and wilds:
            groups.append([singles.pop(0), wilds.pop(0)])
        while len(wilds) >= 2:
            groups.append([wilds.pop(0), wilds.pop(0)])
        for tile in singles + wilds:
            groups.append([tile])
        return groups

    def _group_series(self, hand: list[dict[str, Any]], okey: dict[str, Any]) -> list[list[dict[str, Any]]]:
        """Seri Diz: en çok taşı kapsayan per bölümü (12-13-1 serisi geçerli). Her gerçek okey ayrı joker sayılır."""
        plan = _best_melds(hand, okey, "cover", wrap=True)
        groups = [list(g) for g in plan["groups"]]
        rest = sorted(
            plan["rest"],
            key=lambda t: (0 if _is_real_okey(t, okey) else 1, str(t.get("c") or ""), int(t.get("v") or 0)),
        )
        groups.extend([t] for t in rest)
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
        # Kazananın eli masa ortasında herkese açılır (perler ya da çiftler dizili).
        hand = table["hands"].get(winner_id, [])
        groups = self._group_pairs(hand, okey) if pairs else self._group_series(hand, okey)
        table["public"]["revealed"] = {
            "id": winner_id,
            "name": name,
            "pairs": pairs,
            "groups": [
                [{"id": t["id"], "c": t["c"], "v": t["v"], "joker": bool(t.get("joker")), "is_okey": bool(t.get("is_okey"))} for t in group]
                for group in groups
                if group
            ],
        }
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
        floor_before = [dict(item) for item in floor]
        captured = False
        pisti = False
        jack_pisti = False
        if top and (top["r"] == card["r"] or card["r"] == 11):
            taken = list(floor) + [card]
            table["secret"]["taken"].setdefault(peer_id, []).extend(taken)
            if len(visible_before) == 1 and card["r"] == top["r"]:
                # Pişti: yerde tek kart varken aynı değerde kart. Vale üstüne Vale = Vale Pişti (+20), diğerleri +10.
                pisti = True
                jack_pisti = card["r"] == 11
                bonus = 20 if jack_pisti else 10
                table["secret"]["pisti"][peer_id] = table["secret"]["pisti"].get(peer_id, 0) + bonus
                table["log"].append("Vale Pişti!" if jack_pisti else "Pişti!")
                table["public"]["last_capture"] = "jack_pisti" if jack_pisti else "pisti"
            table["public"]["floor"] = []
            captured = True
        else:
            card = dict(card)
            card["hidden"] = False
            floor.append(card)
            table["public"]["floor"] = floor
            table["public"]["last_capture"] = ""

        # Hamle kaydı: istemci kartı yığının üstünde kısa süre gösterip sonra toplar (bot hamleleri de görünür).
        pub = table["public"]
        pub["play_seq"] = int(pub.get("play_seq") or 0) + 1
        shown = dict(card)
        shown["hidden"] = False
        play = {
            "seq": pub["play_seq"],
            "by": peer_id,
            "seat": self._seat_of(table, peer_id),
            "card": {"id": card["id"], "s": card["s"], "r": card["r"]},
            "floor": floor_before + [shown],
            "captured": captured,
            "pisti": bool(pisti),
            "jack": bool(jack_pisti),
            "next": table["turn"],
        }
        pub.setdefault("plays", []).append(play)
        del pub["plays"][:-16]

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
        # Kart alınsa da alınmasa da sıra bir sonraki oyuncuya geçer.
        self._advance(table)
        play["next"] = table["turn"]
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
            if table["kind"] == "okey":
                self._bot_okey(table, current["id"])
            elif table["kind"] == "pisti":
                self._bot_pisti(table, current["id"])
            else:
                self._bot_tavla(table, current["id"])

    def _bot_tile_useful(self, hand: list[dict[str, Any]], tile: dict[str, Any], okey: dict[str, Any]) -> bool:
        trial = hand + [tile]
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
        if table["kind"] != "okey":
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

    def _bot_okey(self, table: dict[str, Any], peer_id: str) -> None:
        pub = table["public"]
        hand = table["hands"].setdefault(peer_id, [])
        okey = table["secret"]["okey"]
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
        if pub.get("turn_phase") == "discard" and hand:
            for tile in list(hand):
                remain = [t for t in hand if t["id"] != tile["id"]]
                if _hand_can_finish_okey(remain, okey):
                    self._move_okey(table, peer_id, {"step": "finish", "tile_id": tile["id"]})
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
