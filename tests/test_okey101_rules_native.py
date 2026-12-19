"""Rust kural katmanı (rust/okey101-rules-rs) Python referansıyla aynı sonucu verir; modül yoksa atlanır."""

from __future__ import annotations

import random

import pytest

from api import okey101_rules as rules
from api.okey101 import new_deck

native = pytest.importorskip("okey101_rules_rs")


def _cases(seed: int, count: int = 25):
    rng = random.Random(seed)
    for _ in range(count):
        deck = new_deck(rng)
        indicator = deck.pop()
        if indicator["joker"]:
            indicator = deck.pop()
        okey = rules.okey_for(indicator)
        yield rng, deck, okey


def test_tile_and_group_functions_match():
    for rng, deck, okey in _cases(1):
        hand = deck[:22]
        for tile in hand[:6]:
            assert rules.PY["is_wild"](tile, okey) == native.is_wild(tile, okey)
            assert rules.PY["face"](tile, okey) == native.face(tile, okey)
            assert rules.PY["tile_points"](tile, okey) == native.tile_points(tile, okey)
        for _ in range(12):
            group = rng.sample(hand, rng.choice([2, 3, 4, 5]))
            for ordered in (False, True):
                assert rules.PY["run_fit"](group, okey, False, ordered) == native.run_fit(group, okey, False, ordered)
                assert rules.PY["classify"](group, okey, False, ordered) == native.classify(group, okey, False, ordered)
            assert rules.PY["set_fit"](group, okey) == native.set_fit(group, okey)
            assert rules.PY["is_pair"](group, okey) == native.is_pair(group, okey)
            for kind in ("run", "set", "pair"):
                expected = rules.PY["ordered_meld"](group, okey, kind)
                assert expected == rules.native_function("ordered_meld")(group, okey, kind)


def test_solver_and_layout_match():
    for _rng, deck, okey in _cases(2, 12):
        hand = deck[:22]
        for objective in ("score", "cover"):
            expected = rules.PY["best_melds"](hand, okey, objective)
            got = rules.native_function("best_melds")(hand, okey, objective)
            assert got == expected
            # Dönen taşlar çağıranın nesneleridir (kimlik korunur).
            assert all(any(t is h for h in hand) for g in got["groups"] for t in g)
        assert rules.PY["best_pairs"](hand, okey) == rules.native_function("best_pairs")(hand, okey)
        for mode in ("melds", "pairs"):
            assert rules.PY["auto_slots"](hand, okey, mode) == native.auto_slots(hand, okey, mode)
        slots = rules.PY["auto_slots"](hand, okey, "melds")
        by_id = {t["id"]: t for t in hand}
        rack = [by_id.get(i) for i in slots]
        assert rules.PY["evaluate_rack"](rack, okey) == native.evaluate_rack(rack, okey)
        assert rules.PY["rack_blocks"](rack) == rules.native_function("rack_blocks")(rack)


def test_engine_uses_the_native_functions():
    assert rules.best_melds is not rules.PY["best_melds"]
    assert rules.best_melds.__name__ == "_best_melds"
