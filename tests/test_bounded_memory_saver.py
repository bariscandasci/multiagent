from __future__ import annotations

import pytest

from memory.session import BoundedMemorySaver, Orchestrator, max_memory_threads


@pytest.fixture(autouse=True)
def _no_db(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)


def _checkpoints(saver: BoundedMemorySaver, thread: str) -> int:
    return sum(len(ns) for ns in saver.storage.get(thread, {}).values())


def test_old_checkpoints_are_pruned_each_turn():
    orch = Orchestrator()
    assert isinstance(orch.checkpointer, BoundedMemorySaver)
    for _ in range(6):
        orch.ask("Bu ay giderleri özetler misin?", session_id="uzun")
    # Her tur birkaç kontrol noktası yazar; budamadan 6 tur ~24 olurdu.
    assert _checkpoints(orch.checkpointer, "uzun") <= 6


def test_conversation_context_survives_pruning():
    orch = Orchestrator()
    for _ in range(3):
        orch.ask("Merhaba", session_id="ctx")
    state = orch.graph.get_state({"configurable": {"thread_id": "ctx"}})
    human = [m for m in state.values["messages"] if m.type == "human"]
    assert len(human) == 3


def test_least_recently_used_threads_are_evicted(monkeypatch):
    monkeypatch.setenv("MEMORY_MAX_THREADS", "3")
    orch = Orchestrator()
    for name in ("a", "b", "c"):
        orch.ask("Merhaba", session_id=name)
    orch.ask("Merhaba", session_id="a")  # a yeniden kullanıldı
    orch.ask("Merhaba", session_id="d")  # b en eskisi
    assert set(orch.checkpointer.storage) == {"a", "c", "d"}


def test_limit_can_be_disabled_and_bad_value_falls_back(monkeypatch):
    monkeypatch.setenv("MEMORY_MAX_THREADS", "0")
    assert max_memory_threads() == 0
    monkeypatch.setenv("MEMORY_MAX_THREADS", "abc")
    assert max_memory_threads() == 200
