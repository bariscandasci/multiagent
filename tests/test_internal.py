"""Rust sunucusunun kullandığı iç hub köprüsü."""

from fastapi.testclient import TestClient

from api.app import create_app


def _client():
    return TestClient(create_app())


def test_bridge_is_absent_without_token(monkeypatch):
    monkeypatch.delenv("INTERNAL_TOKEN", raising=False)
    with _client() as client:
        assert client.get("/internal/hub/presence", headers={"x-internal-token": "x"}).status_code == 404
        assert client.post("/internal/hub/notify", json={"users": [], "payload": {}}).status_code == 404


def test_bridge_checks_token(monkeypatch):
    monkeypatch.setenv("INTERNAL_TOKEN", "secret")
    with _client() as client:
        assert client.get("/internal/hub/presence").status_code == 403
        assert client.get("/internal/hub/presence", headers={"x-internal-token": "nope"}).status_code == 403
        ok = client.get("/internal/hub/presence", headers={"x-internal-token": "secret"})
        assert ok.status_code == 200 and ok.json() == {"online": [], "statuses": {}}
        sent = client.post("/internal/hub/notify", headers={"x-internal-token": "secret"}, json={"users": ["a"], "payload": {"type": "x"}})
        assert sent.status_code == 200 and sent.json() == {"ok": True}
