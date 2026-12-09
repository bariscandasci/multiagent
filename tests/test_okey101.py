"""Okey 101 motoru (api/okey101.py), sürücü ve kişiye özel yayın testleri."""

from __future__ import annotations

import random
import time

import pytest
from fastapi.testclient import TestClient

import api.okey101 as o
from api.app import create_app
from api.presence import reset_hub
from api.table_games import reset_table_games
from memory.session import Orchestrator

OKEY = {"c": "K", "v": 5}  # gösterge K4 -> okey K5


def T(c: str, v: int, copy: int = 0, joker: bool = False) -> dict:
    return {"id": f"{c}{v}-{copy}", "c": c, "v": v, "joker": joker}


def FAKE(i: int = 0) -> dict:
    return {"id": f"J{i}", "c": "J", "v": 0, "joker": True}


def WILD(i: int = 0) -> dict:  # gerçek okey (K5)
    return T("K", 5, i)


# ---------------------------------------------------------------- kurallar


def test_okey101_run_never_wraps_12_13_1():
    # Okey 101: "1" yalnız serinin başında; 12-13-1 ve 13-1-2 geçersiz.
    assert o.run_fit([T("M", 12), T("M", 13), T("M", 1)], OKEY) is None
    assert o.run_fit([T("M", 13), T("M", 1), T("M", 2)], OKEY) is None
    assert o.run_fit([T("M", 11), T("M", 12), T("M", 13), T("M", 1)], OKEY) is None
    assert o.classify([T("M", 12), T("M", 13), T("M", 1)], OKEY) is None
    # Joker 12-13-1'i de tamamlayamaz: 12-joker-1 ve 13-1-joker reddedilir; 1-joker-3 serbest.
    assert o.run_fit([T("M", 12), WILD(), T("M", 1)], OKEY) is None
    assert o.run_fit([T("M", 1), WILD(), T("M", 3)], OKEY)[0] == 6
    # Oyun (101 ve Düz Okey) wrap kullanmaz; parametre yalnız geriye dönük.
    assert o.run_fit([T("M", 12), T("M", 13), T("M", 1)], OKEY, wrap=True)[0] == 26
    assert o.run_fit([T("M", 13), T("M", 1), T("M", 2)], OKEY, wrap=True) is None


def test_run_rules_basic():
    assert o.run_fit([T("M", 1), T("M", 2), T("M", 3)], OKEY)[0] == 6
    assert o.run_fit([T("M", 3), T("S", 4), T("M", 5)], OKEY) is None  # renk karışık
    assert o.run_fit([T("M", 3), T("M", 4)], OKEY) is None  # kısa


def test_wild_is_real_okey_and_fake_okey_is_plain_tile():
    # K5 gerçek okey: joker; sahte okey (J) K5 yüzünü taşıyan sıradan taştır
    assert o.is_wild(WILD(), OKEY) and not o.is_wild(FAKE(), OKEY)
    assert o.face(FAKE(), OKEY) == ("K", 5)
    assert o.face(WILD(), OKEY) is None
    # joker boşluğu doldurur: M3 _ M5 -> M4 yerine okey
    assert o.classify([T("M", 3), WILD(), T("M", 5)], OKEY) == {"kind": "run", "score": 12}
    # sahte okey joker DEĞİLDİR: M3 M4 + sahte(K5) renk uymadığı için seri olmaz
    assert o.classify([T("M", 3), T("M", 4), FAKE()], OKEY) is None
    # ama K3 K4 + sahte okey (=K5) geçerli seri
    assert o.classify([T("K", 3), T("K", 4), FAKE()], OKEY) == {"kind": "run", "score": 12}


def test_set_rules():
    assert o.classify([T("M", 9), T("S", 9), T("L", 9)], OKEY) == {"kind": "set", "score": 27}
    assert o.classify([T("M", 9), T("S", 9), T("L", 9), T("K", 9)], OKEY)["score"] == 36
    assert o.classify([T("M", 9), T("M", 9, 1), T("L", 9)], OKEY) is None  # aynı renk iki kez
    assert o.classify([T("M", 9), T("S", 9), WILD()], OKEY) == {"kind": "set", "score": 27}
    assert o.classify([T("M", 9), T("S", 9), T("L", 8)], OKEY) is None


def test_pairs():
    assert o.classify([T("M", 9), T("M", 9, 1)], OKEY)["kind"] == "pair"
    assert o.classify([T("M", 9), T("S", 9)], OKEY) is None
    assert o.classify([T("M", 9), WILD()], OKEY)["kind"] == "pair"


# ---------------------------------------------------------------- ıstaka


def _slots(*rows: list) -> list:
    out = [None] * o.RACK_SIZE
    for r, row in enumerate(rows):
        for c, tile in enumerate(row):
            out[r * o.RACK_COLS + c] = tile
    return out


def test_rack_badges_only_for_valid_melds():
    n = None
    slots = _slots(
        [T("M", 3), T("M", 4), T("M", 5), n, T("S", 1), T("L", 7), T("K", 2), n, T("S", 9), T("S", 9, 1)],
        [T("L", 13), T("L", 1), T("L", 2), n, T("S", 13), T("S", 1), T("S", 12)],
    )
    ev = o.evaluate_rack(slots, OKEY)
    scores = {tuple(m["ids"]): m["score"] for m in ev["melds"]}
    assert scores == {("M3-0", "M4-0", "M5-0"): 12}  # 13-1-2 ve 12-13-1 Okey 101'de geçersiz
    assert ev["pair_count"] == 1 and ev["score"] == 12 and not ev["can_open"]


def test_rack_rows_are_independent_blocks():
    # 1. satırın son yuvası ile 2. satırın ilk yuvası aynı blok sayılmaz
    row1 = [None] * 12 + [T("M", 3), T("M", 4), T("M", 5)]
    row2 = [T("M", 6), T("M", 7), T("M", 8)]
    ev = o.evaluate_rack(_slots(row1, row2), OKEY)
    assert sorted(m["score"] for m in ev["melds"]) == [12, 21]


def test_open_thresholds_101_points_and_five_pairs():
    n = None
    big = [T("M", 13), T("M", 12), T("M", 11), n, T("S", 13), T("L", 13), T("K", 13), n, T("S", 12), T("S", 11), T("S", 10), n,
           T("L", 9), T("L", 8), T("L", 7)]
    ev = o.evaluate_rack(_slots(big), OKEY)
    assert ev["score"] == 36 + 39 + 33 + 24 and ev["mode"] == "points" and ev["can_open"]
    pairs = []
    for v in (2, 4, 6, 8, 10):
        pairs += [T("M", v), T("M", v, 1), n]
    ev = o.evaluate_rack(_slots(pairs), OKEY)
    assert ev["pair_count"] == 5 and ev["mode"] == "pairs" and ev["score"] == 0
    pairs4 = pairs[:-3] + []
    ev = o.evaluate_rack(_slots(pairs4[:12]), OKEY)
    assert ev["pair_count"] == 4 and not ev["can_open"]


