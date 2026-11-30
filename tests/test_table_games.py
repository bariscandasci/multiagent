"""Okey / 101 / Pişti / Tavla kural motoru testleri."""

from __future__ import annotations

import api.table_games as tg
from api.table_games import (
    TableGames,
    RACK_SIZE,
    _empty_rack,
    _hand_can_finish_okey,
    _hand_is_pairs_finish,
    _can_partition_melds,
    _is_meld,
    _is_run,
    _is_set,
    _normalize_tile,
    reset_table_games,
)


def _peer(name: str = "P") -> dict:
    return {"name": name, "avatar": ""}


def _start_okey(kind: str = "okey", humans: int = 1, bots: int = 1) -> tuple[TableGames, dict, str]:
    games = reset_table_games(bot_delay=0.0)
    table = games.tables[kind]
    human_id = "human-1"
    games.handle(human_id, _peer("Ali"), {"action": "join", "table_id": kind})
    for _ in range(bots):
        games.handle(human_id, _peer("Ali"), {"action": "add_bot", "table_id": kind})
    if humans > 1:
        games.handle("human-2", _peer("Ayşe"), {"action": "join", "table_id": kind})
    event = games.handle(human_id, _peer("Ali"), {"action": "start", "table_id": kind})
    assert event and event.get("action") == "started"
    return games, table, human_id


def test_tile_deck_has_106():
    deck = tg._tile_deck()
    assert len(deck) == 106
    assert sum(1 for t in deck if t.get("joker")) == 2


def test_okey_indicator_next_value_wraps():
    games, table, human = _start_okey("okey", bots=3)
    ind = table["public"]["indicator"]
    okey = table["public"]["okey"]
    expect = 1 if ind["v"] == 13 else ind["v"] + 1
    assert okey["c"] == ind["c"]
    assert okey["v"] == expect
    starter = table["players"][table["turn"]]
    assert starter is not None
    counts = [len(table["hands"][p["id"]]) for p in table["players"] if p]
    assert 15 in counts
    assert counts.count(14) == 3


def test_okey_draw_required_before_discard():
    games = reset_table_games(0.0)
    kind = "okey"
    games.handle("h1", _peer("A"), {"action": "join", "table_id": kind})
    games.handle("h1", _peer("A"), {"action": "add_bot", "table_id": kind})
    # İkinci insan ekle ki bot hemen oynamasın — turn human'da kalsın
    games.handle("h2", _peer("B"), {"action": "join", "table_id": kind})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": kind})
    table = games.tables[kind]
    # Botlar doldurulmasın diye sadece 2 insan; sıra starter'da discard
    starter = table["players"][table["turn"]]["id"]
    if table["public"]["turn_phase"] == "discard":
        err = games.handle(starter, _peer("X"), {"action": "move", "table_id": kind, "step": "draw_stock"})
        assert err.get("error")
        hand = table["hands"][starter]
        ok = games.handle(starter, _peer("X"), {"action": "move", "table_id": kind, "step": "discard", "tile_id": hand[0]["id"]})
        assert not ok.get("error")
        assert table["public"]["turn_phase"] == "draw"


def test_okey_cannot_discard_without_draw_when_in_draw_phase():
    games = reset_table_games(0.0)
    kind = "okey"
    games.handle("h1", _peer("A"), {"action": "join", "table_id": kind})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": kind})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": kind})
    table = games.tables[kind]
    # Starter discard yapsın
    starter = table["players"][table["turn"]]["id"]
    if table["public"]["turn_phase"] == "discard":
        games.handle(starter, _peer("A"), {"action": "move", "table_id": kind, "step": "discard", "tile_id": table["hands"][starter][0]["id"]})
    current = table["players"][table["turn"]]["id"]
    assert table["public"]["turn_phase"] == "draw"
    hand = table["hands"][current]
    err = games.handle(current, _peer("X"), {"action": "move", "table_id": kind, "step": "discard", "tile_id": hand[0]["id"]})
    assert err.get("error")
    ok = games.handle(current, _peer("X"), {"action": "move", "table_id": kind, "step": "draw_stock"})
    assert not ok.get("error")
    assert table["public"]["turn_phase"] == "discard"


