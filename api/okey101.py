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

import random
import time
from typing import Any

from api.okey101_rules import (  # noqa: F401 — kural katmanı ayrı modülde; adlar buradan da erişilir
    COLORS,
    OKEY_LEFTOVER,
    OPEN_GOAL,
    PAIR_GOAL,
    RACK_COLS,
    RACK_ROWS,
    RACK_SIZE,
    _best_melds_py,
    _ordered_run_fit,
    _positional,
    _tile_key,
    auto_slots,
    best_melds,
    best_pairs,
    classify,
    evaluate_rack,
    face,
    is_pair,
    is_wild,
    layout_slots,
    okey_for,
    ordered_meld,
    rack_blocks,
    run_fit,
    set_fit,
    tile_points,
)

HAND_SIZE = 21
HAND_CLASSIC = 14  # Düz Okey: 14 taş (başlayan 15)
CLASSIC_START_SCORE = 20
WIN_NORMAL = -101
WIN_SPECIAL = -202
LOSS_NOT_OPENED = 202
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
