"""Metin kanalında ekran paylaşımı: sesli kanal gerekmeden yayın, sinyal aktarımı ve temizlik."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator


def _until(ws, kind):
    for _ in range(12):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_text_channel_screen_share_lifecycle():
    with TestClient(create_app(Orchestrator())) as client:
        with client.websocket_connect("/ws/office") as a, client.websocket_connect("/ws/office") as b:
            a.send_json({"type": "hello", "name": "Mehmet Başar Tunç"}); me = a.receive_json()["self"]["id"]
            b.send_json({"type": "hello", "name": "Deniz"}); viewer = b.receive_json()["self"]["id"]; a.receive_json()
            # Sesli kanala bağlı olmadan #genel'de yayın başlar, herkes görür
            a.send_json({"type": "chat_share", "action": "start", "channel": "genel"})
            started = _until(b, "chat_share")
            assert started == {"type": "chat_share", "action": "start", "channel": "genel", "peer": me, "name": "Mehmet Başar Tunç"}
            _until(a, "chat_share")
            # Kanalda ikinci yayın reddedilir
            b.send_json({"type": "chat_share", "action": "start", "channel": "genel"})
            assert "zaten" in _until(b, "error")["detail"]
            # İzleyici ile yayıncı arasında sinyal taşınır
            b.send_json({"type": "share_signal", "to": me, "data": {"lane": "up", "watch": True, "channel": "genel"}})
            relayed = _until(a, "share_signal")
            assert relayed["from"] == viewer and relayed["data"]["watch"] is True and "to" not in relayed
            a.send_json({"type": "share_signal", "to": viewer, "data": {"lane": "down", "sdp": {"type": "offer", "sdp": "x"}}})
            assert _until(b, "share_signal")["data"]["sdp"]["type"] == "offer"
            # Yeni bağlanan yayını görür
            with client.websocket_connect("/ws/office") as c:
                c.send_json({"type": "hello", "name": "Ece"})
                welcome = c.receive_json()
                assert welcome["chat_shares"] == [{"channel": "genel", "peer": me, "name": "Mehmet Başar Tunç"}]
            # Durdurulunca herkes kapanışı alır
            a.send_json({"type": "chat_share", "action": "stop"})
            assert _until(b, "chat_share")["action"] == "stop"
            # Yayın yokken sinyal taşınmaz; olmayan kanalda yayın başlatılamaz
            b.send_json({"type": "share_signal", "to": me, "data": {"lane": "up", "watch": True}})
            a.send_json({"type": "chat_share", "action": "start", "channel": "yok"})
            assert "paylaşamazsınız" in _until(a, "error")["detail"]
            # Yayıncı koparsa kaydı silinir
            a.send_json({"type": "chat_share", "action": "start", "channel": "projeler"})
            _until(b, "chat_share")
        with client.websocket_connect("/ws/office") as d:
            d.send_json({"type": "hello", "name": "Defne"})
            assert d.receive_json()["chat_shares"] == []