def test_run_12_13_1_valid_13_1_2_invalid():
    okey = {"c": "K", "v": 5}
    run_ok = [
        _normalize_tile({"id": "a", "c": "M", "v": 12, "joker": False}, okey),
        _normalize_tile({"id": "b", "c": "M", "v": 13, "joker": False}, okey),
        _normalize_tile({"id": "c", "c": "M", "v": 1, "joker": False}, okey),
    ]
    assert _is_run(run_ok)
    run_bad = [
        _normalize_tile({"id": "a", "c": "M", "v": 13, "joker": False}, okey),
        _normalize_tile({"id": "b", "c": "M", "v": 1, "joker": False}, okey),
        _normalize_tile({"id": "c", "c": "M", "v": 2, "joker": False}, okey),
    ]
    assert not _is_run(run_bad)


def test_set_and_joker_meld():
    okey = {"c": "K", "v": 7}
    group = [
        _normalize_tile({"id": "1", "c": "K", "v": 4, "joker": False}, okey),
        _normalize_tile({"id": "2", "c": "M", "v": 4, "joker": False}, okey),
        _normalize_tile({"id": "K7-0", "c": "K", "v": 7, "joker": False}, okey),  # gerçek okey = joker
    ]
    assert _is_set(group)
    assert _is_meld(group)


def test_hand_seven_pairs_and_finish():
    okey = {"c": "S", "v": 3}
    hand = []
    for i, (c, v) in enumerate([("K", 1), ("K", 1), ("M", 2), ("M", 2), ("S", 4), ("S", 4), ("L", 5), ("L", 5), ("K", 6), ("K", 6), ("M", 8), ("M", 8), ("S", 9), ("S", 9)]):
        hand.append({"id": f"{c}{v}-{i}", "c": c, "v": v, "joker": False})
    assert _hand_can_finish_okey(hand, okey)
    assert _hand_is_pairs_finish(hand, okey)


def test_fake_okey_is_not_a_joker_but_real_okey_is():
    okey = {"c": "K", "v": 8}
    fake = _normalize_tile({"id": "J0", "c": "J", "v": 0, "joker": True}, okey)
    assert not fake.get("wild")  # sahte okey sıradan taş: yalnız okeyin yüzünü taşır
    assert fake["c"] == "K" and fake["v"] == 8
    real = _normalize_tile({"id": "K8-0", "c": "K", "v": 8, "joker": False}, okey)
    assert real.get("wild")
    two_colors = [
        _normalize_tile({"id": "1", "c": "M", "v": 5, "joker": False}, okey),
        _normalize_tile({"id": "2", "c": "S", "v": 5, "joker": False}, okey),
    ]
    assert _is_set(two_colors + [real])
    assert not _is_set(two_colors + [fake])  # K8 5'lerle set olmaz


def test_joker_run_and_pairs_with_wild():
    okey = {"c": "L", "v": 2}
    run = [
        _normalize_tile({"id": "a", "c": "M", "v": 4, "joker": False}, okey),
        _normalize_tile({"id": "L2-0", "c": "L", "v": 2, "joker": False}, okey),  # gerçek okey
        _normalize_tile({"id": "c", "c": "M", "v": 6, "joker": False}, okey),
    ]
    assert _is_run(run)
    hand = []
    pairs = [("K", 1), ("K", 1), ("M", 3), ("M", 3), ("S", 4), ("S", 4), ("L", 7), ("L", 7), ("K", 9), ("K", 9), ("M", 10), ("M", 10)]
    for i, (c, v) in enumerate(pairs):
        hand.append({"id": f"{c}{v}-{i}", "c": c, "v": v, "joker": False})
    hand.append({"id": "S11-0", "c": "S", "v": 11, "joker": False})
    hand.append({"id": "L2-1", "c": "L", "v": 2, "joker": False})  # gerçek okey teki tamamlar
    assert _hand_is_pairs_finish(hand, okey)


def test_classic_okey_rack_and_auto_arrange():
    games, table, human = _start_okey("okey", bots=3)
    state = games.public_state("okey", human)
    assert "rack" in state
    assert len(state["rack"]) == 30
    event = games.handle(human, _peer("Ali"), {"action": "move", "table_id": "okey", "step": "auto_arrange", "mode": "series"})
    assert not event.get("error")
    rack = games.public_state("okey", human)["rack"]
    assert len(rack) == 30
    filled = [t for t in rack if t]
    assert len(filled) == len(table["hands"][human])




def _tile(tid: str, c: str, v: int, joker: bool = False, okey=None):
    okey = okey or {"c": "K", "v": 5}
    return {
        "id": tid,
        "c": c,
        "v": v,
        "joker": joker,
        "is_okey": (not joker) and c == okey["c"] and v == okey["v"],
    }








