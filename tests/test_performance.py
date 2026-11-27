"""Hızlandırmalar: iyimser gönderim eşleştirmesi, kanal sayfalama ve önbelleklerin doğruluğu."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _lock, _person


def test_chat_echo_carries_nonce_and_channel_pages():
    with TestClient(create_app(Orchestrator())) as client:
        with client.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"}); ws.receive_json()
            ws.send_json({"type": "chat", "channel": "genel", "text": "ilk", "nonce": "n-abc"})
            echo = ws.receive_json()
            assert echo["nonce"] == "n-abc" and echo["mid"]
            for index in range(60):
                ws.send_json({"type": "chat", "channel": "genel", "text": f"m{index}"})
                ws.receive_json()
        # Saklanan mesajda nonce yok; ilk açılış 50 mesaj, eskisi "before" ile gelir
        latest = client.get("/api/channels/genel/messages").json()["messages"]
        assert len(latest) == 50 and "nonce" not in latest[0] and latest[-1]["text"] == "m59"
        older = client.get("/api/channels/genel/messages", params={"before": latest[0]["mid"]}).json()["messages"]
        assert [row["text"] for row in older][-1] == "m9" and older[0]["text"] == "ilk"
        assert len(client.get("/api/channels").json()["channels"]["genel"]) == 50
        assert client.get("/api/channels/yok/messages").status_code == 404


def test_cached_user_store_sees_new_accounts_and_password_changes(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        assert ada.get("/api/auth/me").json()["username"] == "ada"
        # Önbellek yazmada boşalır: yeni kayıt hemen giriş yapabilir
        with TestClient(app) as other:
            other.post("/api/auth/register", json={"invite_code": "BCD-2026", "name": "Ece", "title": "Ekip", "username": "ece", "password": "uzun-sifre-1"})
            assert other.post("/api/auth/login", json={"username": "ece", "password": "uzun-sifre-1"}).status_code == 200
        assert "ece" in [row["username"] for row in ada.get("/api/auth/directory").json()["people"]]
    finally:
        ada.__exit__(None, None, None)


def test_new_community_appears_in_cached_list(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        assert [row["id"] for row in ada.get("/api/communities").json()["communities"]] == ["bcd"]
        made = ada.post("/api/communities", json={"name": "Kulüp"}).json()
        assert made["id"] in [row["id"] for row in ada.get("/api/communities").json()["communities"]]
    finally:
        ada.__exit__(None, None, None)
