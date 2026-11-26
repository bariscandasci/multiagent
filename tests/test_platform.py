import json
import time

import pytest

from fastapi.testclient import TestClient

from api.app import create_app
from api.db import init_db, list_users, save_message
from api.presence import get_hub, live_position, playback_offset
from config import ROOT


@pytest.mark.file_backend
def test_sqlite_migrates_users_from_json(tmp_path, monkeypatch):
    users = tmp_path / "kullanicilar.json"
    users.write_text(
        json.dumps(
            {
                "invite_code": "BCD-2026",
                "founder": {"name": "Ada", "title": "Kurucu"},
                "users": [
                    {
                        "username": "ada",
                        "name": "Ada Lovelace",
                        "title": "Ar-Ge",
                        "password_hash": "pbkdf2_sha256$1$ab$cd",
                        "role": "employee",
                        "disabled": False,
                        "created_at": "2026-01-01T00:00:00+00:00",
                    }
                ],
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    monkeypatch.setattr("api.auth.USERS_PATH", users)
    monkeypatch.setattr("api.db.DB_PATH", tmp_path / "ofis.db")
    imported = init_db()
    assert imported == 1
    rows = list_users()
    assert rows[0]["username"] == "ada"
    assert rows[0]["name"] == "Ada Lovelace"
    assert rows[0]["password_hash"].startswith("pbkdf2_sha256$")


def test_text_channel_history_survives_hub_reset(tmp_path, monkeypatch):
    monkeypatch.setattr("api.db.DB_PATH", tmp_path / "ofis.db")
    init_db()
    save_message(
        {
            "channel": "genel",
            "id": "p1",
            "name": "Ada",
            "text": "merhaba ofis",
            "mentions": [],
            "agent": False,
            "at": "2026-01-01T00:00:00+00:00",
        }
    )
    get_hub().reset()
    assert get_hub().channels["genel"][0]["text"] == "merhaba ofis"


def test_new_channel_is_created_and_listed():
    client = TestClient(create_app())
    created = client.post("/api/channels", json={"name": "Duyurular", "kind": "text"})
    assert created.status_code == 200
    assert created.json()["name"] == "duyurular"
    assert created.json()["kind"] == "text"
    listed = client.get("/api/channels")
    assert listed.status_code == 200
    names = [item["name"] for item in listed.json()["catalog"]]
    assert "duyurular" in names
    assert listed.json()["channels"]["genel"] == []
    assert "duyurular" in listed.json()["channels"]
    again = client.post("/api/channels", json={"name": "Duyurular", "kind": "Metin Kanalı"})
    assert again.status_code == 409


def test_youtube_start_offset_uses_started_at():
    assert playback_offset(1_000, 1_045) == 45
    assert playback_offset(2_000, 1_900) == 0
    hub = get_hub()
    hub.reset()
    event = hub.publish_screen(
        {"type": "screen_media", "mode": "youtube", "video_id": "jNQXAC9IVRw", "timestamp": 12}
    )
    assert event["mode"] == "youtube"
    assert event["is_playing"] is True
    assert abs((event["started_at"] + 12) - time.time()) < 5
    view = hub.media_view()
    assert view["started_at"] == event["started_at"]
    assert view["is_playing"] is True
    assert view["timestamp"] == playback_offset(event["started_at"])
    share = hub.publish_screen({"type": "screen_media", "mode": "share"})
    assert share["type"] == "screen_media"
    assert share["mode"] == "share"
    assert hub.media_view()["mode"] == "share"


def test_only_the_host_can_pause_and_resume_the_shared_video():
    hub = get_hub()
    hub.reset()
    host, _, created = hub.admit({"type": "hello", "name": "Ada"}, user_id="ada", user_key="ada")
    guest, _, _ = hub.admit({"type": "hello", "name": "Deniz"}, user_id="deniz", user_key="deniz")
    assert created and host and guest
    started = hub.apply(host, {"type": "youtube", "video_id": "jNQXAC9IVRw", "playing": True, "timestamp": 10})
    assert started["type"] == "screen_media"
    assert hub.media["type"] == "youtube"
    assert hub.media["host_id"] == "ada"
    assert hub.media["host_name"] == "Ada"
    denied = hub.apply(guest, {"type": "screen_control", "action": "pause", "current_time": 11})
    assert denied is None
    assert hub.media["is_playing"] is True
    paused = hub.apply(host, {"type": "screen_control", "action": "pause", "current_time": 15.5})
    assert paused["type"] == "screen_sync"
    assert hub.media["is_playing"] is False
    assert abs(hub.media["position_sec"] - 15.5) < 0.01
    frozen = live_position(hub.media, now=hub.media["updated_at"] + 40)
    assert abs(frozen - 15.5) < 0.01
    assert abs(hub.media_view()["position_sec"] - 15.5) < 0.01
    resumed = hub.apply(host, {"type": "screen_control", "action": "play", "current_time": 15.5})
    assert resumed["type"] == "screen_sync"
    assert resumed["office_screen_state"]["is_playing"] is True
    later = live_position(hub.media, now=hub.media["updated_at"] + 8)
    assert later >= 23
    hub.peers[guest]["role"] = "founder"
    admin = hub.apply(guest, {"type": "screen_control", "action": "pause", "current_time": later})
    assert admin["type"] == "screen_sync"
    assert hub.media["is_playing"] is False
    assert abs(hub.media["position_sec"] - later) < 0.01


def test_desktop_version_reads_package_json():
    client = TestClient(create_app())
    response = client.get("/api/desktop/version")
    assert response.status_code == 200
    package = json.loads((ROOT / "desktop-app" / "package.json").read_text(encoding="utf-8"))
    body = response.json()
    assert body["version"] == package["version"]
    assert body["download_url"] == "/download/windows"
    assert body["release_notes"]