def test_okey_timeout_draws_then_discards():
    games = reset_table_games(0.0)
    kind = "okey"
    games.handle("h1", _peer("A"), {"action": "join", "table_id": kind, "turn_seconds": 15})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": kind})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": kind, "turn_seconds": 15})
    table = games.tables[kind]
    assert table["turn_seconds"] == 15
    assert table["public"]["turn_deadline"] > 0
    assert table["public"]["deal_seq"] >= 1
    # Starter discard fazında — timeout gereksiz taşı atsın
    starter = table["players"][table["turn"]]["id"]
    assert table["public"]["turn_phase"] == "discard"
    before = len(table["hands"][starter])
    prev_deadline = table["turn_deadline"]
    event = games.handle(starter, _peer("X"), {"action": "timeout", "table_id": kind})
    assert not event.get("error")
    assert len(table["hands"][starter]) == before - 1
    assert table["public"]["turn_phase"] == "draw"
    assert table["turn_deadline"] >= prev_deadline  # yeni tur için yenilendi
    # Sıradaki oyuncu draw fazında timeout: çek + at
    current = table["players"][table["turn"]]["id"]
    before2 = len(table["hands"][current])
    event2 = games.handle(current, _peer("Y"), {"action": "timeout", "table_id": kind})
    assert not event2.get("error")
    # çek(+1) sonra at(-1) → aynı uzunluk; sıra ilerlemiş olmalı
    assert len(table["hands"][current]) == before2
    assert table["players"][table["turn"]]["id"] != current


def test_okey_enforce_deadline_auto_plays():
    games = reset_table_games(0.0)
    kind = "okey"
    games.handle("h1", _peer("A"), {"action": "join", "table_id": kind})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": kind})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": kind, "turn_seconds": 30})
    table = games.tables[kind]
    starter = table["players"][table["turn"]]["id"]
    import time as _time
    table["turn_deadline"] = _time.time() - 1  # süre dolmuş
    table["public"]["turn_deadline"] = table["turn_deadline"]
    before_turn = table["turn"]
    # state isteği süresi dolmuş turu otomatik oynatır
    event = games.handle(starter, _peer("A"), {"action": "state", "table_id": kind})
    assert event and event.get("state")
    assert table["turn"] != before_turn or table["phase"] == "ended"
    assert table["turn_deadline"] > _time.time() - 1


def test_okey_finish_without_tile_id_finds_discard():
    games, table, human = _start_okey("okey", bots=3)
    okey = {"c": "K", "v": 13}
    table["secret"]["okey"] = okey
    table["public"]["okey"] = okey
    raw = [
        {"id": "a1", "c": "K", "v": 1, "joker": False},
        {"id": "a2", "c": "K", "v": 2, "joker": False},
        {"id": "a3", "c": "K", "v": 3, "joker": False},
        {"id": "b1", "c": "M", "v": 5, "joker": False},
        {"id": "b2", "c": "S", "v": 5, "joker": False},
        {"id": "b3", "c": "L", "v": 5, "joker": False},
        {"id": "c1", "c": "L", "v": 7, "joker": False},
        {"id": "c2", "c": "L", "v": 8, "joker": False},
        {"id": "c3", "c": "L", "v": 9, "joker": False},
        {"id": "c4", "c": "L", "v": 10, "joker": False},
        {"id": "d1", "c": "S", "v": 10, "joker": False},
        {"id": "d2", "c": "S", "v": 11, "joker": False},
        {"id": "d3", "c": "S", "v": 12, "joker": False},
        {"id": "d4", "c": "S", "v": 13, "joker": False},
    ]
    melds = [_normalize_tile(t, okey) for t in raw]
    discard = _normalize_tile({"id": "dx", "c": "M", "v": 2, "joker": False}, okey)
    table["hands"][human] = melds + [discard]
    table["public"]["turn_phase"] = "discard"
    table["turn"] = next(i for i, p in enumerate(table["players"]) if p and p["id"] == human)
    event = games.handle(human, _peer("Ali"), {"action": "move", "table_id": "okey", "step": "finish"})
    assert not event.get("error")
    assert table["phase"] == "ended"


