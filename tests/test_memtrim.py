"""Bellek iadesi: güvenli, kapatılabilir ve tek iş parçacıklı."""

from __future__ import annotations

import threading

from api import memtrim


def test_trim_now_never_raises():
    assert memtrim.trim_now() in {True, False}


def test_interval_env(monkeypatch):
    monkeypatch.delenv("MEMTRIM_INTERVAL", raising=False)
    assert memtrim.interval() == memtrim.DEFAULT_INTERVAL
    monkeypatch.setenv("MEMTRIM_INTERVAL", "0")
    assert memtrim.interval() == 0
    monkeypatch.setenv("MEMTRIM_INTERVAL", "saçma")
    assert memtrim.interval() == memtrim.DEFAULT_INTERVAL


def test_disabled_when_interval_is_zero(monkeypatch):
    monkeypatch.setenv("MEMTRIM_INTERVAL", "0")
    assert memtrim.start() is False


def test_start_is_idempotent_and_stoppable(monkeypatch):
    monkeypatch.setenv("MEMTRIM_INTERVAL", "30")
    memtrim.stop()
    started = memtrim.start()
    try:
        if started:
            assert memtrim.start() is False
            assert any(t.name == "memtrim" for t in threading.enumerate())
    finally:
        memtrim.stop()
