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


def _club(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    club = ada.post("/api/communities", json={"name": "Moderasyon Kulübü"}).json()
    cid = club["id"]
    code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
    assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
    return ada, deniz, cid, code


def test_ban_blocks_rejoin_and_unban_restores(monkeypatch):
    ada, deniz, cid, code = _club(monkeypatch)
    try:
        # yetkisiz üye yasaklayamaz
        assert deniz.post(f"/api/communities/{cid}/members/ada/ban", json={"reason": "x"}).status_code == 403
        assert ada.post(f"/api/communities/{cid}/members/ada/ban", json={}).status_code == 403  # kendini yasaklayamaz
        assert ada.post(f"/api/communities/{cid}/members/deniz/ban", json={"reason": "spam"}).status_code == 200
        detail = ada.get(f"/api/communities/{cid}").json()
        assert [b["username"] for b in detail["bans"]] == ["deniz"] and detail["bans"][0]["reason"] == "spam"
        assert all(m["username"] != "deniz" for m in detail["members"])
        # yasaklı davet koduyla da, Keşfet'ten de giremez
        assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 403
        assert deniz.post(f"/api/communities/{cid}/join").status_code in (403, 404, 405)
        assert ada.delete(f"/api/communities/{cid}/bans/deniz").status_code == 200
        assert ada.delete(f"/api/communities/{cid}/bans/deniz").status_code == 404
        assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_timeout_blocks_chat_and_expires_or_clears(monkeypatch):
    import time

    ada, deniz, cid, _ = _club(monkeypatch)
    channel = f"{cid}:genel"
    try:
        assert deniz.post(f"/api/communities/{cid}/members/ada/timeout", json={"minutes": 5}).status_code == 403
        assert ada.post(f"/api/communities/{cid}/members/ada/timeout", json={"minutes": 5}).status_code == 403
        assert ada.post(f"/api/communities/{cid}/members/deniz/timeout", json={"minutes": 10}).status_code == 200
        assert store.timeout_left(cid, "deniz") > 500
        mine = deniz.get(f"/api/communities/{cid}").json()
        assert mine["my_timeout_until"] > time.time()
        seen = {m["username"]: m for m in ada.get(f"/api/communities/{cid}").json()["members"]}
        assert seen["deniz"]["timeout_until"] > time.time()
        with deniz.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Deniz"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": channel, "text": "merhaba"})
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "bot_notice":
                    assert "Susturuldunuz" in event["text"]
                    break
                assert not (event.get("type") == "chat" and event.get("text") == "merhaba")
            else:
                raise AssertionError("susturma uyarısı gelmedi")
        # kaldırınca yazabilir
        assert ada.post(f"/api/communities/{cid}/members/deniz/timeout", json={"minutes": 0}).status_code == 200
        assert store.timeout_left(cid, "deniz") == 0
        with deniz.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Deniz"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": channel, "text": "tekrar merhaba"})
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("text") == "tekrar merhaba":
                    break
            else:
                raise AssertionError("mesaj gitmedi")
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_sdp_video_detection():
    from api.presence import _sdp_sends_video as sends

    audio_only_recv = "v=0\r\nm=audio 9 UDP 111\r\na=sendrecv\r\nm=video 9 UDP 96\r\na=recvonly\r\n"
    camera = "v=0\r\nm=audio 9 UDP 111\r\na=sendrecv\r\nm=video 9 UDP 96\r\na=sendonly\r\n"
    default_dir = "v=0\r\nm=video 9 UDP 96\r\na=rtpmap:96 VP8/90000\r\n"
    rejected = "v=0\r\nm=video 0 UDP 96\r\na=sendonly\r\n"
    assert sends({"sdp": {"type": "offer", "sdp": camera}}) is True
    assert sends({"sdp": default_dir}) is True
    assert sends({"sdp": {"type": "answer", "sdp": audio_only_recv}}) is False  # yalnız alır
    assert sends({"sdp": rejected}) is False and sends({"candidate": "x"}) is False


def _ws_ready(client, name):
    ws = client.websocket_connect("/ws/office")
    conn = ws.__enter__()
    conn.send_json({"type": "hello", "name": name})
    conn.receive_json()
    return ws, conn


def _peer_id(username):
    from api.presence import get_hub

    hub = get_hub()
    return next(pid for pid, peer in hub.peers.items() if str(peer.get("user_id") or "").casefold() == username)