def test_classic_okey_starts_at_20_and_penalty():
    games, table, human = _start_okey("okey", bots=3)
    assert all(table["scores"][p["id"]] == 20 for p in table["players"] if p)
    winner = human
    # Okey sabit: atılan taş okey olmasın (flaky -4 cezayı önler)
    okey = {"c": "K", "v": 13}
    table["secret"]["okey"] = okey
    table["public"]["okey"] = okey
    # Normal per bitişi (çift değil): 3+3+4+4 = 14
    raw = [
        {"id": "a1", "c": "K", "v": 1, "joker": False},
        {"id": "a2", "c": "K", "v": 2, "joker": False},
        {"id": "a3", "c": "K", "v": 3, "joker": False},
        {"id": "b1", "c": "M", "v": 5, "joker": False},
        {"id": "b2", "c": "S", "v": 5, "joker": False},
        {"id": "b3", "c": "L", "v": 5, "joker": False},
        {"id": "c1", "c": "L", "v": 7, "joker": False},
        {"id": "c2", "c": "L", "v": 8, "joker": False},
        {"id": "c3", "c": "L", "v": 9, "joker": False},
        {"id": "c4", "c": "L", "v": 10, "joker": False},
        {"id": "d1", "c": "S", "v": 10, "joker": False},
        {"id": "d2", "c": "S", "v": 11, "joker": False},
        {"id": "d3", "c": "S", "v": 12, "joker": False},
        {"id": "d4", "c": "S", "v": 13, "joker": False},
    ]
    melds = [_normalize_tile(t, okey) for t in raw]
    discard = _normalize_tile({"id": "dx", "c": "M", "v": 11, "joker": False}, okey)
    assert len(melds) == 14
    assert _hand_can_finish_okey(melds, okey)
    assert not _hand_is_pairs_finish(melds, okey)
    table["hands"][winner] = melds + [discard]
    table["secret"]["finish_pairs"] = False
    table["secret"]["finish_okey_discard"] = False
    table["public"]["turn_phase"] = "discard"
    table["turn"] = next(i for i, p in enumerate(table["players"]) if p and p["id"] == winner)
    event = games.handle(winner, _peer("Ali"), {"action": "move", "table_id": "okey", "step": "finish", "tile_id": "dx"})
    assert not event.get("error")
    assert table["phase"] == "ended"
    for p in table["players"]:
        if not p:
            continue
        if p["id"] == winner:
            assert table["scores"][p["id"]] == 20
        else:
            assert table["scores"][p["id"]] == 18  # normal bitiş: -2




def test_pisti_capture_and_pisti_bonus():
    games = reset_table_games(0.0)
    kind = "pisti"
    games.handle("h1", _peer("A"), {"action": "join", "table_id": kind})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": kind})
    table = games.tables[kind]
    # Elle kurulum
    table["phase"] = "play"
    table["players"][0] = {"id": "h1", "name": "A", "bot": False, "avatar": ""}
    table["players"][1] = {"id": "h2", "name": "B", "bot": False, "avatar": ""}
    table["turn"] = 0
    table["hands"] = {
        "h1": [{"id": "H5-0", "s": "H", "r": 5}],
        "h2": [{"id": "S9-0", "s": "S", "r": 9}],
    }
    table["secret"] = {"stock": [], "taken": {"h1": [], "h2": []}, "pisti": {"h1": 0, "h2": 0}}
    table["public"] = {
        "floor": [{"id": "D5-0", "s": "D", "r": 5, "hidden": False}],
        "stock_left": 0,
        "hand_counts": {"h1": 1, "h2": 1},
        "last_capture": "",
    }
    table["scores"] = {"h1": 0, "h2": 0}
    event = games.handle("h1", _peer("A"), {"action": "move", "table_id": kind, "card_id": "H5-0"})
    assert not event.get("error")
    assert table["secret"]["pisti"]["h1"] == 10
    assert "Pişti" in " ".join(table["log"])
    assert table["public"]["floor"] == []


