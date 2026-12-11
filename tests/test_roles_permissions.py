"""Roller: kategorili yetkiler, kalıcı hazır rol düzenlemesi, kilitli kurucu, gerçek yetki denetimi."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _lock, _person
from tools import communities as store


def test_permission_catalog_groups_and_defaults():
    assert len(store.PERMISSIONS) == 17
    titles = [title for title, _ in store.PERMISSION_GROUPS]
    assert titles == ["Genel Sunucu Yönetimi", "Üye Moderasyonu", "Metin & Sohbet İzinleri", "Ses, Ekran Paylaşımı & Botlar"]
    assert all(store.PERMISSION_INFO[key] for key in store.PERMISSIONS)  # her iznin kısa açıklaması var
    roles = {role["id"]: role for role in store.BUILTIN_ROLES}
    assert set(store.BASIC_PERMISSIONS) <= set(roles["member"]["permissions"])
    assert "manage_bots" not in roles["moderator"]["permissions"] and "manage_bots" in roles["admin"]["permissions"]


def test_legacy_custom_role_gets_basic_permissions_once():
    doc = store._normalize({"id": "x", "name": "X", "owner": "ada", "roles": [{"id": "r-1", "name": "Eski", "color": "#112233", "rank": 20, "permissions": ["view_members"], "builtin": False}], "members": []})
    perms = next(role for role in doc["roles"] if role["id"] == "r-1")["permissions"]
    assert "view_members" in perms and set(store.BASIC_PERMISSIONS) <= set(perms)
    # temel yetki kaldırılınca (basic_v işaretli) geri eklenmez
    role = next(role for role in doc["roles"] if role["id"] == "r-1")
    role["permissions"] = ["view_members"]
    again = store._normalize(doc)
    assert next(r for r in again["roles"] if r["id"] == "r-1")["permissions"] == ["view_members"]


def test_builtin_role_edit_persists_owner_is_locked_and_enforced(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Rol Kulübü"}).json()
        cid = club["id"]
        code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
        assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
        detail = ada.get(f"/api/communities/{cid}").json()
        groups = detail["permission_groups"]
        assert len(groups) == 4 and sum(len(g["items"]) for g in groups) == 17
        # kurucu rolü düzenlenemez (kilitli)
        assert ada.patch(f"/api/communities/{cid}/roles/owner", json={"permissions": []}).status_code == 403
        # hazır "Üye" rolünün renk ve yetkisi kalıcıdır; mesaj yetkisi alınınca sunucu bunu uygular
        patched = ada.patch(f"/api/communities/{cid}/roles/member", json={"color": "#3b82f6", "permissions": ["connect_voice"]})
        assert patched.status_code == 200, patched.text
        fresh = {role["id"]: role for role in ada.get(f"/api/communities/{cid}").json()["roles"]}
        assert fresh["member"]["color"] == "#3b82f6" and fresh["member"]["permissions"] == ["connect_voice"]
        assert store.lacks(cid, {"username": "deniz", "role": "employee"}, "send_messages") is True
        assert store.lacks(cid, {"username": "deniz", "role": "employee"}, "connect_voice") is False
        assert store.lacks(cid, {"username": "ada", "role": "employee"}, "send_messages") is False  # kurucu her zaman yetkili
        # davet bağlantısı: create_invites yetkisi manage_server olmadan yeterli
        ada.patch(f"/api/communities/{cid}/roles/member", json={"permissions": ["create_invites"]})
        assert deniz.post(f"/api/communities/{cid}/invite").status_code == 200
        ada.patch(f"/api/communities/{cid}/roles/member", json={"permissions": []})
        assert deniz.post(f"/api/communities/{cid}/invite").status_code == 403
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_client_roles_ui_has_palette_tabs_delete_and_save_feedback():
    from pathlib import Path

    js = (Path(__file__).resolve().parent.parent / "static" / "communities.js").read_text(encoding="utf-8")
    for needle in ("ROLE_PALETTE", "Rolü Sil", "Rol yetkileri kaydedildi", "renderRoleMembers", "permission_groups", "bcdRoleColorOf", "applyPermissionUi"):
        assert needle in js
    for color in ("Altın", "Mercan Kırmızı", "Zümrüt Yeşil", "Elektrik Mavi", "Mor", "Turuncu", "Pembe", "Gri"):
        assert color in js
