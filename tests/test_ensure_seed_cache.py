"""ensure_seed sonucu süreç başına önbelleğe alınır: tekrar çağrılarda veritabanına gidilmez."""

from __future__ import annotations

import pytest

from api import db
from tools import feed, universities


@pytest.fixture()
def sqlite_db(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "t.db")
    monkeypatch.setattr(feed, "_SEEDED", None)
    monkeypatch.setattr(universities, "_SEEDED", None)
    monkeypatch.delenv("DATABASE_URL", raising=False)
    yield tmp_path


def test_feed_seed_runs_once_per_database(sqlite_db, monkeypatch):
    calls = []
    real = feed._seed_if_empty
    monkeypatch.setattr(feed, "_seed_if_empty", lambda: (calls.append(1), real())[1])
    feed.ensure_seed()
    feed.ensure_seed()
    feed.ensure_seed()
    assert len(calls) == 1
    with feed._sqlite() as conn:
        assert conn.execute("SELECT COUNT(*) FROM social_posts").fetchone()[0] > 0


def test_feed_seed_rechecks_for_a_new_database_file(sqlite_db, monkeypatch):
    calls = []
    real = feed._seed_if_empty
    monkeypatch.setattr(feed, "_seed_if_empty", lambda: (calls.append(1), real())[1])
    feed.ensure_seed()
    monkeypatch.setattr(db, "DB_PATH", sqlite_db / "other.db")
    feed.ensure_seed()
    assert len(calls) == 2


def test_failed_seed_is_not_cached(sqlite_db, monkeypatch):
    def boom():
        raise RuntimeError("db kapalı")

    monkeypatch.setattr(feed, "_seed_if_empty", boom)
    with pytest.raises(RuntimeError):
        feed.ensure_seed()
    assert feed._SEEDED is None


def test_university_seed_runs_once(monkeypatch, tmp_path):
    monkeypatch.setattr(universities, "_SEEDED", None)
    monkeypatch.setattr(universities, "_use_pg", lambda: None)
    calls = []
    monkeypatch.setattr(universities, "_seed_university", lambda: calls.append(1))
    universities.ensure_seed()
    universities.ensure_seed()
    assert len(calls) == 1