def test_pisti_jack_over_single_jack_is_jack_pisti_and_turn_advances():
    games = reset_table_games(0.0)
    kind = "pisti"
    table = games.tables[kind]
    table["phase"] = "play"
    table["players"] = [
        {"id": "h1", "name": "A", "bot": False, "avatar": ""},
        {"id": "h2", "name": "B", "bot": False, "avatar": ""},
        None,
        None,
    ]
    table["turn"] = 0
    table["hands"] = {"h1": [{"id": "SJ-0", "s": "S", "r": 11}, {"id": "H3-0", "s": "H", "r": 3}], "h2": [{"id": "H2-0", "s": "H", "r": 2}, {"id": "D8-0", "s": "D", "r": 8}]}
    table["secret"] = {"stock": [], "taken": {"h1": [], "h2": []}, "pisti": {"h1": 0, "h2": 0}}
    table["public"] = {"floor": [{"id": "HJ-0", "s": "H", "r": 11, "hidden": False}], "stock_left": 0,
                       "hand_counts": {"h1": 2, "h2": 2}, "last_capture": ""}
    table["scores"] = {"h1": 0, "h2": 0}
    games.handle("h1", _peer("A"), {"action": "move", "table_id": kind, "card_id": "SJ-0"})
    assert table["secret"]["pisti"]["h1"] == 20 and table["public"]["floor"] == []
    assert games._current_player(table)["id"] == "h2"  # kart alındıktan sonra da sıra geçer


def test_pisti_jack_over_other_single_card_captures_without_pisti_bonus():
    games = reset_table_games(0.0)
    kind = "pisti"
    table = games.tables[kind]
    table["phase"] = "play"
    table["players"] = [{"id": "h1", "name": "A", "bot": False, "avatar": ""}, {"id": "h2", "name": "B", "bot": False, "avatar": ""}, None, None]
    table["turn"] = 0
    table["hands"] = {"h1": [{"id": "SJ-0", "s": "S", "r": 11}, {"id": "H3-0", "s": "H", "r": 3}], "h2": [{"id": "H2-0", "s": "H", "r": 2}, {"id": "D8-0", "s": "D", "r": 8}]}
    table["secret"] = {"stock": [], "taken": {"h1": [], "h2": []}, "pisti": {"h1": 0, "h2": 0}}
    table["public"] = {"floor": [{"id": "C4-0", "s": "C", "r": 4, "hidden": False}], "stock_left": 0,
                       "hand_counts": {"h1": 2, "h2": 2}, "last_capture": ""}
    table["scores"] = {"h1": 0, "h2": 0}
    games.handle("h1", _peer("A"), {"action": "move", "table_id": kind, "card_id": "SJ-0"})
    assert table["secret"]["pisti"]["h1"] == 0 and table["public"]["floor"] == []
    assert len(table["secret"]["taken"]["h1"]) == 2


def test_pisti_jack_over_non_jack_gives_no_bonus():
    games = reset_table_games(0.0)
    kind = "pisti"
    table = games.tables[kind]
    table["phase"] = "play"
    table["players"] = [
        {"id": "h1", "name": "A", "bot": False, "avatar": ""},
        {"id": "h2", "name": "B", "bot": False, "avatar": ""},
        None,
        None,
    ]
    table["turn"] = 0
    table["hands"] = {"h1": [{"id": "SJ-0", "s": "S", "r": 11}], "h2": [{"id": "H2-0", "s": "H", "r": 2}]}
    table["secret"] = {"stock": [], "taken": {"h1": [], "h2": []}, "pisti": {"h1": 0, "h2": 0}}
    table["public"] = {
        "floor": [{"id": "C4-0", "s": "C", "r": 4, "hidden": False}],
        "stock_left": 0,
        "hand_counts": {"h1": 1, "h2": 1},
        "last_capture": "",
    }
    table["scores"] = {"h1": 0, "h2": 0}
    games.handle("h1", _peer("A"), {"action": "move", "table_id": kind, "card_id": "SJ-0"})
    assert table["secret"]["pisti"]["h1"] == 0  # Vale tek (Vale olmayan) kartı alır ama pişti sayılmaz


def test_tavla_starting_layout():
    games = reset_table_games(0.0)
    games.handle("h1", _peer("A"), {"action": "join", "table_id": "tavla"})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": "tavla"})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": "tavla"})
    board = games.tables["tavla"]["public"]["board"]
    assert board[0] == 2
    assert board[5] == -5
    assert board[7] == -3
    assert board[11] == 5
    assert board[12] == -5
    assert board[16] == 3
    assert board[18] == 5
    assert board[23] == -2


def test_tavla_blocked_by_closed_point():
    games = reset_table_games(0.0)
    games.handle("h1", _peer("A"), {"action": "join", "table_id": "tavla"})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": "tavla"})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": "tavla"})
    table = games.tables["tavla"]
    pub = table["public"]
    white = pub["white"]
    # Force dice and a blocked move: white from 23 trying to land on a closed black point
    pub["dice"] = [1, 2]
    pub["moves_left"] = [1, 2]
    pub["turn_phase"] = "play"
    table["turn"] = games._seat_of(table, white)
    # Put 2 black on point 22 (index 21) — white from 23 with die 2 → 21
    pub["board"][21] = 2
    err = games.handle(white, _peer("A"), {"action": "move", "table_id": "tavla", "step": "play", "from": 23, "to": 21})
    assert err.get("error")