def _drain_until(conn, kind, limit=40, **match):
    for _ in range(limit):
        event = conn.receive_json()
        if event.get("type") == kind and all(event.get(k) == v for k, v in match.items()):
            return event
    raise AssertionError(kind + " gelmedi")


def test_share_screen_and_camera_blocked_without_permission(monkeypatch):
    ada, deniz, cid, _ = _club(monkeypatch)
    voice = f"{cid}:sohbet"
    try:
        ws_a, a = _ws_ready(ada, "Ada")
        ws_d, d = _ws_ready(deniz, "Deniz")
        a.send_json({"type": "voice", "voice": True, "channel": voice})
        d.send_json({"type": "voice", "voice": True, "channel": voice, "camera": True})
        _drain_until(d, "peer", **{})
        ada_id, deniz_id = _peer_id("ada"), _peer_id("deniz")
        from api.presence import get_hub

        hub = get_hub()
        assert hub.peers[deniz_id]["camera"] is True  # yetki varken kamera açılır
        # Üye rolünden ekran paylaşımı yetkisi alınır
        assert ada.patch(f"/api/communities/{cid}/roles/member", json={"permissions": ["connect_voice", "send_messages"]}).status_code == 200
        d.send_json({"type": "voice", "voice": True, "channel": voice, "camera": True})
        _drain_until(d, "peer")
        assert hub.peers[deniz_id]["camera"] is False
        camera_sdp = {"type": "offer", "sdp": "v=0\r\nm=audio 9 UDP 111\r\na=sendrecv\r\nm=video 9 UDP 96\r\na=sendonly\r\n"}
        d.send_json({"type": "signal", "to": ada_id, "data": {"sdp": camera_sdp}})
        notice = _drain_until(d, "bot_notice")
        assert "ekran paylaşımı" in notice["text"].lower()
        audio_sdp = {"type": "offer", "sdp": "v=0\r\nm=audio 9 UDP 111\r\na=sendrecv\r\n"}
        d.send_json({"type": "signal", "to": ada_id, "data": {"sdp": audio_sdp}})
        relayed = _drain_until(a, "signal")
        assert relayed["from"] == deniz_id
        ws_a.__exit__(None, None, None)
        ws_d.__exit__(None, None, None)
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_voice_moderation_requires_permission_and_rank(monkeypatch):
    ada, deniz, cid, _ = _club(monkeypatch)
    voice = f"{cid}:sohbet"
    try:
        ws_a, a = _ws_ready(ada, "Ada")
        ws_d, d = _ws_ready(deniz, "Deniz")
        a.send_json({"type": "voice", "voice": True, "channel": voice})
        d.send_json({"type": "voice", "voice": True, "channel": voice})
        _drain_until(d, "peer")
        ada_id, deniz_id = _peer_id("ada"), _peer_id("deniz")
        from api.presence import get_hub

        hub = get_hub()
        # yetkisiz üye (deniz) kurucuya uygulayamaz
        d.send_json({"type": "voice_mod", "action": "mute", "target": ada_id})
        assert "yetkiniz yok" in _drain_until(d, "bot_notice")["text"]
        # kurucu susturur: hedefe voice_forced gider, durum sunucuda kalıcı
        a.send_json({"type": "voice_mod", "action": "mute", "target": deniz_id})
        assert _drain_until(d, "voice_forced")["muted"] is True
        assert hub.peers[deniz_id]["server_muted"] is True and hub.peers[deniz_id]["muted"] is True
        # kullanıcı kendini "açık" bildirse de sunucu susturması sürer
        d.send_json({"type": "voice", "voice": True, "channel": voice, "muted": False})
        _drain_until(d, "peer")
        assert hub.peers[deniz_id]["muted"] is True
        a.send_json({"type": "voice_mod", "action": "unmute", "target": deniz_id})
        assert _drain_until(d, "voice_forced")["muted"] is False
        # sağırlaştır + kanaldan at
        a.send_json({"type": "voice_mod", "action": "deafen", "target": deniz_id})
        assert _drain_until(d, "voice_forced")["deaf"] is True
        a.send_json({"type": "voice_mod", "action": "disconnect", "target": deniz_id})
        assert _drain_until(d, "voice_kicked")
        assert hub.peers[deniz_id]["voice"] is False and not hub.peers[deniz_id].get("server_deaf")
        ws_a.__exit__(None, None, None)
        ws_d.__exit__(None, None, None)
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)
