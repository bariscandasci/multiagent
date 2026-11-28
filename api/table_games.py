"""3D Oyun Odası: Okey, Okey 101, Pişti ve Tavla masa durumu."""

from __future__ import annotations

import random
import time
from typing import Any

TABLE_DEFS = {
    "okey": {"kind": "okey", "seats": 4, "label": "Okey"},
    "okey101": {"kind": "okey101", "seats": 4, "label": "Okey 101"},
    "pisti": {"kind": "pisti", "seats": 4, "label": "Pişti"},
    "tavla": {"kind": "tavla", "seats": 2, "label": "Tavla"},
}


def _now() -> float:
    return time.time()


def _tile_deck() -> list[dict[str, Any]]:
    colors = ["K", "M", "S", "L"]  # kırmızı, mavi, siyah, sarı
    deck: list[dict[str, Any]] = []
    for copy in range(2):
        for color in colors:
            for value in range(1, 14):
                deck.append({"id": f"{color}{value}-{copy}", "c": color, "v": value, "joker": False})
    deck.append({"id": "J0", "c": "J", "v": 0, "joker": True})
    deck.append({"id": "J1", "c": "J", "v": 0, "joker": True})
    random.shuffle(deck)
    return deck


def _card_deck() -> list[dict[str, Any]]:
    suits = ["S", "H", "D", "C"]
    ranks = list(range(1, 14))
    deck = [{"id": f"{suit}{rank}-{i}", "s": suit, "r": rank} for i, suit in enumerate(suits) for rank in ranks]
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
    }


