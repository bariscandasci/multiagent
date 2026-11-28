"""Keşfet: herkese açık vitrin, yayınlama ayarı, örnek topluluklar ve davetsiz katılım."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _lock, _person


def test_discover_publish_and_join_public(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    try:
        empty = deniz.get("/api/communities/discover").json()
        assert "Science & Technology" in empty["categories"]
        cards = empty["communities"]
        assert cards[0]["id"] == "bcd" and cards[0]["name"] == "BCD Technologies Resmi" and cards[0]["joined"]
        examples = [card for card in cards if card["example"]]
        assert examples and all(card["verified"] and card["members"] > 0 for card in examples)

        club = ada.post("/api/communities", json={"name": "Tasarım Kulübü"}).json()
        assert club["is_public"] is False
        assert club["id"] not in {card["id"] for card in deniz.get("/api/communities/discover").json()["communities"]}
        assert deniz.post(f"/api/communities/{club['id']}/join-public").status_code == 403

        url = f"/api/communities/{club['id']}"
        assert deniz.patch(url, json={"is_public": True}).status_code == 403
        assert ada.patch(url, json={"is_public": True}).status_code == 422, "açıklamasız yayınlanmaz"
        assert ada.patch(url, json={"category": "Uzay"}).status_code == 422
        saved = ada.patch(url, json={"description": "Arayüz ve marka tasarımı üzerine haftalık eleştiri.", "category": "Entertainment", "is_public": True})
        assert saved.status_code == 200 and saved.json()["is_public"] and saved.json()["category"] == "Entertainment"

        card = next(item for item in deniz.get("/api/communities/discover").json()["communities"] if item["id"] == club["id"])
        assert card == {**card, "joined": False, "members": 1, "category": "Entertainment", "example": False}

        joined = deniz.post(f"/api/communities/{club['id']}/join-public")
        assert joined.status_code == 200 and joined.json()["role"]["id"] == "member"
        assert club["id"] in {item["id"] for item in deniz.get("/api/communities").json()["communities"]}
        assert next(item for item in deniz.get("/api/communities/discover").json()["communities"] if item["id"] == club["id"])["members"] == 2

        # Örnek topluluk ilk katılımda gerçek, herkese açık topluluk olur; ikinci kişi aynısına katılır.
        example = examples[0]
        first = deniz.post(f"/api/communities/{example['id']}/join-public").json()
        assert first["id"] == example["id"] and first["is_public"] and first["role"] is not None
        second = ada.post(f"/api/communities/{example['id']}/join-public").json()
        assert second["id"] == example["id"]
        real = next(item for item in ada.get("/api/communities/discover").json()["communities"] if item["id"] == example["id"])
        assert real["example"] is False and real["joined"] and real["verified"]
        detail = deniz.get(f"/api/communities/{example['id']}").json()
        assert [channel["key"] for channel in detail["channels"]][0] == f"{example['id']}:genel"

        assert deniz.post("/api/communities/c-0000000000/join-public").status_code == 404
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_example_join_without_login_is_saved():
    """Giriş kapalıyken (yerel kurucu) örnek topluluğa katılan kişi sahibi olur; topluluk yine kaydedilmeli."""
    with TestClient(create_app(Orchestrator())) as client:
        example = next(card for card in client.get("/api/communities/discover").json()["communities"] if card["example"])
        assert client.post(f"/api/communities/{example['id']}/join-public").status_code == 200
        assert example["id"] in {item["id"] for item in client.get("/api/communities").json()["communities"]}
