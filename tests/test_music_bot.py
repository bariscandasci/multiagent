"""Müzik Botu: komutlar, sesli kanal başına kuyruk, bot kartları ve ses akışı vekili."""

import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tools import music


def _fake_info(target):
    """Sahte yt-dlp araması (extract_flat): sorgudan türetilmiş tek sonuç."""
    assert target.startswith("ytsearch5:"), target
    name = target.split(":", 1)[1]
    slug = (name.replace(" ", "") + "xxxxxxxxxxx")[:11]
    return {"_type": "playlist", "entries": [{"id": slug, "title": name.title(), "uploader": "Sanatçı - Topic", "duration": 200}]}


def _until(ws, kind, **match):
    for _ in range(20):
        event = ws.receive_json()
        if event.get("type") == kind and all(event.get(key) == value for key, value in match.items()):
            return event
    raise AssertionError(kind + " gelmedi")


def test_music_commands_queue_and_embeds(monkeypatch):
    monkeypatch.setattr(music, "_extract_info", _fake_info)
    with TestClient(create_app(Orchestrator())) as client:
        with client.websocket_connect("/ws/office") as a, client.websocket_connect("/ws/office") as b:
            a.send_json({"type": "hello", "name": "Mehmet"}); a.receive_json()
            b.send_json({"type": "hello", "name": "Deniz"}); b.receive_json(); a.receive_json()
            # Sesli kanalda değilken komut çalışmaz
            a.send_json({"type": "music", "command": "play", "arg": "lofi", "channel": "genel"})
            assert "sesli kanala" in _until(a, "music_notice")["text"]
            a.send_json({"type": "voice", "voice": True, "channel": "room"}); _until(a, "peer")
            a.send_json({"type": "music", "command": "play", "arg": "lofi beats", "channel": "genel"})
            state = _until(b, "music_state")
            assert state["active"] and state["channel"] == "room" and state["current"]["title"] == "Lofi Beats"
            assert state["current"]["artist"] == "Sanatçı" and state["current"]["requested_by"] == "Mehmet"
            card = _until(b, "chat", channel="genel")
            assert card["name"] == "Müzik Botu" and card["embed"]["kind"] == "now_playing"
            # İkinci şarkı sıraya girer
            a.send_json({"type": "music", "command": "play", "arg": "jazz", "channel": "genel"})
            assert [row["title"] for row in _until(b, "music_state")["queue"]] == ["Jazz"]
            assert _until(b, "chat", channel="genel")["embed"]["kind"] == "queued"
            # Duraklat / devam, ses, döngü, hatalı ses
            a.send_json({"type": "music", "command": "pause", "channel": "genel"})
            assert _until(b, "music_state")["paused"] is True
            a.send_json({"type": "music", "command": "resume", "channel": "genel"})
            assert _until(b, "music_state")["paused"] is False
            a.send_json({"type": "music", "command": "volume", "arg": "150", "channel": "genel"})
            assert "0 ile 100" in _until(a, "music_notice")["text"]
            a.send_json({"type": "music", "command": "loop", "arg": "kuyruk", "channel": "genel"})
            assert _until(b, "music_state")["loop"] == "queue"
            # Geç: sıradaki şarkı çalar; yeni bağlanan da durumu görür
            a.send_json({"type": "music", "command": "skip", "channel": "genel"})
            assert _until(b, "music_state")["current"]["title"] == "Jazz"
            with client.websocket_connect("/ws/office") as c:
                c.send_json({"type": "hello", "name": "Ece"})
                welcome = c.receive_json()
                assert welcome["music"][0]["current"]["title"] == "Jazz"
            # Durdur: bot ayrılır
            a.send_json({"type": "music", "command": "stop", "channel": "genel"})
            assert _until(b, "music_state")["active"] is False
            a.send_json({"type": "music", "command": "skip", "channel": "genel"})
            assert "çalan bir şarkı yok" in _until(a, "music_notice")["text"]
            # Yalnız YouTube bağlantıları
            a.send_json({"type": "music", "command": "play", "arg": "https://evil.example/x", "channel": "genel"})
            assert "YouTube" in _until(a, "music_notice")["text"]


@pytest.mark.parametrize("url, video_id", [
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1", "dQw4w9WgXcQ"),
    ("https://youtu.be/dQw4w9WgXcQ?t=5", "dQw4w9WgXcQ"),
    ("https://music.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"),
    ("https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"),
])
def test_links_are_resolved_without_player_requests(monkeypatch, url, video_id):
    seen = []

    def search(target):
        seen.append(target)
        return {"entries": [{"id": "zzzzzzzzzzz", "title": "Başka"}, {"id": video_id, "title": "Never Gonna", "channel": "Rick", "duration": 213}]}

    monkeypatch.setattr(music, "_extract_info", search)
    track = music.resolve(url)
    assert track == {"id": video_id, "title": "Never Gonna", "artist": "Rick", "duration": 213,
                     "thumbnail": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg", "url": f"https://www.youtube.com/watch?v={video_id}"}
    # Yalnız arama yapılır: videonun kendi sayfası / oynatıcısı istenmez (YouTube bot doğrulaması oradan gelir).
    assert seen == ["ytsearch5:" + video_id]
    assert "extract_flat" in music.YDL_OPTIONS


def test_bad_links_and_unknown_videos(monkeypatch):
    monkeypatch.setattr(music, "_extract_info", lambda target: {"entries": []})
    with pytest.raises(music.MusicError, match="YouTube"):
        music.resolve("https://evil.example/watch?v=dQw4w9WgXcQ")
    with pytest.raises(music.MusicError, match="oynatma listeleri"):
        music.resolve("https://www.youtube.com/playlist?list=PL123")
    # Aramada çıkmayan bağlantı yine çalınır; süresi bilinmez
    fallback = music.resolve("https://youtu.be/dQw4w9WgXcQ")
    assert fallback["id"] == "dQw4w9WgXcQ" and fallback["duration"] == 0
    with pytest.raises(music.MusicError, match="sonuç"):
        music.resolve("hiçbir şey")


def test_player_reports_end_and_unplayable(monkeypatch):
    monkeypatch.setattr(music, "_extract_info", _fake_info)
    with TestClient(create_app(Orchestrator())) as client:
        with client.websocket_connect("/ws/office") as a:
            a.send_json({"type": "hello", "name": "Mehmet"}); a.receive_json()
            a.send_json({"type": "voice", "voice": True, "channel": "room"}); _until(a, "peer")
            for query in ("bir", "iki", "uc"):
                a.send_json({"type": "music", "command": "play", "arg": query, "channel": "genel"})
                _until(a, "music_state")
            a.send_json({"type": "music", "command": "loop", "arg": "kuyruk", "channel": "genel"})
            first = _until(a, "music_state")["current"]["id"]
            # Erken "bitti" (süre dolmadan) yok sayılır; yanlış şarkının bildirimi de
            a.send_json({"type": "music", "command": "ended", "arg": first})
            a.send_json({"type": "music", "command": "unplayable", "arg": "yanlisxxxxx"})
            # Oynatılamayan şarkı geçilir ve kuyruk döngüsünde bile sıraya geri eklenmez
            a.send_json({"type": "music", "command": "unplayable", "arg": first})
            seen = []
            while True:
                event = a.receive_json()
                seen.append(event)
                if event.get("type") == "music_state":
                    break
            assert any("oynatılamıyor" in str(event.get("text")) for event in seen if event.get("type") == "chat")
            assert seen[-1]["current"]["title"] == "Iki"
            assert [row["title"] for row in seen[-1]["queue"]] == ["Uc"]
