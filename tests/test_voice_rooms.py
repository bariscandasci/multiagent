"""Gelişmiş sesli oda: limit, kilit, bitrate, özel oda oluşturucu, geçici oda."""

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _founder, _lock, _person
from tests.test_workspace import _club


def _until(ws, kind):
    for _ in range(20):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_voice_limit_bitrate_and_capacity_gate(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder = _founder(app)
    a = _person(app, "limit1")
    b = _person(app, "limit2")
    try:
        made = founder.post("/api/channels", json={"name": "Ikili", "kind": "voice", "user_limit": 2, "bitrate": 128})
        assert made.status_code == 200
        body = made.json()
        assert body["max_users"] == 2 and body["user_limit"] == 2
        assert body["bitrate"] == 128
        assert body["is_locked"] is False

        patched = founder.patch("/api/channels/ikili", json={"bitrate": 256, "max_users": 2, "is_locked": True})
        assert patched.status_code == 200
        assert patched.json()["bitrate"] == 256 and patched.json()["is_locked"] is True

        with founder.websocket_connect("/ws/office") as owner:
            owner.send_json({"type": "hello", "name": "Kurucu"})
            owner.receive_json()
            owner.send_json({"type": "voice", "voice": True, "channel": "ikili"})
            peer = _until(owner, "peer")
            assert peer["peer"]["voiceChannel"] == "ikili"

        unlocked = founder.patch("/api/channels/ikili", json={"is_locked": False, "max_users": 1})
        assert unlocked.status_code == 200

        with a.websocket_connect("/ws/office") as one, b.websocket_connect("/ws/office") as two:
            one.send_json({"type": "hello", "name": "Bir"})
            one.receive_json()
            two.send_json({"type": "hello", "name": "Iki"})
            two.receive_json()
            one.send_json({"type": "voice", "voice": True, "channel": "ikili"})
            _until(one, "peer")
            two.send_json({"type": "voice", "voice": True, "channel": "ikili"})
            denied = _until(two, "error")
            assert "dolu" in denied["detail"].casefold()
    finally:
        for client in (founder, a, b):
            client.__exit__(None, None, None)


def test_temp_generator_spawn_and_auto_delete(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    owner = _person(app, "oda-sahip")
    member = _person(app, "oda-uye")
    try:
        club = _club(owner, member)
        gen = owner.post(
            f"/api/communities/{club}/channels",
            json={"name": "Ozel Oda Olustur", "kind": "generator"},
        )
        assert gen.status_code == 200
        assert gen.json()["is_temp_generator"] is True
        assert gen.json()["kind"] == "voice"

        spawned = member.post(f"/api/communities/{club}/channels/{gen.json()['name']}/spawn-temp")
        assert spawned.status_code == 200
        room = spawned.json()
        assert room["is_temporary"] is True
        assert room["owner_id"].casefold() == "oda-uye"
        key = room["key"]

        again = member.post(f"/api/communities/{club}/channels/{gen.json()['name']}/spawn-temp")
        assert again.status_code == 200
        assert again.json()["key"] == key

        with member.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Uye"})
            ws.receive_json()
            ws.send_json({"type": "voice", "voice": True, "channel": key})
            joined = _until(ws, "peer")
            assert joined["peer"]["voiceChannel"] == key
            ws.send_json({"type": "voice", "voice": False})
            _until(ws, "peer")
            removed = None
            for _ in range(40):
                event = ws.receive_json()
                if event.get("type") == "channel_removed":
                    removed = event
                    break
            assert removed is not None
            assert (removed.get("channel") or {}).get("key") == key or (removed.get("channel") or {}).get("name") == room["name"]
    finally:
        for client in (owner, member):
            client.__exit__(None, None, None)


def test_locked_voice_create_kind(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder = _founder(app)
    try:
        made = founder.post("/api/channels", json={"name": "Gizli", "kind": "locked-voice", "user_limit": 3})
        assert made.status_code == 200
        body = made.json()
        assert body["kind"] == "voice"
        assert body["is_locked"] is True and body["is_private"] is True
        assert body["max_users"] == 3
    finally:
        founder.__exit__(None, None, None)