# ---------------------------------------------------------------- çözücü


def test_best_melds_random_hands_are_valid_disjoint_and_fast():
    rng = random.Random(7)
    worst = 0.0
    for _ in range(80):
        deck = o.new_deck(rng)
        indicator = deck.pop()
        okey = o.okey_for(indicator) if not indicator["joker"] else OKEY
        hand = [deck.pop() for _ in range(22)]
        t0 = time.perf_counter()
        plan = o.best_melds(hand, okey)
        worst = max(worst, time.perf_counter() - t0)
        ids = [t["id"] for g in plan["groups"] for t in g] + [t["id"] for t in plan["rest"]]
        assert sorted(ids) == sorted(t["id"] for t in hand)
        total = 0
        for g in plan["groups"]:
            info = o.classify(g, okey)
            assert info and info["kind"] in {"set", "run"}
            total += info["score"]
        assert total == plan["score"]
    assert worst < 0.5


def test_best_melds_finds_known_partition():
    hand = [T("M", 1), T("M", 2), T("M", 3), T("S", 7), T("L", 7), T("K", 7), T("S", 12), T("S", 13), T("S", 1), T("L", 2)]
    plan = o.best_melds(hand, OKEY)
    # S12-S13-S1 Okey 101'de per değildir: 1-2-3 ve 7'li set kalır.
    assert plan["score"] == 6 + 21 and len(plan["groups"]) == 2
    assert sorted(t["id"] for t in plan["rest"]) == ["L2-0", "S1-0", "S12-0", "S13-0"]


def test_two_real_okeys_are_independent_wilds():
    hand = [T("M", 4), WILD(0), WILD(1)]
    assert o.classify(hand, OKEY) is not None                 # 4 + iki joker (set / seri)
    assert o.classify([T("M", 4), T("S", 4), WILD(0)], OKEY)["kind"] == "set"
    assert o.classify([WILD(0), WILD(1)], OKEY)["kind"] == "pair"
    # Aynı perin iki ucunda ve iki ayrı perde birer joker
    assert o.run_fit([WILD(0), T("M", 6), T("M", 7), WILD(1)], OKEY)[0] == 6 + 7 + 8 + 9  # iki joker de kullanılır; en yüksek puanlı yerleşim
    plan = o.best_melds([T("M", 3), T("M", 4), WILD(0), T("S", 9), T("L", 9), WILD(1)], OKEY)
    assert len(plan["groups"]) == 2 and not plan["rest"]


def test_fake_okey_is_a_plain_tile_not_a_wild():
    fake = {"id": "J0", "c": "J", "v": 0, "joker": True}
    assert not o.is_wild(fake, OKEY)
    assert o.face(fake, OKEY) == ("K", 5)                    # gerçek okeyin yüzünü taşır
    assert o.run_fit([T("K", 4), fake, T("K", 6)], OKEY)[0] == 15
    assert o.classify([fake, T("M", 5), T("S", 5)], OKEY)["kind"] == "set"
    # Sahte okey bir boşluğu "joker gibi" dolduramaz: M3 _ M5 ortasına konan sahte (K5) renk uyuşmaz.
    assert o.run_fit([T("M", 3), fake, T("M", 5)], OKEY) is None


def test_auto_slots_keep_one_gap_and_every_tile_once():
    hand = [T("M", 1), T("M", 2), T("M", 3), T("S", 7), T("L", 7), T("K", 7), T("S", 12), T("S", 13), T("S", 1), T("L", 2), T("L", 9)]
    slots = o.auto_slots(hand, OKEY, "series")
    assert len(slots) == 30 and sorted(i for i in slots if i) == sorted(t["id"] for t in hand)
    by_id = {t["id"]: t for t in hand}
    ev = o.evaluate_rack([by_id.get(i) if i else None for i in slots], OKEY)
    assert len(ev["melds"]) == 2  # S12-S13-S1 Okey 101'de per değildir
    first = slots.index("M1-0")
    assert slots[first + 3] is None  # per sonrası 1 boş yuva
    pair_hand = [T("M", 4), T("M", 4, 1), T("S", 9), T("S", 9, 1), T("L", 1), T("L", 1, 1), T("K", 2)]
    ps = o.auto_slots(pair_hand, OKEY, "pairs")
    ev = o.evaluate_rack([{t["id"]: t for t in pair_hand}.get(i) if i else None for i in ps], OKEY)
    assert ev["pair_count"] == 3


# ---------------------------------------------------------------- masa akışı


def _table(bots: int = 3, bot_delay: float = 0.0):
    games = reset_table_games(bot_delay=bot_delay)
    table = games.tables["okey101"]
    peer = {"name": "Ali", "avatar": ""}
    games.handle("h", peer, {"action": "join", "table_id": "okey101", "seat": 0})
    for _ in range(bots):
        games.handle("h", peer, {"action": "add_bot", "table_id": "okey101"})
    return games, table


def _start(games, table):
    ev = games.handle("h", {"name": "Ali"}, {"action": "start", "table_id": "okey101"})
    assert ev["_fanout"] == "okey101", ev
    assert table["phase"] == "play"
    return ev


def _set_hand(games, table, pid, tiles, stock=None):
    table["hands"][pid] = list(tiles)
    table["secret"]["racks"][pid] = [t["id"] for t in tiles] + [None] * (o.RACK_SIZE - len(tiles))
    if stock is not None:
        table["secret"]["stock"] = list(stock)
    games.okey101._sync(table)


def test_deal_counts_and_per_peer_state_hides_other_hands():
    games, table = _table()
    _start(games, table)
    assert [len(table["hands"][s["id"]]) for s in table["players"]] == [22, 21, 21, 21]
    assert len(table["secret"]["stock"]) == 106 - 1 - 85 == 20
    mine = games.public_state("okey101", "h")
    assert len(mine["hand"]) == 22 and len(mine["rack"]) == 30 and mine["you"] == 0
    spectator = games.public_state("okey101", "")
    assert "hand" not in spectator and "rack" not in spectator and "stock" not in spectator["public"]
    assert all("c" not in str(v) for v in spectator["public"]["hand_counts"].values())


def test_human_flow_draw_discard_then_bots_play_in_background_steps():
    games, table = _table()
    _start(games, table)
    # başlayan (insan) 22 taşla atarak başlar
    err = games.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "draw_stock"})
    assert err["error"] == "Önce taş çekin." or "Şimdi" in err["error"]
    tile = table["hands"]["h"][0]["id"]
    ev = games.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": tile})
    assert ev["_fanout"] == "okey101"
    assert o.current_id(table) != "h" and table["public"]["turn_phase"] == "draw"
    # bot sırası: tek tek adım (çek, ...)
    bot = o.current_id(table)
    n0 = len(table["hands"][bot])
    games.okey101.pump(table, limit=1)
    assert len(table["hands"][bot]) == n0 + 1 or o.current_id(table) != bot
    # tüm botlar insana sıra gelene dek oynar
    games.pump("okey101")
    assert table["phase"] != "play" or o.current_id(table) == "h"


