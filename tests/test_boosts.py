"""Takviye sistemi: cüzdan, gerçek sayaç, geri çekme, seviye avantajları (yükleme sınırı, gradyan, afiş, davet)."""

import io

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _lock, _person
from tools import boost_wallet
from tools import communities as store


def _setup(monkeypatch, tmp_path):
    monkeypatch.setattr(boost_wallet, "PATH", tmp_path / "wallet.json")
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    club = ada.post("/api/communities", json={"name": "Takviye Kulübü"}).json()
    cid = club["id"]
    code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
    assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
    return ada, deniz, cid


def _claim(client, kind="slot", amount=1):
    return client.post("/api/communities/boost/wallet", json={"kind": kind, "amount": amount})


def test_levels_and_perks_table():
    assert [store.boost_level_for(n) for n in (0, 1, 2, 6, 7, 13, 14, 55)] == [0, 0, 1, 1, 2, 2, 3, 3]
    assert [store.perks_for_level(level)["upload_mb"] for level in range(4)] == [25, 25, 50, 100]
    assert [store.perks_for_level(level)["audio_kbps"] for level in range(4)] == [64, 128, 256, 384]
    assert store.perks_for_level(1)["animated_icon"] and not store.perks_for_level(1)["role_gradient"]
    assert store.perks_for_level(3)["custom_invite"] and store.perks_for_level(3)["animated_banner"]


def test_legacy_fake_counter_is_dropped_and_events_migrate():
    doc = store._normalize({"id": "x", "name": "X", "owner": "o", "boost_count": 55, "boosters": [], "roles": [], "members": []})
    assert doc["boost_count"] == 0 and doc["boost_level"] == 0  # sahte sabit sayaç yok sayılır
    migrated = store._normalize({"id": "x", "name": "X", "owner": "o", "boost_count": 55, "roles": [], "members": [],
                                 "boosters": [{"username": "ada", "name": "Ada", "amount": 2, "at": "2026-01-01"}, {"username": "ada", "amount": 1}]})
    assert migrated["boost_count"] == 3 and migrated["boosts"]["ada"]["count"] == 3


def test_boost_needs_wallet_slots_and_withdraw_refunds(monkeypatch, tmp_path):
    ada, deniz, cid = _setup(monkeypatch, tmp_path)
    try:
        assert ada.post(f"/api/communities/{cid}/boost", json={"amount": 1}).status_code == 402  # hak yok
        assert _claim(ada).json() == {"slots": 1, "plus": False}
        assert _claim(ada, "plus").json() == {"slots": 3, "plus": True}
        assert _claim(ada, "plus").status_code == 409
        first = ada.post(f"/api/communities/{cid}/boost", json={"amount": 2}).json()
        assert first["boost_count"] == 2 and first["boost_level"] == 1 and first["leveled_up"] is True
        assert ada.get("/api/communities/boost/wallet").json()["slots"] == 1
        detail = ada.get(f"/api/communities/{cid}").json()
        assert detail["boosters"][0]["username"] == "ada" and detail["boosters"][0]["count"] == 2
        assert next(m for m in detail["members"] if m["username"] == "ada")["booster"] == 2
        assert any(e["action"] == "boost_add" for e in ada.get(f"/api/communities/{cid}/audit").json()["events"])
        # başkasının takviyesini geri çekemez; kendi takviyesini çeker, hak döner, seviye düşer
        assert deniz.delete(f"/api/communities/{cid}/boost").status_code == 404
        back = ada.request("DELETE", f"/api/communities/{cid}/boost", json={"amount": 1}).json()
        assert back["boost_count"] == 1 and back["boost_level"] == 0
        assert ada.get("/api/communities/boost/wallet").json()["slots"] == 2
        assert ada.delete(f"/api/communities/{cid}/boost").json()["boost_count"] == 0
        assert ada.get(f"/api/communities/{cid}").json()["boosters"] == []
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def _boost_to(client, cid, total):
    while total > 0:
        step = min(3, total)
        assert _claim(client, "slot", step).status_code == 200
        assert client.post(f"/api/communities/{cid}/boost", json={"amount": step}).status_code == 200
        total -= step