def test_tavla_hit_sends_to_bar():
    games = reset_table_games(0.0)
    games.handle("h1", _peer("A"), {"action": "join", "table_id": "tavla"})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": "tavla"})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": "tavla"})
    table = games.tables["tavla"]
    pub = table["public"]
    white = pub["white"]
    black = pub["black"]
    table["turn"] = games._seat_of(table, white)
    pub["dice"] = [1, 3]
    pub["moves_left"] = [1]
    pub["turn_phase"] = "play"
    pub["board"] = [0] * 24
    pub["board"][10] = -1  # white
    pub["board"][9] = 1  # single black
    ok = games.handle(white, _peer("A"), {"action": "move", "table_id": "tavla", "step": "play", "from": 10, "to": 9})
    assert not ok.get("error")
    assert pub["board"][9] == -1
    assert pub["bar"][black] == 1


def test_tavla_bar_entry_required():
    games = reset_table_games(0.0)
    games.handle("h1", _peer("A"), {"action": "join", "table_id": "tavla"})
    games.handle("h2", _peer("B"), {"action": "join", "table_id": "tavla"})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": "tavla"})
    table = games.tables["tavla"]
    pub = table["public"]
    white = pub["white"]
    table["turn"] = games._seat_of(table, white)
    pub["bar"][white] = 1
    pub["board"] = [0] * 24
    # Close all white entry points 18-23
    for i in range(18, 24):
        pub["board"][i] = 2
    pub["dice"] = []
    pub["moves_left"] = []
    # Roll will auto-pass if no entry
    # Force roll values by patching random
    import random as _r

    original = _r.randint
    _r.randint = lambda a, b: 1
    try:
        games.handle(white, _peer("A"), {"action": "move", "table_id": "tavla", "step": "roll"})
    finally:
        _r.randint = original
    assert pub["moves_left"] == []
    assert table["turn"] != games._seat_of(table, white) or pub.get("turn_phase") == "roll"


def test_bots_do_not_stall_okey():
    games = reset_table_games(0.0)
    games.handle("h1", _peer("A"), {"action": "join", "table_id": "okey"})
    for _ in range(3):
        games.handle("h1", _peer("A"), {"action": "add_bot", "table_id": "okey"})
    games.handle("h1", _peer("A"), {"action": "start", "table_id": "okey"})
    table = games.tables["okey"]
    # After start bots may have played until human turn or ended
    assert table["phase"] in {"play", "ended"}
    if table["phase"] == "play":
        current = table["players"][table["turn"]]
        assert current and not current.get("bot")


def test_pisti_scoring_rules():
    games = reset_table_games(0.0)
    table = games.tables["pisti"]
    table["players"] = [
        {"id": "h1", "name": "A", "bot": False, "avatar": ""},
        {"id": "h2", "name": "B", "bot": False, "avatar": ""},
        None,
        None,
    ]
    table["secret"] = {
        "stock": [],
        "taken": {
            "h1": [
                {"s": "H", "r": 1},
                {"s": "S", "r": 11},
                {"s": "D", "r": 10},
                {"s": "C", "r": 2},
            ] + [{"s": "H", "r": 3} for _ in range(20)],
            "h2": [{"s": "S", "r": 4} for _ in range(5)],
        },
        "pisti": {"h1": 10, "h2": 0},
    }
    table["scores"] = {"h1": 0, "h2": 0}
    games._score_pisti(table)
    # As1 + Vale1 + Karo10=3 + Sinek2=2 + pişti10 + most cards +3 = 20
    assert table["scores"]["h1"] == 1 + 1 + 3 + 2 + 10 + 3


def _norm(tiles, okey):
    return [_normalize_tile(t, okey) for t in tiles]