def test_not_your_turn_and_arrange_do_not_leak():
    games, table = _table()
    _start(games, table)
    bot_tile = table["hands"][table["players"][1]["id"]][0]["id"]
    err = games.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": bot_tile})
    assert "error" in err
    assert games.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "arrange", "slots": ["nope"] * 30}) is None
    assert len([i for i in table["secret"]["racks"]["h"] if i]) == 22  # geçersiz yuvalar yok sayılır, taşlar kaybolmaz


def test_draw_from_discard_requires_ability_to_open():
    games, table = _table()
    _start(games, table)
    me = "h"
    table["public"]["turn_phase"] = "draw"
    table["turn"] = 0
    left = o.left_seat(table, 0)
    table["public"]["discards"][str(left)] = [T("S", 2, 1)]
    loose = [T("M", v) for v in (1, 3, 5, 7, 9, 11, 13)] + [T("S", v) for v in (2, 4, 6, 8, 10, 12)] + [T("L", v) for v in (1, 4, 7, 10, 13)] + [T("K", v) for v in (2, 8, 12)]
    _set_hand(games, table, me, loose)
    err = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "draw_discard"})
    assert err["error"] == "Yandan taşı ancak el açabilecekken alabilirsiniz."


def _opening_hand():
    # 101+ puan: M13-12-11, S13 L13 K13, S12-11-10, L9-8-7  (+ fazlalık)
    return [T("M", 13), T("M", 12), T("M", 11), T("S", 13), T("L", 13), T("K", 13), T("S", 12), T("S", 11), T("S", 10),
            T("L", 9), T("L", 8), T("L", 7), T("M", 2), T("S", 4)]


def test_open_attach_and_finish_with_scoring():
    games, table = _table()
    _start(games, table)
    me = "h"
    table["public"]["turn_phase"] = "discard"
    table["turn"] = 0
    hand = _opening_hand() + [T("M", 10)]
    _set_hand(games, table, me, hand)
    slots = [t["id"] for t in hand]
    # aralarında boşluk yok: hepsi tek blok -> açılış yok
    err = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "open", "slots": slots})
    assert "101" in err["error"]
    table["secret"]["okey"] = dict(OKEY)
    by = {t["id"]: t for t in hand}
    groups = [[by[i] for i in ids] for ids in (("M13-0", "M12-0", "M11-0"), ("S13-0", "L13-0", "K13-0"), ("S12-0", "S11-0", "S10-0"), ("L9-0", "L8-0", "L7-0"))]
    laid = o.layout_slots(groups, [by["M2-0"], by["S4-0"], by["M10-0"]], OKEY)
    ev = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "open", "slots": laid})
    assert ev["_fanout"] == "okey101"
    assert table["secret"]["open_mode"][me] == "points"
    opens = table["public"]["opens"][0]
    assert opens["player"] == me and sum(m["score"] for m in opens["melds"]) == 132
    target = next(i for i, m in enumerate(table["secret"]["opened"][me]) if {t["id"] for t in m["tiles"]} == {"M13-0", "M12-0", "M11-0"})
    ev = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "attach", "tile_id": "M10-0", "target": {"player": me, "index": target}})
    assert ev["_fanout"] == "okey101"
    shown = table["public"]["opens"][0]["melds"][target]
    assert [t["fv"] for t in shown["tiles"]] == [10, 11, 12, 13] and shown["score"] == 46
    bad = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "attach", "tile_id": "M2-0", "target": {"player": me, "index": target}})
    assert bad["error"] == "Bu taş bu pere işlemez."
    assert len(table["hands"][me]) == 2  # M2, S4 kaldı


def test_islek_and_okey_discard_penalties():
    """Masadaki pere işlenebilir taş veya gerçek okey atmak (bitiş dışı) +101 yazar."""
    games, table = _table()
    _start(games, table)
    me = "h"
    table["secret"]["okey"] = dict(OKEY)
    table["turn"] = 0
    table["public"]["turn_phase"] = "discard"
    other = next(p["id"] for p in table["players"] if p["id"] != me)
    table["secret"]["open_mode"][other] = "points"
    table["secret"]["opened"][other] = [{"tiles": [T("M", 10), T("M", 11), T("M", 12)], "kind": "run", "score": 33}]
    games.okey101._sync(table)
    _set_hand(games, table, me, [T("M", 13), T("S", 2), T("L", 4)])
    before = table["scores"][me]
    blocked = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "M13-0"})
    assert blocked["error"] == "El açmadan işlek taş atamazsınız."  # eli kapalı oyuncu işlek atamaz
    assert table["scores"][me] == before
    # Yalnız işlek taşı kalan eli kapalı oyuncu atmak zorunda: ceza +101
    _set_hand(games, table, me, [T("M", 13)])
    games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "M13-0"})
    assert table["scores"][me] == before + 101
    assert table["public"]["last_penalty"]["reason"] == "islek"

    games2, t2 = _table()
    _start(games2, t2)
    t2["secret"]["okey"] = dict(OKEY)
    t2["turn"] = 0
    t2["public"]["turn_phase"] = "discard"
    _set_hand(games2, t2, "h", [WILD(), T("S", 2)])
    before2 = t2["scores"]["h"]
    games2.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "K5-0"})
    assert t2["scores"]["h"] == before2 + 101
    assert t2["public"]["last_penalty"]["reason"] == "okey"
    # Eli bitirirken okey atmak ceza değil, -202
    games3, t3 = _table()
    _start(games3, t3)
    t3["secret"]["okey"] = dict(OKEY)
    t3["turn"] = 0
    t3["public"]["turn_phase"] = "discard"
    t3["secret"]["open_mode"]["h"] = "points"
    _set_hand(games3, t3, "h", [WILD()])
    games3.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "K5-0"})
    assert t3["phase"] == "ended"
    assert {r["id"]: r for r in t3["public"]["result"]["rows"]}["h"]["delta"] == -202