def test_level_perks_enforced(monkeypatch, tmp_path):
    ada, deniz, cid = _setup(monkeypatch, tmp_path)
    try:
        # Seviye 0: yükleme sınırı 25 MB, gradyan / özel davet / hareketli logo kapalı
        assert ada.get(f"/api/communities/{cid}").json()["boost_perks"]["upload_mb"] == 25
        assert store.upload_limit_bytes(cid) == 25 * 1024 * 1024 and store.upload_limit_bytes(None) == 10 * 1024 * 1024
        role = ada.post(f"/api/communities/{cid}/roles", json={"name": "Renkli", "color": "#ff0000", "permissions": [], "rank": 30}).json()
        assert ada.patch(f"/api/communities/{cid}/roles/{role['id']}", json={"color2": "#0000ff"}).status_code == 403
        gif = ada.post("/api/attachments", files={"file": ("logo.gif", io.BytesIO(b"GIF89a" + b"0" * 64), "image/gif")}).json()
        png = ada.post("/api/attachments", files={"file": ("logo.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"0" * 64), "image/png")}).json()
        assert ada.patch(f"/api/communities/{cid}", json={"icon": gif["id"]}).status_code == 403  # hareketli logo Seviye 1
        assert ada.patch(f"/api/communities/{cid}", json={"icon": png["id"]}).status_code == 200
        assert ada.put(f"/api/communities/{cid}/invite", json={"code": "OZEL-DAVET"}).status_code == 403
        # Seviye 1 (2 takviye): hareketli logo açılır
        _boost_to(ada, cid, 2)
        assert ada.patch(f"/api/communities/{cid}", json={"icon": gif["id"]}).status_code == 200
        assert ada.patch(f"/api/communities/{cid}", json={"banner_url": gif["id"]}).status_code == 403  # afiş Seviye 3
        # Seviye 2 (7): gradyan + 50 MB
        _boost_to(ada, cid, 5)
        assert store.upload_limit_bytes(cid) == 50 * 1024 * 1024
        ok = ada.patch(f"/api/communities/{cid}/roles/{role['id']}", json={"color2": "#0000ff"})
        assert ok.status_code == 200 and ok.json()["color2"] == "#0000ff"
        # Seviye 3 (14): 100 MB, hareketli afiş, özel davet
        _boost_to(ada, cid, 7)
        assert store.upload_limit_bytes(cid) == 100 * 1024 * 1024
        assert ada.patch(f"/api/communities/{cid}", json={"banner_url": gif["id"]}).status_code == 200
        assert ada.put(f"/api/communities/{cid}/invite", json={"code": "ozel-davet"}).json()["invite_code"] == "OZEL-DAVET"
        assert ada.put(f"/api/communities/{cid}/invite", json={"code": "x y"}).status_code in (422, 400)
        assert deniz.post("/api/communities/join", json={"invite_code": "ozel-davet"}).status_code == 200
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_upload_size_limit_follows_community_level(monkeypatch, tmp_path):
    ada, deniz, cid = _setup(monkeypatch, tmp_path)
    try:
        big = io.BytesIO(b"0" * (11 * 1024 * 1024))
        # topluluk dışı (DM) bağlamda genel 10 MB sınırı, topluluk seviye 0'da 25 MB
        assert ada.post("/api/attachments", files={"file": ("a.bin", big, "application/octet-stream")}).status_code == 413
        ok = ada.post(f"/api/attachments?community={cid}", files={"file": ("a.bin", io.BytesIO(b"0" * (11 * 1024 * 1024)), "application/octet-stream")})
        assert ok.status_code == 200, ok.text
        too_big = ada.post(f"/api/attachments?community={cid}", files={"file": ("b.bin", io.BytesIO(b"0" * (26 * 1024 * 1024)), "application/octet-stream")})
        assert too_big.status_code == 413 and "25 MB" in too_big.json()["detail"]
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_client_boost_ui_has_real_logic_and_no_old_brand():
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent
    js = (root / "static" / "communities.js").read_text(encoding="utf-8")
    assert "Micup" not in js and "BCD Plus" not in js and "ComWit Plus" in js
    for needle in ("Aktif Seviye", "Sunucuya Takviye Yap", "Geri çek", "Takviye yapanlar", "api/communities/boost/wallet", "member-booster", "bcdRoleStyleOf", "Özel kalıcı davet kodu"):
        assert needle in js
    assert "bcd-boost-inventory" not in js  # sahte yerel envanter kalktı
    collab = (root / "static" / "collab.js").read_text(encoding="utf-8")
    assert "voiceCaps" in collab and "uploadQuery" in collab and "attachLimit" in collab