def test_classic_okey_two_real_okeys_are_independent_wilds():
    okey = {"c": "K", "v": 5}
    real = [
        {"id": "K5-0", "c": "K", "v": 5, "joker": False},
        {"id": "K5-1", "c": "K", "v": 5, "joker": False},
    ]
    assert all(t["wild"] for t in _norm(real, okey))
    # Aynı perin iki ucunda
    run = _norm([real[0], {"id": "a", "c": "M", "v": 6, "joker": False}, {"id": "b", "c": "M", "v": 7, "joker": False}, real[1]], okey)
    assert _is_run(run)
    # Biri 12-13-1'de, 12 ve 1 arasındaki 13 yerine geçer
    wrap = _norm([{"id": "a", "c": "M", "v": 12, "joker": False}, real[0], {"id": "b", "c": "M", "v": 1, "joker": False}], okey)
    assert _is_run(wrap)
    # Aynı elde iki ayrı perde birer joker
    hand = _norm(
        [
            real[0], {"id": "a", "c": "M", "v": 3, "joker": False}, {"id": "b", "c": "M", "v": 4, "joker": False},
            real[1], {"id": "c", "c": "S", "v": 9, "joker": False}, {"id": "d", "c": "L", "v": 9, "joker": False},
        ],
        okey,
    )
    assert _can_partition_melds(hand)


def test_classic_okey_fake_okey_is_plain_tile_with_okey_face():
    okey = {"c": "K", "v": 5}
    fake = _normalize_tile({"id": "J0", "c": "J", "v": 0, "joker": True}, okey)
    assert fake["wild"] is False and (fake["c"], fake["v"]) == ("K", 5)
    run = _norm([{"id": "a", "c": "K", "v": 4, "joker": False}, {"id": "J0", "c": "J", "v": 0, "joker": True}, {"id": "b", "c": "K", "v": 6, "joker": False}], okey)
    assert _is_run(run)
    # Sahte okey boşluk dolduramaz: K3 _ K5 içine konan sahte okey K5'tir, ardışık değil
    bad = _norm([{"id": "a", "c": "K", "v": 3, "joker": False}, {"id": "J0", "c": "J", "v": 0, "joker": True}, {"id": "b", "c": "K", "v": 7, "joker": False}], okey)
    assert not _is_run(bad)


def test_classic_okey_finish_reveals_winner_hand():
    games, table, human = _start_okey("okey", bots=3)
    tiles = lambda spec: [{"id": f"{c}{v}-{i}", "c": c, "v": v, "joker": False} for i, (c, v) in enumerate(spec)]
    table["hands"][human] = tiles([("M", 3), ("M", 4), ("M", 5), ("S", 9), ("L", 9), ("K", 9),
                                   ("M", 12), ("M", 13), ("M", 1), ("S", 6), ("S", 7), ("S", 8), ("L", 2), ("L", 3)])
    games._finish_okey(table, human)
    reveal = table["public"]["revealed"]
    assert reveal["id"] == human and reveal["name"] == "Ali" and not reveal["pairs"]
    shown = [t["id"] for g in reveal["groups"] for t in g]
    assert sorted(shown) == sorted(t["id"] for t in table["hands"][human])  # her taş bir kez, masada görünür
    assert all(len(g) >= 3 for g in reveal["groups"] if len(g) > 1)


def _peer_u(name: str, uid: str) -> dict:
    return {"name": name, "avatar": "", "user_id": uid}


def test_setup_fill_bots_and_start_in_one_request_for_both_modes():
    for kind in ("okey", "okey101"):
        games = reset_table_games(bot_delay=0.0)
        table = games.tables[kind]
        games.handle("p1", _peer_u("Ali", "ali"), {"action": "join", "table_id": kind})
        event = games.handle("p1", _peer_u("Ali", "ali"), {"action": "start", "table_id": kind, "fill_bots": True})
        assert not (event or {}).get("error"), (kind, event)
        assert table["phase"] == "play" and all(table["players"])
        assert sum(1 for s in table["players"] if s and s.get("bot")) == 3
        # El sürerken bot ekleme isteği hata vermez ve hiçbir şeyi değiştirmez.
        again = games.handle("p1", _peer_u("Ali", "ali"), {"action": "add_bot", "table_id": kind})
        assert not (again or {}).get("error")
        assert table["phase"] == "play" and sum(1 for s in table["players"] if s) == 4


def test_start_does_not_redeal_a_running_hand():
    games, table, human = _start_okey("okey", bots=3)
    tiles = [t["id"] for t in table["hands"][human]]
    event = games.handle(human, _peer("Ali"), {"action": "start", "table_id": "okey", "fill_bots": True})
    assert not (event or {}).get("error")
    assert [t["id"] for t in table["hands"][human]] == tiles


