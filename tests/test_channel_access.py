"""Sesli kanal kilit / rol / kullanıcı limiti: sunucu tarafı doğrulama ve canlı yayın."""

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _founder, _lock, _person
from tests.test_workspace import _club


def _until(ws, kind):
    for _ in range(16):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_lock_and_role_gate_default_voice(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder = _founder(app)
    member = _person(app, "uye1")
    try:
        assert founder.post("/api/channels", json={"name": "ozel", "kind": "voice"}).status_code == 200
        locked = founder.patch("/api/channels/ozel", json={"is_locked": True})
        assert locked.status_code == 200 and locked.json()["is_locked"] is True

        with member.websocket_connect("/ws/office") as guest:
            guest.send_json({"type": "hello", "name": "Uye"})
            guest.receive_json()
            guest.send_json({"type": "voice", "voice": True, "channel": "ozel"})
            err = _until(guest, "error")
            assert "kilitli" in err["detail"].casefold()

        with founder.websocket_connect("/ws/office") as owner:
            owner.send_json({"type": "hello", "name": "Kurucu"})
            owner.receive_json()
            owner.send_json({"type": "voice", "voice": True, "channel": "ozel"})
            peer = _until(owner, "peer")
            assert peer["peer"]["voice"] is True and peer["peer"]["voiceChannel"] == "ozel"

        roles = founder.patch("/api/channels/ozel", json={"is_locked": False, "allowed_roles": ["owner"], "max_users": 2})
        assert roles.status_code == 200
        assert roles.json()["allowed_roles"] == ["owner"] and roles.json()["max_users"] == 2

        with member.websocket_connect("/ws/office") as guest:
            guest.send_json({"type": "hello", "name": "Uye"})
            guest.receive_json()
            guest.send_json({"type": "voice", "voice": True, "channel": "ozel"})
            denied = _until(guest, "error")
            detail = denied["detail"].casefold()
            assert "erişim" in detail or "yetki" in detail or "katılamaz" in detail

        with founder.websocket_connect("/ws/office") as a, member.websocket_connect("/ws/office") as b:
            a.send_json({"type": "hello", "name": "Kurucu"})
            a.receive_json()
            b.send_json({"type": "hello", "name": "Uye"})
            b.receive_json()
            a.receive_json()
            assert founder.patch("/api/channels/ozel", json={"is_locked": True}).status_code == 200
            event = _until(b, "channel_updated")
            assert event["channel"]["is_locked"] is True and event["channel"]["key"] == "ozel"
    finally:
        for client in (founder, member):
            client.__exit__(None, None, None)


def test_community_voice_role_and_broadcast(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    founder = _founder(app)
    try:
        club = _club(ada, deniz)
        made = ada.post(f"/api/communities/{club}/channels", json={"name": "toplanti", "kind": "voice"})
        assert made.status_code == 200
        key = made.json()["key"]
        patched = ada.patch("/api/channels/" + key.replace(":", "%3A"), json={"allowed_roles": ["owner", "admin"], "max_users": 3})
        assert patched.status_code == 200
        assert patched.json()["allowed_roles"] == ["owner", "admin"]

        with ada.websocket_connect("/ws/office") as owner_ws, deniz.websocket_connect("/ws/office") as member_ws:
            owner_ws.send_json({"type": "hello", "name": "Ada"})
            owner_ws.receive_json()
            member_ws.send_json({"type": "hello", "name": "Deniz"})
            member_ws.receive_json()
            owner_ws.receive_json()
            member_ws.send_json({"type": "voice", "voice": True, "channel": key})
            denied = _until(member_ws, "error")
            detail = denied["detail"].casefold()
            assert "erişim" in detail or "yetki" in detail or "katılamaz" in detail
            owner_ws.send_json({"type": "voice", "voice": True, "channel": key})
            joined = _until(owner_ws, "peer")
            assert joined["peer"]["voiceChannel"] == key
            assert ada.patch("/api/channels/" + key.replace(":", "%3A"), json={"is_locked": True}).status_code == 200
            live = _until(member_ws, "channel_updated")
            assert live["channel"]["is_locked"] is True and live["channel"]["key"] == key

        assert deniz.patch("/api/channels/room", json={"is_locked": True}).status_code == 403
        assert founder.patch("/api/channels/room", json={"is_locked": False}).status_code == 200
    finally:
        for client in (founder, ada, deniz):
            client.__exit__(None, None, None)


def test_channel_permission_overrides_persist_and_block_send(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder = _founder(app)
    member = _person(app, "uye2")
    try:
        saved = founder.patch("/api/channels/genel", json={"overrides": {"@everyone": {"send": -1, "react": -1}}})
        assert saved.status_code == 200, saved.text
        body = saved.json()
        assert body["overrides"]["@everyone"]["send"] == -1
        assert body["overrides"]["@everyone"]["react"] == -1
        again = founder.get("/api/communities/bcd")
        assert again.status_code == 200
        genel = next(item for item in again.json()["channels"] if item["name"] == "genel")
        assert genel["overrides"]["@everyone"]["send"] == -1

        with member.websocket_connect("/ws/office") as guest:
            guest.send_json({"type": "hello", "name": "Uye"})
            guest.receive_json()
            guest.send_json({"type": "chat", "channel": "genel", "text": "giremem"})
            err = _until(guest, "error")
            assert "mesaj" in err["detail"].casefold()

        hidden = founder.patch("/api/channels/genel", json={"overrides": {"@everyone": {"view": -1}, "admin": {"view": 1}}})
        assert hidden.status_code == 200
        assert hidden.json()["is_locked"] is True
        assert hidden.json()["allowed_roles"] == ["admin"]
        with member.websocket_connect("/ws/office") as guest:
            guest.send_json({"type": "hello", "name": "Uye"})
            guest.receive_json()
            guest.send_json({"type": "chat", "channel": "genel", "text": "gizli"})
            blocked = _until(guest, "error")
            assert blocked["detail"]
    finally:
        for client in (founder, member):
            client.__exit__(None, None, None)