def test_finish_scoring_normal_special_and_losers():
    games, table = _table()
    _start(games, table)
    table["secret"]["okey"] = dict(OKEY)
    ids = [s["id"] for s in table["players"]]
    me, b1, b2, b3 = ids
    table["turn"] = 0
    table["public"]["turn_phase"] = "discard"
    table["secret"]["open_mode"][me] = "points"
    table["secret"]["open_mode"][b1] = "points"  # açtı ama bitiremedi
    _set_hand(games, table, me, [T("M", 2)])
    _set_hand(games, table, b1, [T("S", 7), T("L", 3), WILD()])  # 7 + 3 + 101
    _set_hand(games, table, b2, [T("S", 9)])  # açamadı
    _set_hand(games, table, b3, [FAKE()])  # açamadı
    games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "M2-0"})
    assert table["phase"] == "ended"
    rows = {r["id"]: r for r in table["public"]["result"]["rows"]}
    assert rows[me]["delta"] == -101 and rows[me]["winner"]
    assert rows[b1]["delta"] == 7 + 3 + 101
    assert rows[b2]["delta"] == 202 and rows[b3]["delta"] == 202
    assert table["scores"][me] == -101
    # okey atarak bitirme -202
    games2, t2 = _table()
    _start(games2, t2)
    t2["secret"]["okey"] = dict(OKEY)
    t2["turn"] = 0
    t2["public"]["turn_phase"] = "discard"
    t2["secret"]["open_mode"]["h"] = "points"
    _set_hand(games2, t2, "h", [WILD()])
    games2.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "K5-0"})
    assert {r["id"]: r for r in t2["public"]["result"]["rows"]}["h"]["delta"] == -202
    # çiftle açıp bitirme -202
    games3, t3 = _table()
    _start(games3, t3)
    t3["secret"]["okey"] = dict(OKEY)
    t3["turn"] = 0
    t3["public"]["turn_phase"] = "discard"
    t3["secret"]["open_mode"]["h"] = "pairs"
    _set_hand(games3, t3, "h", [T("M", 2)])
    games3.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "M2-0"})
    assert {r["id"]: r for r in t3["public"]["result"]["rows"]}["h"]["delta"] == -202


def test_next_hand_keeps_scores_and_rotates_starter():
    games, table = _table()
    _start(games, table)
    starter = table["secret"]["starter"]
    table["phase"] = "ended"
    table["scores"] = {s["id"]: i * 10 for i, s in enumerate(table["players"])}
    ev = games.handle("h", {}, {"action": "next_hand", "table_id": "okey101"})
    assert ev["_fanout"] == "okey101" and table["phase"] == "play" and table["public"]["round"] == 2
    assert table["secret"]["starter"] != starter
    assert table["scores"][table["players"][2]["id"]] == 20
    assert games.handle("h", {}, {"action": "next_hand", "table_id": "okey101"})["error"] == "El henüz bitmedi."


def test_stock_exhaustion_ends_hand_without_winner():
    games, table = _table()
    _start(games, table)
    table["secret"]["stock"] = []
    tile = table["hands"]["h"][0]["id"]
    games.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": tile})
    assert table["phase"] == "ended" and table["public"]["result"]["draw"] is True
    assert all(r["delta"] >= 0 for r in table["public"]["result"]["rows"])


def test_timeout_autoplays_human_and_never_deadlocks():
    games, table = _table(bots=1)
    _start(games, table)
    table["turn_deadline"] = time.time() - 1  # süre doldu
    assert games.next_due("okey101") == 0
    assert games.run_due("okey101") is True
    assert table["turn"] != 0 or table["phase"] != "play"
    # sıra insanda, çek aşamasında: otomatik çek + at
    games.pump("okey101")
    if table["phase"] == "play":
        assert o.current_id(table) == "h"
        table["turn_deadline"] = time.time() - 1
        before = len(table["hands"]["h"])
        games.run_due("okey101")
        assert table["public"]["discards"]["0"]
        assert len(table["hands"]["h"]) == before  # çekti ve attı


def test_bots_only_games_always_finish_without_exceptions():
    rng_state = random.getstate()
    random.seed(11)
    try:
        for game in range(25):
            games, table = _table()
            _start(games, table)
            steps = 0
            while table["phase"] == "play" and steps < 2500:
                steps += 1
                cur = o.current_id(table)
                if cur == "h":
                    games.okey101.auto_turn(table, "h")
                else:
                    table["bot_at"] = 0.0
                    games.okey101.run_due(table, now=time.time())
            assert table["phase"] == "ended", f"oyun {game} bitmedi (adım {steps})"
            rows = table["public"]["result"]["rows"]
            assert len(rows) == 4
            winner = [r for r in rows if r["winner"]]
            assert len(winner) <= 1
            if winner:
                assert winner[0]["delta"] in (-101, -202)
    finally:
        random.setstate(rng_state)


def test_bot_opens_and_attaches_when_it_can():
    games, table = _table()
    _start(games, table)
    table["secret"]["okey"] = dict(OKEY)
    bot = table["players"][3]["id"]
    table["turn"] = 3
    table["public"]["turn_phase"] = "discard"
    _set_hand(games, table, bot, _opening_hand() + [T("S", 5, 1)])
    games.okey101.pump(table, limit=1)  # tek adım: açar
    assert table["secret"]["open_mode"][bot] == "points"
    assert len(table["hands"][bot]) <= 4


