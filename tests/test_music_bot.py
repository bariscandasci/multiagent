"""Müzik Botu: komutlar, sesli kanal başına kuyruk, bot kartları ve ses akışı vekili."""

import httpx
from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tools import music


def _fake_info(target):
    name = target.split(":", 1)[-1] if target.startswith("ytsearch1:") else target.rsplit("=", 1)[-1]
    slug = (name.replace(" ", "") + "xxxxxxxxxxx")[:11]
    return {"id": slug, "title": name.title(), "uploader": "Sanatçı - Topic", "duration": 200,
            "url": "https://media.example/" + slug, "http_headers": {"User-Agent": "yt"}}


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


def test_music_stream_proxy_supports_range_and_refresh(monkeypatch):
    calls = []

    def fake_source(video_id, fresh=False):
        calls.append(fresh)
        return ("https://media.example/old" if not fresh else "https://media.example/new"), {"User-Agent": "yt"}

    def handler(request):
        if request.url.path == "/old":
            return httpx.Response(403)
        assert request.headers["range"] == "bytes=0-3"
        return httpx.Response(206, content=b"abcd", headers={"content-type": "audio/mp4", "content-range": "bytes 0-3/10", "content-length": "4"})

    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: real(transport=httpx.MockTransport(handler), **kwargs))
    monkeypatch.setattr(music, "stream_source", fake_source)
    with TestClient(create_app(Orchestrator())) as client:
        response = client.get("/api/music/stream/abcdefghijk", headers={"range": "bytes=0-3"})
        assert response.status_code == 206 and response.content == b"abcd"
        assert response.headers["content-range"] == "bytes 0-3/10" and response.headers["content-type"] == "audio/mp4"
        assert calls == [False, True], "süresi dolan adres bir kez yenilenmeli"
        monkeypatch.setattr(music, "stream_source", lambda video_id, fresh=False: (_ for _ in ()).throw(music.MusicError("Geçersiz şarkı kimliği.")))
        assert client.get("/api/music/stream/kotu").status_code == 404
        assert client.get("/music.js").status_code == 200
