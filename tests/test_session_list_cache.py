from __future__ import annotations

from memory import conversations as conv


def test_list_is_cached_until_a_write(monkeypatch):
    conv.append_message("s1", "user", "Merhaba")
    calls = []
    real = conv.list_json
    monkeypatch.setattr(conv, "list_json", lambda d: calls.append(1) or real(d))
    assert [r["id"] for r in conv.list_sessions()] == ["s1"]
    conv.list_sessions()
    conv.list_sessions()
    assert len(calls) == 1
    conv.append_message("s2", "user", "Selam")
    ids = {r["id"] for r in conv.list_sessions()}
    assert ids == {"s1", "s2"} and len(calls) == 2


def test_callers_cannot_corrupt_the_cache():
    conv.append_message("s1", "user", "Merhaba")
    rows = conv.list_sessions()
    rows[0]["title"] = "bozuk"
    rows.append({"id": "x"})
    again = conv.list_sessions()
    assert len(again) == 1 and again[0]["title"] == "Merhaba"


def test_ttl_expiry_rereads(monkeypatch):
    conv.append_message("s1", "user", "Merhaba")
    conv.list_sessions()
    calls = []
    real = conv.list_json
    monkeypatch.setattr(conv, "list_json", lambda d: calls.append(1) or real(d))
    monkeypatch.setattr(conv, "SUMMARY_TTL", 0.0)
    conv.list_sessions()
    assert len(calls) == 1
