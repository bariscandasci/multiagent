"""Sosyal akış: gönderi, beğeni, yorum, takip."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator


def _lock(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")


def _person(app, username):
    client = TestClient(app)
    client.__enter__()
    response = client.post("/api/auth/register", json={
        "invite_code": "BCD-2026",
        "name": username.title(),
        "title": "Ekip",
        "username": username,
        "password": "uzun-sifre-1",
    })
    assert response.status_code == 200, response.text
    return client


def test_feed_create_like_comment_follow_and_topic_filter(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    try:
        listed = ada.get("/api/feed").json()
        assert "posts" in listed and "topics" in listed
        assert len(listed["posts"]) >= 1  # seed

        created = ada.post("/api/feed", json={
            "text": "Akış testi: FastAPI ile gerçek zamanlı ofis!",
            "topic": "Yazılım",
        })
        assert created.status_code == 200, created.text
        post = created.json()
        assert post["topic"] == "Yazılım" and post["text"].startswith("Akış testi")

        liked = ada.post(f"/api/feed/{post['id']}/like")
        assert liked.status_code == 200
        assert liked.json()["liked"] is True and liked.json()["likes"] >= 1

        comment = ada.post(f"/api/feed/{post['id']}/comments", json={"text": "Harika paylaşım"})
        assert comment.status_code == 200
        assert comment.json()["text"] == "Harika paylaşım"
        comments = ada.get(f"/api/feed/{post['id']}/comments").json()["comments"]
        assert any(row["text"] == "Harika paylaşım" for row in comments)

        follow = ada.post("/api/feed/follow/deniz")
        assert follow.status_code == 200 and follow.json()["following"] is True
        unf = ada.delete("/api/feed/follow/deniz")
        assert unf.status_code == 200 and unf.json()["following"] is False

        filtered = ada.get("/api/feed", params={"topic": "Yazılım", "sort": "new"}).json()
        assert all(not row.get("topic") or row["topic"] == "Yazılım" for row in filtered["posts"])
        assert any(row["id"] == post["id"] for row in filtered["posts"])

        mine = ada.get("/api/feed", params={"tab": "mine"}).json()
        assert any(row["id"] == post["id"] for row in mine["posts"])

        notes = ada.put("/api/feed/meta/notes", json={"text": "kişisel karalama"})
        assert notes.status_code == 200
        assert ada.get("/api/feed/meta/notes").json()["text"] == "kişisel karalama"

        sugg = ada.get("/api/feed/meta/suggestions").json()
        assert "servers" in sugg and "users" in sugg and "topics" in sugg
    finally:
        for client in (ada, deniz):
            client.__exit__(None, None, None)