class TableGames:
    def __init__(self) -> None:
        self.tables = {key: _blank_table(key) for key in TABLE_DEFS}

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
            "log": list(table.get("log") or [])[-8:],
        }
        if peer_id and peer_id in (table.get("hands") or {}):
            view["hand"] = list(table["hands"][peer_id])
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
        if action == "state":
            return {"type": "game", "action": "state", "table_id": table_id, "state": self.public_state(table_id, peer_id), "_direct": True}
        if action == "join":
            return self._join(table, peer_id, peer, int(payload.get("seat", -1)))
        if action == "leave":
            return self._leave(table, peer_id)
        if action == "add_bot":
            return self._add_bot(table)
        if action == "start":
            return self._start(table, peer_id)
        if action == "move":
            event = self._move(table, peer_id, payload)
            if event and table["phase"] == "play":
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
                table["players"][index] = {"id": f"bot-{table['id']}-{index}", "name": f"Bot {index + 1}", "bot": True, "avatar": ""}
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

    def _humans(self, table: dict[str, Any]) -> int:
        return sum(1 for seat in table["players"] if seat and not seat.get("bot"))

    def _filled(self, table: dict[str, Any]) -> list[dict[str, Any]]:
        return [seat for seat in table["players"] if seat]

    def _start(self, table: dict[str, Any], peer_id: str) -> dict[str, Any]:
        if self._seat_of(table, peer_id) < 0:
            return {"type": "game", "error": "Önce masaya oturun.", "_direct": True}
        filled = self._filled(table)
        need = 2 if table["kind"] in {"pisti", "tavla"} else 2
        if len(filled) < need:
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

    def _deal_okey(self, table: dict[str, Any]) -> None:
        deck = _tile_deck()
        indicator = deck.pop()
        while indicator.get("joker"):
            deck.insert(0, indicator)
            indicator = deck.pop()
        okey_value = 1 if indicator["v"] == 13 else indicator["v"] + 1
        okey_color = indicator["c"]
        for tile in deck:
            tile["is_okey"] = tile.get("joker") or (tile["c"] == okey_color and tile["v"] == okey_value)
        hand_size = 21 if table["kind"] == "okey101" else 14
        starter = 0
        table["hands"] = {}
        players = table["players"]
        for index, seat in enumerate(players):
            if not seat:
                continue
            count = hand_size + (1 if index == starter else 0)
            if table["kind"] == "okey101":
                count = 21 + (1 if index == starter else 0)
            table["hands"][seat["id"]] = [deck.pop() for _ in range(count)]
        table["secret"] = {"stock": deck, "okey": {"c": okey_color, "v": okey_value}, "indicator": indicator}
        table["public"] = {
            "indicator": indicator,
            "okey": {"c": okey_color, "v": okey_value},
            "discard": [],
            "stock_left": len(deck),
            "opens": [],
            "hand_counts": {seat["id"]: len(table["hands"][seat["id"]]) for seat in players if seat},
        }
        table["turn"] = starter
        table["secret"]["drew"] = False

    def _deal_pisti(self, table: dict[str, Any]) -> None:
        deck = _card_deck()
        floor = [deck.pop() for _ in range(4)]
        for card in floor[:3]:
            card["hidden"] = True
        floor[-1]["hidden"] = False
        table["hands"] = {}
        order = [index for index, seat in enumerate(table["players"]) if seat]
        for index in order:
            seat = table["players"][index]
            table["hands"][seat["id"]] = [deck.pop() for _ in range(4)]
        table["secret"] = {"stock": deck, "taken": {seat["id"]: [] for seat in self._filled(table)}, "pisti": {seat["id"]: 0 for seat in self._filled(table)}}
        table["public"] = {
            "floor": [{"id": card["id"], "s": card["s"], "r": card["r"], "hidden": card.get("hidden", False)} for card in floor],
            "stock_left": len(deck),
            "hand_counts": {seat["id"]: 4 for seat in self._filled(table)},
        }
        table["turn"] = order[0]
        table["scores"] = {seat["id"]: 0 for seat in self._filled(table)}

    def _deal_tavla(self, table: dict[str, Any]) -> None:
        # 24 point board: index 0..23, bars, homes. Classic starting layout.
        board = [0] * 24
        board[0] = 2
        board[11] = -5
        board[16] = -3
        board[18] = -5
        board[23] = -2
        board[12] = 5
        board[7] = 3
        board[5] = 5
        filled = self._filled(table)
        white = filled[0]["id"]
        black = filled[1]["id"] if len(filled) > 1 else filled[0]["id"]
        table["secret"] = {"white": white, "black": black, "bar": {white: 0, black: 0}, "off": {white: 0, black: 0}}
        table["public"] = {
            "board": board,
            "bar": {white: 0, black: 0},
            "off": {white: 0, black: 0},
            "dice": [],
            "moves_left": [],
            "white": white,
            "black": black,
        }
        table["hands"] = {white: [], black: []}
        table["turn"] = 0 if table["players"][0] and table["players"][0]["id"] == white else 1
        table["scores"] = {white: 0, black: 0}

    def _current_player(self, table: dict[str, Any]) -> dict[str, Any] | None:
        seats = [seat for seat in table["players"] if seat]
        if not seats:
            return None
        return seats[table["turn"] % len(seats)]

    def _advance(self, table: dict[str, Any]) -> None:
        seats = [index for index, seat in enumerate(table["players"]) if seat]
        if not seats:
            return
        current = seats[table["turn"] % len(seats)] if table["turn"] in seats else seats[0]
        pos = seats.index(current)
        table["turn"] = seats[(pos + 1) % len(seats)]

    def _move(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any] | None:
        current = self._current_player(table)
        if not current or current["id"] != peer_id:
            return {"type": "game", "error": "Sıra sizde değil.", "_direct": True}
        if table["kind"] in {"okey", "okey101"}:
            return self._move_okey(table, peer_id, payload)
        if table["kind"] == "pisti":
            return self._move_pisti(table, peer_id, payload)
        return self._move_tavla(table, peer_id, payload)

    def _move_okey(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        hand = table["hands"].setdefault(peer_id, [])
        step = str(payload.get("step") or "")
        if step == "draw_stock":
            if table["secret"].get("drew"):
                return {"type": "game", "error": "Bu turda zaten çektiniz.", "_direct": True}
            stock = table["secret"]["stock"]
            if not stock:
                return {"type": "game", "error": "Deste bitti.", "_direct": True}
            hand.append(stock.pop())
            table["secret"]["drew"] = True
            table["public"]["stock_left"] = len(stock)
        elif step == "draw_discard":
            if table["secret"].get("drew"):
                return {"type": "game", "error": "Bu turda zaten çektiniz.", "_direct": True}
            discard = table["public"].get("discard") or []
            if not discard:
                return {"type": "game", "error": "Yerde taş yok.", "_direct": True}
            hand.append(discard.pop())
            table["secret"]["drew"] = True
            table["public"]["discard"] = discard
        elif step == "discard":
            tile_id = str(payload.get("tile_id") or "")
            match = next((tile for tile in hand if tile["id"] == tile_id), None)
            if not match:
                return {"type": "game", "error": "Taş elde yok.", "_direct": True}
            if not table["secret"].get("drew") and len(hand) <= (21 if table["kind"] == "okey101" else 14):
                return {"type": "game", "error": "Önce taş çekin.", "_direct": True}
            hand.remove(match)
            table["public"].setdefault("discard", []).append(match)
            table["secret"]["drew"] = False
            if self._okey_finished(hand):
                table["phase"] = "ended"
                table["scores"][peer_id] = table["scores"].get(peer_id, 0) + 1
                table["log"].append((next(p["name"] for p in table["players"] if p and p["id"] == peer_id)) + " bitirdi!")
            else:
                self._advance(table)
        elif step == "arrange":
            order = payload.get("order") or []
            by_id = {tile["id"]: tile for tile in hand}
            arranged = [by_id[item] for item in order if item in by_id]
            for tile in hand:
                if tile["id"] not in order:
                    arranged.append(tile)
            table["hands"][peer_id] = arranged
        else:
            return {"type": "game", "error": "Geçersiz okey hamlesi.", "_direct": True}
        table["public"]["hand_counts"] = {seat["id"]: len(table["hands"].get(seat["id"], [])) for seat in table["players"] if seat}
        table["updated_at"] = _now()
        return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _okey_finished(self, hand: list[dict[str, Any]]) -> bool:
        return len(hand) <= 0

    def _move_pisti(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        hand = table["hands"].setdefault(peer_id, [])
        card_id = str(payload.get("card_id") or "")
        card = next((item for item in hand if item["id"] == card_id), None)
        if not card:
            return {"type": "game", "error": "Kart elde yok.", "_direct": True}
        hand.remove(card)
        floor = table["public"].setdefault("floor", [])
        top = next((item for item in reversed(floor) if not item.get("hidden")), None)
        captured = False
        pisti = False
        if top and (top["r"] == card["r"] or card["r"] == 11):
            visible = [item for item in floor if not item.get("hidden")] + [card]
            hidden = [item for item in floor if item.get("hidden")]
            table["secret"]["taken"][peer_id].extend(hidden + visible)
            if len([item for item in floor if not item.get("hidden")]) == 1:
                pisti = True
                bonus = 20 if card["r"] == 11 else 10
                table["secret"]["pisti"][peer_id] = table["secret"]["pisti"].get(peer_id, 0) + bonus
            table["public"]["floor"] = []
            captured = True
        else:
            card["hidden"] = False
            floor.append(card)
            table["public"]["floor"] = floor
        if not any(table["hands"].get(seat["id"]) for seat in table["players"] if seat):
            stock = table["secret"]["stock"]
            if len(stock) >= 4 * len(self._filled(table)):
                for seat in self._filled(table):
                    table["hands"][seat["id"]] = [stock.pop() for _ in range(4)]
                table["public"]["stock_left"] = len(stock)
            else:
                self._score_pisti(table)
                table["phase"] = "ended"
                table["log"].append("El bitti.")
                table["updated_at"] = _now()
                return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        if not captured:
            self._advance(table)
        table["public"]["hand_counts"] = {seat["id"]: len(table["hands"].get(seat["id"], [])) for seat in table["players"] if seat}
        table["updated_at"] = _now()
        if pisti:
            table["log"].append("Pişti!")
        return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}

    def _score_pisti(self, table: dict[str, Any]) -> None:
        for seat in self._filled(table):
            pid = seat["id"]
            cards = table["secret"]["taken"].get(pid, [])
            score = table["secret"]["pisti"].get(pid, 0)
            score += sum(1 for card in cards if card["r"] == 1 or card["r"] == 11)
            score += sum(2 for card in cards if card["s"] == "C" and card["r"] == 2)
            score += sum(3 for card in cards if card["s"] == "D" and card["r"] == 10)
            table["scores"][pid] = score

    def _move_tavla(self, table: dict[str, Any], peer_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        step = str(payload.get("step") or "")
        pub = table["public"]
        secret = table["secret"]
        white = secret["white"]
        is_white = peer_id == white
        if step == "roll":
            if pub.get("moves_left"):
                return {"type": "game", "error": "Önce hamleleri bitirin.", "_direct": True}
            a, b = random.randint(1, 6), random.randint(1, 6)
            dice = [a, b] if a != b else [a, a, a, a]
            pub["dice"] = [a, b]
            pub["moves_left"] = dice[:]
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        if step == "play":
            frm = int(payload.get("from", -1))
            to = int(payload.get("to", -1))
            moves = pub.get("moves_left") or []
            if not moves:
                return {"type": "game", "error": "Önce zar atın.", "_direct": True}
            distance = (to - frm) if is_white else (frm - to)
            if distance not in moves and not (frm == -1):
                # from bar
                pass
            board = pub["board"]
            bar = pub["bar"]
            if bar.get(peer_id, 0) > 0:
                entry = (distance - 1) if is_white else (24 - distance)
                if distance not in moves:
                    return {"type": "game", "error": "Geçersiz zar.", "_direct": True}
                target = board[entry]
                if (is_white and target < -1) or ((not is_white) and target > 1):
                    return {"type": "game", "error": "Giriş kapalı.", "_direct": True}
                if is_white and target == -1:
                    board[entry] = 1
                    bar[secret["black"]] = bar.get(secret["black"], 0) + 1
                elif (not is_white) and target == 1:
                    board[entry] = -1
                    bar[white] = bar.get(white, 0) + 1
                else:
                    board[entry] = board[entry] + (1 if is_white else -1)
                bar[peer_id] -= 1
                moves.remove(distance)
            else:
                if distance not in moves or frm < 0 or frm > 23 or to < 0 or to > 23:
                    return {"type": "game", "error": "Geçersiz hamle.", "_direct": True}
                stack = board[frm]
                if (is_white and stack <= 0) or ((not is_white) and stack >= 0):
                    return {"type": "game", "error": "O nokta size ait değil.", "_direct": True}
                target = board[to]
                if (is_white and target < -1) or ((not is_white) and target > 1):
                    return {"type": "game", "error": "Hedef kapalı.", "_direct": True}
                board[frm] = stack - (1 if is_white else -1)
                if is_white and target == -1:
                    board[to] = 1
                    bar[secret["black"]] = bar.get(secret["black"], 0) + 1
                elif (not is_white) and target == 1:
                    board[to] = -1
                    bar[white] = bar.get(white, 0) + 1
                else:
                    board[to] = target + (1 if is_white else -1)
                moves.remove(distance)
            pub["moves_left"] = moves
            pub["bar"] = bar
            if not moves:
                self._advance(table)
                pub["dice"] = []
            if pub["off"].get(peer_id, 0) >= 15:
                table["phase"] = "ended"
                table["log"].append("Mars / oyun bitti.")
            table["updated_at"] = _now()
            return {"type": "game", "action": "move", "table_id": table["id"], "state": self.public_state(table["id"], peer_id)}
        return {"type": "game", "error": "Geçersiz tavla hamlesi.", "_direct": True}

    def _bots_play(self, table: dict[str, Any]) -> None:
        guard = 0
        while table["phase"] == "play" and guard < 24:
            guard += 1
            current = self._current_player(table)
            if not current or not current.get("bot"):
                return
            if table["kind"] in {"okey", "okey101"}:
                hand = table["hands"].setdefault(current["id"], [])
                if not table["secret"].get("drew"):
                    self._move_okey(table, current["id"], {"step": "draw_stock"})
                if hand:
                    self._move_okey(table, current["id"], {"step": "discard", "tile_id": hand[-1]["id"]})
            elif table["kind"] == "pisti":
                hand = table["hands"].get(current["id"]) or []
                if not hand:
                    return
                self._move_pisti(table, current["id"], {"card_id": hand[0]["id"]})
            else:
                pub = table["public"]
                if not pub.get("moves_left"):
                    self._move_tavla(table, current["id"], {"step": "roll"})
                moves = pub.get("moves_left") or []
                if not moves:
                    continue
                # Bot: geçerli rastgele hamle bulamazsa turu geç.
                board = pub["board"]
                is_white = current["id"] == table["secret"]["white"]
                played = False
                for point in range(24):
                    stack = board[point]
                    if (is_white and stack > 0) or ((not is_white) and stack < 0):
                        for die in list(moves):
                            target = point + die if is_white else point - die
                            if 0 <= target <= 23:
                                before = list(moves)
                                result = self._move_tavla(table, current["id"], {"step": "play", "from": point, "to": target})
                                if result and not result.get("error"):
                                    played = True
                                    break
                                pub["moves_left"] = before
                        if played:
                            break
                if not played:
                    pub["moves_left"] = []
                    pub["dice"] = []
                    self._advance(table)


_games: TableGames | None = None


def get_table_games() -> TableGames:
    global _games
    if _games is None:
        _games = TableGames()
    return _games