def test_delay_between_bot_steps_is_respected():
    games, table = _table(bot_delay=1.0)
    eng = o.Okey101(bot_delay=0.2)
    games.okey101 = eng
    _start(games, table)
    tile = table["hands"]["h"][0]["id"]
    games.handle("h", {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": tile})
    d = eng.next_due(table)
    assert 0 < d <= 0.21
    assert eng.run_due(table) is False  # vade gelmeden adım yok
    time.sleep(0.25)
    assert eng.run_due(table) is True


# ---------------------------------------------------------------- WebSocket: sürücü ve kişiye özel yayın


def _register(app, username):
    client = TestClient(app)
    client.__enter__()
    response = client.post("/api/auth/register", json={"invite_code": "BCD-2026", "name": username.title(), "title": "Ekip", "username": username, "password": "uzun-sifre-1"})
    assert response.status_code == 200, response.text
    return client


def _recv_until(ws, predicate, limit=60):
    for _ in range(limit):
        event = ws.receive_json()
        if predicate(event):
            return event
    raise AssertionError("beklenen olay gelmedi")


def test_websocket_each_player_gets_own_hand_and_bots_move_in_background():
    reset_hub()
    reset_table_games(bot_delay=0.0)
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"}); d.receive_json()
            a.send_json({"type": "game", "action": "join", "table_id": "okey101", "seat": 0})
            d.send_json({"type": "game", "action": "join", "table_id": "okey101", "seat": 1})
            a.send_json({"type": "game", "action": "add_bot", "table_id": "okey101"})
            a.send_json({"type": "game", "action": "add_bot", "table_id": "okey101"})
            a.send_json({"type": "game", "action": "start", "table_id": "okey101"})
            mine = _recv_until(a, lambda e: e.get("type") == "game" and e.get("state", {}).get("phase") == "play")["state"]
            theirs = _recv_until(d, lambda e: e.get("type") == "game" and e.get("state", {}).get("phase") == "play")["state"]
            assert mine["you"] == 0 and theirs["you"] == 1
            assert len(mine["hand"]) == 22 and len(theirs["hand"]) == 21
            assert {t["id"] for t in mine["hand"]}.isdisjoint({t["id"] for t in theirs["hand"]})
            # Ada atar -> sıra Deniz'de (insan, 30 sn): Deniz'in durumu kendi elini içerir
            tile = mine["hand"][0]["id"]
            a.send_json({"type": "game", "action": "move", "table_id": "okey101", "step": "discard", "tile_id": tile})
            after = _recv_until(d, lambda e: e.get("type") == "game" and e["state"]["public"]["discards"]["0"])["state"]
            assert after["you"] == 1 and len(after["hand"]) == 21
            # Deniz sıraya gelince oyun akışı donmaz: botlar arka planda ilerler
            final = _recv_until(d, lambda e: e.get("type") == "game" and e["state"]["turn"] == 1, limit=200)["state"]
            assert final["you"] == 1 and len(final["hand"]) == 21
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


# ---------------------------------------------------------------- JS ↔ Python eşleşmesi


def _structured_group(rng: random.Random, okey: dict) -> list[dict]:
    """Geçerli ya da geçerliye çok yakın gruplar üretir (seri/küme, joker, sahte okey)."""
    deck = o.new_deck(rng)
    pick = rng.random()
    if pick < 0.45:  # seri
        color = rng.choice(o.COLORS)
        start = rng.randint(1, 12)
        length = rng.randint(3, 6)
        values = [((start + i - 1) % 13) + 1 for i in range(length)]
        tiles = [next(t for t in deck if t["c"] == color and t["v"] == v) for v in values]
    elif pick < 0.8:  # küme
        value = rng.randint(1, 13)
        colors = rng.sample(o.COLORS, rng.choice([3, 3, 4]))
        tiles = [next(t for t in deck if t["c"] == c and t["v"] == value) for c in colors]
    else:
        tiles = rng.sample(deck, rng.randint(2, 5))
    wilds = [t for t in o.new_deck(rng) if o.is_wild(t, okey)]
    fakes = [t for t in o.new_deck(rng) if t["joker"]]
    for _ in range(rng.randint(0, 2)):
        if tiles and rng.random() < 0.5:
            tiles[rng.randrange(len(tiles))] = rng.choice(wilds + fakes)
    seen, out = set(), []
    for t in tiles:
        if t["id"] not in seen:
            seen.add(t["id"])
            out.append(t)
    rng.shuffle(out)
    return out


def test_js_rules_match_python_engine(tmp_path):
    import json
    import shutil
    import subprocess
    from pathlib import Path

    node = shutil.which("node")
    if not node:
        pytest.skip("node yok")
    rng = random.Random(2026)
    cases = []
    for _ in range(600):
        okey = {"c": rng.choice(o.COLORS), "v": rng.randint(1, 13)}
        group = _structured_group(rng, okey)
        info = o.classify(group, okey)
        cases.append({"kind": "group", "okey": okey, "tiles": group, "expected": info})
    for _ in range(200):
        okey = {"c": rng.choice(o.COLORS), "v": rng.randint(1, 13)}
        deck = o.new_deck(rng)
        slots = [None] * o.RACK_SIZE
        pool = [deck.pop() for _ in range(22)]
        # rastgele bloklar: yapılandırılmış gruplar + boşluklar
        pos = 0
        used = set()
        while pos < o.RACK_SIZE - 6:
            g = [t for t in _structured_group(rng, okey) if t["id"] not in used]
            used.update(t["id"] for t in g)
            row_end = (pos // o.RACK_COLS + 1) * o.RACK_COLS
            if pos + len(g) > row_end:
                pos = row_end
                continue
            for t in g:
                slots[pos] = t
                pos += 1
            pos += rng.randint(0, 2)
        ev = o.evaluate_rack(slots, okey)
        expected = {"score": ev["score"], "pairCount": ev["pair_count"], "mode": ev["mode"],
                    "melds": [[m["start"], m["end"], m["kind"], m["score"]] for m in ev["melds"]]}
        cases.append({"kind": "rack", "okey": okey, "slots": slots, "expected": expected})
    data = tmp_path / "cases.json"
    data.write_text(json.dumps(cases))
    script = tmp_path / "check.js"
    script.write_text(
        'const fs=require("fs");const R=require(process.argv[2]);const cases=JSON.parse(fs.readFileSync(process.argv[3],"utf8"));'
        'let bad=[];cases.forEach((c,i)=>{let got;'
        'if(c.kind==="group"){got=R.classify(c.tiles,c.okey);}'
        'else{const ev=R.evaluateRack(c.slots,c.okey);got={score:ev.score,pairCount:ev.pairCount,mode:ev.mode,melds:ev.melds.map(m=>[m.start,m.end,m.kind,m.score])};}'
        'if(JSON.stringify(got)!==JSON.stringify(c.expected))bad.push({i,kind:c.kind,got,expected:c.expected});});'
        'console.log(JSON.stringify({total:cases.length,bad:bad.slice(0,3),badCount:bad.length}));'
    )
    rules = Path(__file__).resolve().parents[1] / "static" / "okey101_rules.js"
    out = subprocess.run([node, str(script), str(rules), str(data)], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    report = json.loads(out.stdout)
    assert report["badCount"] == 0, report
    assert sum(1 for c in cases if c["kind"] == "group" and c["expected"]) > 100  # örneklem gerçekten geçerli per içeriyor


def _block_kind(tiles):
    ev = o.evaluate_rack(_slots(tiles), OKEY)
    return (ev["melds"][0]["kind"], ev["melds"][0]["score"]) if ev["melds"] else None


def test_okey_position_in_rack_run_decides_value():
    # Okey perin başında / ortasında / sonunda temsil ettiği sayıya göre puanlanır.
    assert _block_kind([WILD(0), T("M", 2), T("M", 3)]) == ("run", 6)        # Okey = 1
    assert _block_kind([T("M", 11), T("M", 12), WILD(0)]) == ("run", 36)     # Okey = 13
    assert _block_kind([T("M", 4), WILD(0), T("M", 6)]) == ("run", 15)       # Okey = 5
    assert _block_kind([T("M", 6), WILD(0), T("M", 4)]) == ("run", 15)       # alçalan dizilim
    # 1'in altı ve 13'ün üstü yoktur
    assert _block_kind([WILD(0), T("M", 1), T("M", 2)]) is None
    assert _block_kind([T("M", 12), T("M", 13), WILD(0)]) is None
    assert _block_kind([T("M", 13), T("M", 12), WILD(0)]) == ("run", 36)      # 13-12-11 alçalan
    # Çift okey: iki ucunda ve yanyana
    assert _block_kind([WILD(0), T("M", 6), T("M", 7), WILD(1)]) == ("run", 5 + 6 + 7 + 8)
    assert _block_kind([T("M", 5), WILD(0), WILD(1)]) is not None
    # Çift: [Taş + Okey] ve [Okey + Okey]
    ev = o.evaluate_rack(_slots([T("M", 5), WILD(0), None, WILD(1), WILD(2) if False else T("S", 9), None, T("S", 9, 1), T("L", 2)]), OKEY)
    assert ev["pair_count"] == 2
    ev = o.evaluate_rack(_slots([WILD(0), WILD(1)]), OKEY)
    assert ev["pair_count"] == 1


def test_auto_layout_places_okey_where_it_counts():
    hand = [T("M", 2), T("M", 3), T("M", 4), WILD(0), T("S", 7), T("L", 7), T("K", 7), T("L", 9), T("L", 10), T("L", 11), WILD(1), T("S", 1)]
    slots = o.auto_slots(hand, OKEY, "series")
    by_id = {t["id"]: t for t in hand}
    ev = o.evaluate_rack([by_id.get(i) if i else None for i in slots], OKEY)
    laid = {i for m in ev["melds"] for i in m["ids"]}
    plan = o.best_melds(hand, OKEY, "cover")  # Seri Diz en çok taşı kapsayan bölümü dizer
    assert ev["score"] == plan["score"] and len(laid) == plan["covered"]


# ---------------------------------------------------------------- Düz Okey (klasik varyant)


def _classic_table(bots: int = 3):
    from api.table_games import reset_table_games
    games = reset_table_games(bot_delay=0.0)
    table = games.tables["duzokey"]
    games.handle("h1", {"name": "Ali", "avatar": "", "user_id": "ali"}, {"action": "join", "table_id": "duzokey"})
    games.handle("h1", {"name": "Ali", "avatar": "", "user_id": "ali"}, {"action": "start", "table_id": "duzokey", "fill_bots": True})
    return games, table


def test_classic_deals_14_tiles_and_starts_with_20_points():
    games, table = _classic_table()
    assert table["kind"] == "duzokey" and table["phase"] == "play"
    sizes = sorted(len(h) for h in table["hands"].values())
    assert sizes == [14, 14, 14, 15]
    assert all(v == 20 for v in table["scores"].values())


def test_classic_has_no_opening_and_finish_checks_14_tiles():
    games, table = _classic_table()
    engine = games.okey101
    pid = o.current_id(table)
    okey = table["secret"]["okey"]
    for call in (lambda: engine.open_hand(table, pid), lambda: engine.attach(table, pid, "x", pid, 0)):
        try:
            call()
        except o.RuleError:
            pass
        else:
            raise AssertionError("Düz Okey'de el açılmamalı")
    ok = {"c": "K", "v": 5}
    mk = lambda c, v, i=0: {"id": f"{c}{v}-{i}", "c": c, "v": v, "joker": False}
    wild = lambda i: mk("K", 5, i)
    # 11-12-13 serisi + iki gerçek okey ayrı perlerde (seri ve 4'lü set) + düz seri
    hand = [mk("M", 11), mk("M", 12), mk("M", 13), mk("S", 3), mk("S", 4), wild(0),
            mk("L", 9), mk("K", 9), wild(1), mk("S", 9), mk("L", 2), mk("L", 3), mk("L", 4), mk("L", 5)]
    assert engine.classic_can_finish(hand, ok)
    # 12-13-1 ve 13-1-2 hiçbir modda geçersiz
    assert not engine.classic_can_finish([mk("M", 12), mk("M", 13), mk("M", 1)] + [mk("S", 3), mk("S", 4), mk("S", 5)] + [mk("L", v) for v in (6, 7, 8)] + [mk("K", v) for v in (9, 10, 11)] + [mk("L", 1), mk("L", 12)], ok)
    bad = [mk("M", 13), mk("M", 1), mk("M", 2)] + [mk("S", v) for v in (3, 4, 5)] + [mk("L", v) for v in (6, 7, 8)] + [mk("K", v) for v in (9, 10, 11)] + [mk("L", 1), mk("L", 12)]
    assert len(bad) == 14 and not engine.classic_can_finish(bad, ok)
    # 7 çift (okey tekleri tamamlar)
    pairs = [mk("M", 2), mk("M", 2, 1), mk("S", 4), mk("S", 4, 1), mk("L", 6), mk("L", 6, 1), mk("K", 7), mk("K", 7, 1),
             mk("M", 9), mk("M", 9, 1), mk("S", 11), wild(0), wild(1), mk("L", 13)]
    assert engine.classic_can_finish(pairs, ok)


def test_classic_finish_reveals_hand_and_applies_20_point_penalties():
    games, table = _classic_table()
    engine = games.okey101
    pid = o.current_id(table)
    table["secret"]["okey"] = {"c": "S", "v": 1}
    table["public"]["okey"] = {"c": "S", "v": 1}
    mk = lambda c, v, i=0: {"id": f"{c}{v}-{i}", "c": c, "v": v, "joker": False}
    hand = [mk("M", 3), mk("M", 4), mk("M", 5), mk("S", 7), mk("S", 8), mk("S", 9),
            mk("L", 10), mk("L", 11), mk("L", 12), mk("L", 13), mk("K", 2), mk("K", 3), mk("K", 4), mk("K", 5), mk("M", 9)]
    table["hands"][pid] = hand
    table["secret"]["racks"][pid] = [t["id"] for t in hand] + [None] * (o.RACK_SIZE - len(hand))
    table["public"]["turn_phase"] = "discard"
    before = dict(table["scores"])
    engine.finish(table, pid, "")  # M9 atılınca kalan 14 taş geçerli
    assert table["phase"] == "ended" and table["public"]["result"]["winner"] == pid
    mine = next(x for x in table["public"]["opens"] if x["player"] == pid)
    assert sum(len(m["tiles"]) for m in mine["melds"]) == 14  # el masa ortasında açıldı
    losers = [k for k in table["scores"] if k != pid]
    assert all(table["scores"][k] == before[k] - 2 for k in losers) and table["scores"][pid] == before[pid]


def test_classic_full_game_with_bots_terminates_cleanly():
    games, table = _classic_table()
    engine = games.okey101
    for _ in range(600):
        if table["phase"] != "play":
            break
        pid = o.current_id(table)
        seat = o._player(table, o.current_seat(table))
        if seat.get("bot"):
            engine.bot_step(table, pid)
        else:
            engine.auto_turn(table, pid)
        sizes = [len(h) for h in table["hands"].values()]
        assert all(n in (13, 14, 15) for n in sizes), sizes
    assert table["phase"] == "ended"
    assert table["public"]["result"] is not None


def test_table_slot_is_stored_and_exposed_to_spectators():
    from api.table_games import reset_table_games
    games = reset_table_games(bot_delay=0.0)
    peer = {"name": "Ali", "avatar": "", "user_id": "ali"}
    games.handle("h1", peer, {"action": "join", "table_id": "okey101", "slot": "masa2"})
    games.handle("h1", peer, {"action": "start", "table_id": "okey101", "fill_bots": True, "slot": "masa2"})
    spectator = games.public_state("okey101", "")
    assert spectator["slot"] == "masa2" and spectator["phase"] == "play" and "hand" not in spectator
    # İzleyici elleri göremez ama taş sayılarını, desteyi, gösterge ve atış yığınlarını görür.
    assert spectator["public"]["hand_counts"] and spectator["public"]["indicator"] and "discards" in spectator["public"]
    # Geçersiz slot adı kabul edilmez
    games.handle("h1", peer, {"action": "join", "table_id": "duzokey", "slot": "../x"})
    assert games.public_state("duzokey", "")["slot"] == ""


# ---------------------------------------------------------------- masa izolasyonu ve temizlik


def _join(games, pid, table_id, slot="", start=False, bots=True):
    peer = {"name": pid, "avatar": "", "user_id": pid}
    games.handle(pid, peer, {"action": "join", "table_id": table_id, "slot": slot})
    if start:
        return games.handle(pid, peer, {"action": "start", "table_id": table_id, "fill_bots": bots})
    return None


def test_slot_tables_are_independent_and_empty_slot_is_lobby():
    games = reset_table_games(bot_delay=0.0)
    _join(games, "ali", "duzokey@masa1", start=True)
    one = games.tables["duzokey@masa1"]
    assert one["phase"] == "play" and one["slot"] == "masa1"
    # Başka masa: boş (ali'nin elini görmez), bağımsız kurulur
    _join(games, "veli", "duzokey@masa2")
    two = games.tables["duzokey@masa2"]
    assert two["phase"] == "lobby" and not two["hands"]
    assert games.public_state("duzokey@masa2", "veli").get("hand") is None
    _join(games, "veli", "duzokey@masa2", start=True)
    assert two["phase"] == "play" and one["phase"] == "play"
    assert set(games.snapshot()) >= {"duzokey@masa1", "duzokey@masa2"}
    # Farklı tür aynı masa numarası da bağımsız
    _join(games, "can", "okey101@masa1")
    assert games.tables["okey101@masa1"]["phase"] == "lobby"
    assert games.handle("x", {}, {"action": "state", "table_id": "nope@masa1"})["error"] == "Masa bulunamadı."
    assert games.handle("x", {}, {"action": "state", "table_id": "duzokey@../x"})["error"] == "Masa bulunamadı."


def test_leaving_last_human_wipes_table_bots_and_tiles():
    games = reset_table_games(bot_delay=0.0)
    _join(games, "ali", "okey101@masa3", start=True)
    table = games.tables["okey101@masa3"]
    assert table["phase"] == "play" and any(p and p["bot"] for p in table["players"])
    games.handle("ali", {"name": "ali"}, {"action": "leave", "table_id": "okey101@masa3"})
    assert table["phase"] == "lobby"
    assert table["players"] == [None] * 4
    assert not table["hands"] and not table["secret"] and not table["public"]
    assert "okey101@masa3" not in games.snapshot()  # boş masa listelenmez
    # İki insan varken biri kalkarsa el biter ama masa dolu kalır; ikincisi kalkınca tamamen boşalır.
    _join(games, "a", "duzokey@masa1")
    _join(games, "b", "duzokey@masa1")
    games.handle("a", {}, {"action": "leave", "table_id": "duzokey@masa1"})
    assert any(p and p["id"] == "b" for p in games.tables["duzokey@masa1"]["players"])
    games.handle("b", {}, {"action": "leave", "table_id": "duzokey@masa1"})
    assert games.tables["duzokey@masa1"]["players"] == [None] * 4


def test_disconnect_wipes_table():
    games = reset_table_games(bot_delay=0.0)
    _join(games, "ali", "duzokey@masa1", start=True)
    games.detach_peer("ali")
    assert games.tables["duzokey@masa1"]["players"] == [None] * 4
    assert games.tables["duzokey@masa1"]["hands"] == {}


# ---------------------------------------------------------------- yeni kural ayrıntıları


def test_fake_okey_is_exactly_the_real_okey_face():
    # Gösterge K9 -> okey K10; sahte okey tam K10 yüzünü taşır, başka taşın yerine geçmez.
    okey = o.okey_for({"c": "K", "v": 9})
    assert okey == {"c": "K", "v": 10}
    assert o.okey_for({"c": "S", "v": 13}) == {"c": "S", "v": 1}
    fake = {"id": "J0", "c": "J", "v": 0, "joker": True}
    assert o.face(fake, okey) == ("K", 10)
    assert not o.is_wild(fake, okey)
    # K9-K10(sahte)-K11 seri olur, K9-K10(sahte)-K12 olmaz
    assert o.run_fit([T("K", 9), fake, T("K", 11)], okey) is not None
    assert o.run_fit([T("K", 9), fake, T("K", 12)], okey) is None
    # İki gerçek okey ayrı ayrı joker
    w0, w1 = {"id": "K10-0", "c": "K", "v": 10, "joker": False}, {"id": "K10-1", "c": "K", "v": 10, "joker": False}
    assert o.classify([T("M", 4), w0, T("M", 6)], okey)["kind"] == "run"
    assert o.classify([T("M", 7), T("S", 7), w1], okey)["kind"] == "set"
    assert o.set_fit([T("M", 7), T("M", 7, 1), T("S", 7)], okey) is None  # aynı renk iki kez


def test_side_pick_must_be_used_and_unopened_cannot_discard_islek():
    games, table = _table()
    _start(games, table)
    me = "h"
    table["secret"]["okey"] = dict(OKEY)
    # Sol oyuncunun attığı taş; eli kapalı oyuncu açamıyorsa almaz (var olan kural)
    table["turn"] = 0
    table["public"]["turn_phase"] = "draw"
    left = o.left_seat(table, 0)
    table["public"]["discards"][str(left)] = [T("M", 7)]
    _set_hand(games, table, me, [T("S", 2), T("L", 4), T("K", 9)])
    err = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "draw_discard"})
    assert err["error"] == "Yandan taşı ancak el açabilecekken alabilirsiniz."
    # Açmış oyuncu: işlenemeyen yan taşı alamaz
    table["secret"]["open_mode"][me] = "points"
    table["secret"]["opened"][me] = [{"tiles": [T("M", 10), T("M", 11), T("M", 12)], "kind": "run", "score": 33}]
    games.okey101._sync(table)
    err = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "draw_discard"})
    assert "yandan almayın" in err["error"]
    # İşlenebilen taş alınır; kullanılmadan atılamaz
    table["public"]["discards"][str(left)] = [T("M", 9)]
    _set_hand(games, table, me, [T("S", 2), T("L", 4)])
    ev = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "draw_discard"})
    assert ev.get("error") is None
    held = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "S2-0"})
    assert held["error"] == "Yandan aldığınız taşı açmalı ya da işlemelisiniz."
    games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "attach", "tile_id": "M9-0", "target": {"player": me, "index": 0}})
    done = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "S2-0"})
    assert done.get("error") is None
    # Açmış oyuncu işlek taşı cezasız bırakır
    table["turn"] = 0
    table["public"]["turn_phase"] = "discard"
    _set_hand(games, table, me, [T("M", 13), T("S", 5)])
    before = table["scores"][me]
    games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "discard", "tile_id": "M13-0"})
    assert table["scores"][me] == before


