"""Arkadaşlık istekleri ve birebir özel mesajlar (topluluktan bağımsız)."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _lock, _person


def test_friend_requests_and_direct_messages(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    try:
        assert ada.post("/api/social/requests", json={"username": "ada"}).status_code == 422
        assert ada.post("/api/social/requests", json={"username": "yok"}).status_code == 404
        assert ada.post("/api/social/requests", json={"username": "Deniz"}).json() == {"status": "pending"}
        assert ada.post("/api/social/requests", json={"username": "deniz"}).status_code == 409
        assert [row["username"] for row in ada.get("/api/social").json()["outgoing"]] == ["deniz"]
        assert [row["username"] for row in deniz.get("/api/social").json()["incoming"]] == ["ada"]
        # Arkadaş olmadan DM yok
        assert ada.post("/api/social/dm/deniz", json={"text": "selam"}).status_code == 403
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d, ece.websocket_connect("/ws/office") as e:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"}); d.receive_json(); a.receive_json()
            e.send_json({"type": "hello", "name": "Ece"}); e.receive_json(); a.receive_json(); d.receive_json()
            assert deniz.post("/api/social/requests/ada/accept").status_code == 200
            assert a.receive_json() == {"type": "social", "event": "accepted"}
            assert d.receive_json() == {"type": "social", "event": "accepted"}
            sent = ada.post("/api/social/dm/deniz", json={"text": "selam deniz"}).json()
            assert sent["sender"] == "ada" and sent["recipient"] == "deniz"
            assert a.receive_json()["message"]["mid"] == sent["mid"]
            assert d.receive_json()["message"]["text"] == "selam deniz"
            # Üçüncü kişi özel mesajı almaz
            e.send_json({"type": "ping"})
            assert e.receive_json()["type"] == "screen_sync"
        friends = ada.get("/api/social").json()["friends"]
        assert [row["username"] for row in friends] == ["deniz"]
        history = deniz.get("/api/social/dm/ada").json()["messages"]
        assert [row["text"] for row in history] == ["selam deniz"]
        assert ece.get("/api/social/dm/ada").status_code == 403
        # Karşılıklı istek kendiliğinden kabul edilir; arkadaşlıktan çıkarma
        ece.post("/api/social/requests", json={"username": "ada"})
        assert ada.post("/api/social/requests", json={"username": "ece"}).json() == {"status": "accepted"}
        assert ada.delete("/api/social/friends/ece").status_code == 200
        assert [row["username"] for row in ada.get("/api/social").json()["friends"]] == ["deniz"]
    finally:
        for client in (ada, deniz, ece):
            client.__exit__(None, None, None)


def test_social_needs_a_real_account():
    with TestClient(create_app(Orchestrator())) as client:
        assert client.get("/api/social").status_code == 401
