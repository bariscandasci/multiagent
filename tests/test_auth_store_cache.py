"""Salt okunur kullanıcı kaydı görünümü: kopyasız ve önbelleği bozmayan."""

from __future__ import annotations

import pytest

from api import auth


@pytest.fixture()
def store(tmp_path, monkeypatch):
    path = tmp_path / "kullanicilar.json"
    monkeypatch.setattr(auth, "USERS_PATH", path)
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    auth.reset_store_cache()
    auth.register_user("x", "Ayse Demir", "Dev", "ayse", "sifre12345", check_invite=False)
    yield path
    auth.reset_store_cache()


def test_read_store_returns_cached_object_without_copy(store):
    first = auth.read_store()
    assert auth.read_store() is first


def test_load_store_still_copies_for_writers(store):
    shared = auth.read_store()
    mine = auth.load_store()
    assert mine is not shared
    mine["users"].append({"username": "sahte"})
    assert all(user.get("username") != "sahte" for user in auth.read_store()["users"])


def test_find_user_result_cannot_corrupt_cache(store):
    user = auth.find_user("AYSE")
    assert user and user["username"] == "ayse"
    user["name"] = "Bozuk"
    assert auth.find_user("ayse")["name"] == "Ayse Demir"


def test_writes_invalidate_the_shared_view(store):
    before = auth.read_store()
    auth.register_user("x", "Mehmet", "Dev", "mehmet", "sifre12345", check_invite=False)
    after = auth.read_store()
    assert after is not before
    assert any(user.get("username") == "mehmet" for user in after["users"])