def test_points_opener_lays_pairs_and_attaches_to_pair_melds():
    games, table = _table()
    _start(games, table)
    me = "h"
    table["secret"]["okey"] = dict(OKEY)
    table["turn"] = 0
    table["public"]["turn_phase"] = "discard"
    other = next(p["id"] for p in table["players"] if p["id"] != me)
    table["secret"]["open_mode"][me] = "points"
    table["secret"]["opened"][me] = [{"tiles": [T("M", 10), T("M", 11), T("M", 12)], "kind": "run", "score": 33}]
    _set_hand(games, table, me, [T("K", 8), T("K", 8, 1), T("S", 2), WILD(0), T("L", 4), T("S", 9)])
    games.okey101._sync(table)
    # Masada çift açan yokken indirilemez
    err = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "lay_pairs"})
    assert err["error"] == "Masada henüz çift açan yok."
    table["secret"]["open_mode"][other] = "pairs"
    table["secret"]["opened"][other] = [{"tiles": [T("M", 6), T("M", 6, 1)], "kind": "pair", "score": 0}]
    games.okey101._sync(table)
    ev = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "lay_pairs"})
    assert ev.get("error") is None, ev
    laid = [m for m in table["secret"]["opened"][me] if m["kind"] == "pair"]
    assert laid and {t["id"] for m in laid for t in m["tiles"]} >= {"K8-0", "K8-1"}
    assert "çift indirdi" in " ".join(table["log"])
    # Başkasının çiftine aynı yüzlü taş işlenir, farklı taş işlenmez
    table["public"]["turn_phase"] = "discard"
    _set_hand(games, table, me, [T("M", 6, 0, ) | {"id": "M6-9"}, T("S", 2), T("L", 4)])
    bad = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "attach", "tile_id": "S2-0", "target": {"player": other, "index": 0}})
    assert bad["error"] == "Bu taş bu çifte işlemez."
    ok = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "attach", "tile_id": "M6-9", "target": {"player": other, "index": 0}})
    assert ok.get("error") is None, ok
    assert len(table["secret"]["opened"][other][0]["tiles"]) == 3
    # Çiftle açan oyuncu işleyemez / indiremez (yalnız seri açanlar)
    table["secret"]["open_mode"][me] = "pairs"
    table["public"]["turn_phase"] = "discard"
    again = games.handle(me, {}, {"action": "move", "table_id": "okey101", "step": "lay_pairs"})
    assert again["error"].startswith("Çift indirmek için")


