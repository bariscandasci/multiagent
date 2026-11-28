"""Ses / kamera / ekran paylaşımı sinyali yalnız aynı sesli kanaldaki kişiler arasında taşınır."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator


def _until(ws, kind):
    for _ in range(12):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_signals_stay_inside_the_voice_room():
    with TestClient(create_app(Orchestrator())) as client:
        assert client.post("/api/channels", json={"name": "oyun", "kind": "voice"}).status_code == 200
        with client.websocket_connect("/ws/office") as a, client.websocket_connect("/ws/office") as b, client.websocket_connect("/ws/office") as c:
            ids = []
            for ws, name in ((a, "Ada"), (b, "Deniz"), (c, "Ece")):
                ws.send_json({"type": "hello", "name": name})
                ids.append(ws.receive_json()["self"]["id"])
            ada, deniz, ece = ids
            a.send_json({"type": "voice", "voice": True, "channel": "room"}); _until(a, "peer")
            b.send_json({"type": "voice", "voice": True, "channel": "room"}); _until(b, "peer")
            # Aynı sesli kanal: sinyal taşınır
            a.send_json({"type": "signal", "to": deniz, "data": {"sdp": {"type": "offer", "sdp": "x"}}})
            got = _until(b, "signal")
            assert got["from"] == ada and "to" not in got
            # Sesli kanalda olmayan Ece'ye (ve Ece'den) hiçbir sinyal gitmez
            a.send_json({"type": "signal", "to": ece, "data": {"sdp": {"type": "offer", "sdp": "x"}}})
            c.send_json({"type": "signal", "to": ada, "data": {"sdp": {"type": "offer", "sdp": "x"}}})
            # Başka sesli kanaldaki kişiye de gitmez
            c.send_json({"type": "voice", "voice": True, "channel": "oyun"}); _until(c, "peer")
            a.send_json({"type": "signal", "to": ece, "data": {"candidate": {"candidate": "x"}}})
            a.send_json({"type": "ping"})
            for ws in (a, c):
                ws.send_json({"type": "ping"})
                seen = []
                while True:
                    event = ws.receive_json()
                    seen.append(event["type"])
                    if event["type"] in ("pong", "screen_sync"):
                        break
                assert "signal" not in seen, seen
            # Ece aynı kanala gelince sinyal taşınır
            c.send_json({"type": "voice", "voice": True, "channel": "room"}); _until(c, "peer")
            a.send_json({"type": "signal", "to": ece, "data": {"candidate": {"candidate": "y"}}})
            assert _until(c, "signal")["data"]["candidate"]["candidate"] == "y"


def test_silent_connections_are_marked_stale():
    from api.presence import STALE_AFTER, get_hub

    with TestClient(create_app(Orchestrator())) as client:
        with client.websocket_connect("/ws/office") as a:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            hub = get_hub()
            conn_id = next(iter(hub.sockets))
            assert hub.stale_conns() == []
            # Uygulama zorla kapatıldı: hiç mesaj gelmiyor -> bağlantı ölü sayılır
            hub.last_seen[conn_id] -= STALE_AFTER + 1
            assert hub.stale_conns() == [conn_id]
            # Her mesaj (3 sn'lik ping dahil) bağlantıyı canlı tutar
            a.send_json({"type": "ping"}); a.receive_json()
            assert hub.stale_conns() == []