def test_stale_game_of_same_account_is_reclaimed_on_new_setup():
    for kind in ("okey", "okey101"):
        games = reset_table_games(bot_delay=0.0)
        table = games.tables[kind]
        games.handle("old-conn", _peer_u("Ali", "ali"), {"action": "join", "table_id": kind})
        games.handle("old-conn", _peer_u("Ali", "ali"), {"action": "start", "table_id": kind, "fill_bots": True})
        assert table["phase"] == "play"
        # Aynı hesap yeni bağlantıyla yeniden kurar: eski (takılı) el temizlenir ve yeni el başlar.
        games.handle("new-conn", _peer_u("Ali", "ali"), {"action": "join", "table_id": kind})
        event = games.handle("new-conn", _peer_u("Ali", "ali"), {"action": "start", "table_id": kind, "fill_bots": True})
        assert not (event or {}).get("error"), (kind, event)
        assert table["phase"] == "play"
        assert [s["id"] for s in table["players"] if s and not s.get("bot")] == ["new-conn"]
        # Başka bir hesabın aktif eline dokunulmaz.
        other = games.handle("intruder", _peer_u("Veli", "veli"), {"action": "join", "table_id": kind})
        assert (other or {}).get("error")


def test_classic_okey_rack_can_be_rearranged_off_turn():
    games, table, human = _start_okey("okey", bots=3)
    # Sıra insanda olmayabilir: sırayı bota ver.
    table["turn"] = next(i for i, s in enumerate(table["players"]) if s and s.get("bot"))
    before = sorted(t["id"] for t in table["hands"][human])
    rack = list(table["secret"]["racks"][human])
    first = next(i for i, v in enumerate(rack) if v)
    second = next(i for i, v in enumerate(rack) if v and i != first)
    rack[first], rack[second] = rack[second], rack[first]
    event = games.handle(human, _peer("Ali"), {"action": "move", "table_id": "okey", "step": "arrange", "slots": rack})
    assert not (event or {}).get("error")
    after = sorted(t["id"] for t in table["hands"][human])
    assert after == before  # taş kaybolmadı, çoğalmadı
    assert table["secret"]["racks"][human][first] == rack[first]
    # Sıra dışı çekme / atma hâlâ yasak
    table["turn"] = next(i for i, s in enumerate(table["players"]) if s and s.get("bot"))
    bad = games.handle(human, _peer("Ali"), {"action": "move", "table_id": "okey", "step": "draw_stock"})
    assert (bad or {}).get("error")


def test_pisti_records_every_play_with_floor_for_paced_replay():
    games = reset_table_games(0.0)
    kind = "pisti"
    table = games.tables[kind]
    table["phase"] = "play"
    table["players"] = [{"id": "h1", "name": "A", "bot": False, "avatar": ""}, {"id": "h2", "name": "B", "bot": False, "avatar": ""}, None, None]
    table["turn"] = 0
    table["hands"] = {"h1": [{"id": "H5-0", "s": "H", "r": 5}, {"id": "S9-0", "s": "S", "r": 9}], "h2": [{"id": "D5-0", "s": "D", "r": 5}, {"id": "C2-0", "s": "C", "r": 2}]}
    table["secret"] = {"stock": [], "taken": {"h1": [], "h2": []}, "pisti": {"h1": 0, "h2": 0}}
    table["public"] = {"floor": [{"id": "C4-0", "s": "C", "r": 4, "hidden": False}], "stock_left": 0,
                       "hand_counts": {"h1": 2, "h2": 2}, "last_capture": ""}
    table["scores"] = {"h1": 0, "h2": 0}
    games.handle("h1", _peer("A"), {"action": "move", "table_id": kind, "card_id": "H5-0"})   # alınmaz, yığına biner
    games.handle("h2", _peer("B"), {"action": "move", "table_id": kind, "card_id": "D5-0"})   # aynı değer: alır
    plays = table["public"]["plays"]
    assert [p["seq"] for p in plays] == [1, 2]
    assert [c["id"] for c in plays[0]["floor"]] == ["C4-0", "H5-0"] and not plays[0]["captured"] and plays[0]["next"] == 1
    assert plays[1]["captured"] and [c["id"] for c in plays[1]["floor"]] == ["C4-0", "H5-0", "D5-0"]  # alınan kart yığının üstünde kayıtlı
    assert plays[1]["next"] == 0 and table["public"]["floor"] == []