# ---------------------------------------------------------------- çok oyunculu masa akışı


def _peer(name):
    return {"name": name, "avatar": "", "user_id": name}


def test_lobby_two_humans_pick_their_chairs_and_start_together():
    games = reset_table_games(bot_delay=0.0)
    tid = "duzokey@masa1"
    games.handle("a", _peer("a"), {"action": "join", "table_id": tid, "seat": 0})
    games.handle("b", _peer("b"), {"action": "join", "table_id": tid, "seat": 2})
    table = games.tables[tid]
    assert [p and p["id"] for p in table["players"]] == ["a", None, "b", None]
    assert table["phase"] == "lobby"
    # Bekleme salonunda bot koltuğunu insan alabilir
    games.handle("a", _peer("a"), {"action": "add_bot", "table_id": tid})
    assert table["players"][1]["bot"]
    games.handle("c", _peer("c"), {"action": "join", "table_id": tid, "seat": 1})
    assert table["players"][1]["id"] == "c"
    # Başlat: botla doldurmadan, üç insanla
    ev = games.handle("b", _peer("b"), {"action": "start", "table_id": tid})
    assert ev.get("error") is None and table["phase"] == "play"
    assert set(table["hands"]) == {"a", "b", "c"}
    # Katılan oyuncu elden önce ayrılır: kalanlar oynamaya devam eder, ayrılanın yerine bot geçer
    mine = [t["id"] for t in table["hands"]["c"]]
    games.handle("c", _peer("c"), {"action": "leave", "table_id": tid})
    assert table["phase"] == "play"
    bot = table["players"][1]
    assert bot["bot"] and [t["id"] for t in table["hands"][bot["id"]]] == mine
    assert "c" not in table["hands"] and "c" not in table["secret"]["racks"] and "c" not in table["scores"]
    # Son insanlar da çıkınca masa tamamen boşalır
    games.handle("a", _peer("a"), {"action": "leave", "table_id": tid})
    assert table["phase"] == "play"
    games.handle("b", _peer("b"), {"action": "leave", "table_id": tid})
    assert table["players"] == [None] * 4 and table["phase"] == "lobby" and not table["hands"]


def test_human_can_take_over_a_bot_seat_mid_hand_keeping_its_hand():
    games = reset_table_games(bot_delay=0.0)
    tid = "okey101@masa2"
    games.handle("a", _peer("a"), {"action": "join", "table_id": tid, "seat": 0})
    games.handle("a", _peer("a"), {"action": "start", "table_id": tid, "fill_bots": True})
    table = games.tables[tid]
    assert table["phase"] == "play"
    bot_id = table["players"][2]["id"]
    bot_hand = [t["id"] for t in table["hands"][bot_id]]
    # İnsanın koltuğu devralınamaz, boş olmayan bot koltuğu devralınır
    assert games.handle("b", _peer("b"), {"action": "take_seat", "table_id": tid, "seat": 0})["error"] == "Bu koltuk bota ait değil."
    ev = games.handle("b", _peer("b"), {"action": "take_seat", "table_id": tid, "seat": 2})
    assert ev.get("error") is None, ev
    assert table["players"][2]["id"] == "b" and not table["players"][2]["bot"]
    assert [t["id"] for t in table["hands"]["b"]] == bot_hand and bot_id not in table["hands"]
    assert bot_id not in table["secret"]["racks"] and "b" in table["secret"]["racks"]
    view = games.public_state(tid, "b")
    assert view["you"] == 2 and [t["id"] for t in view["hand"]] == bot_hand
    # Başkasının görünümünde b'nin eli yok
    assert "hand" not in games.public_state(tid, "a") or all(t["id"] not in bot_hand for t in games.public_state(tid, "a")["hand"])
    # El başlamamış masada take_seat yoktur
    assert games.handle("z", _peer("z"), {"action": "take_seat", "table_id": "okey101@masa9", "seat": 1})["error"] == "El başlamadı; masaya normal katılın."


def test_pisti_table_supports_the_same_multiplayer_flow():
    games = reset_table_games(bot_delay=0.0)
    tid = "pisti@masa3"
    games.handle("a", _peer("a"), {"action": "join", "table_id": tid, "seat": 0})
    games.handle("a", _peer("a"), {"action": "start", "table_id": tid, "fill_bots": True})
    table = games.tables[tid]
    assert table["phase"] == "play"
    hand = [c["id"] for c in table["hands"][table["players"][1]["id"]]]
    ev = games.handle("b", _peer("b"), {"action": "take_seat", "table_id": tid, "seat": 1})
    assert ev.get("error") is None, ev
    assert ev["_fanout"] == tid  # Pişti/Tavla olayları da kişiye özel yayılır (hamle sahibinin eli herkese gitmez)
    assert "hand" not in games.public_state(tid, "")
    view = games.public_state(tid, "b")
    assert view["you"] == 1 and [c["id"] for c in view["hand"]] == hand
    games.handle("b", _peer("b"), {"action": "leave", "table_id": tid})
    assert table["phase"] == "play" and table["players"][1]["bot"]
