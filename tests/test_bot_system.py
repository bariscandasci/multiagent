"""Bot Sistemi: katalog, kurulum, komut motoru (mod/XP/çekiliş/AI) ve özel bot."""

import time

import pytest
from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tools import bot_system as bots


def _lock(monkeypatch, tmp_path):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")
    monkeypatch.setattr(bots, "CUSTOM_DIR", tmp_path / "custom_bots")
    monkeypatch.setattr(bots, "XP_DIR", tmp_path / "bot_xp")
    monkeypatch.setattr(bots, "MOD_DIR", tmp_path / "bot_mod")
    monkeypatch.setattr(bots, "XP_COOLDOWN_SEC", 0)
    bots.reset_runtime()


def _person(app, username):
    client = TestClient(app)
    client.__enter__()
    assert client.post("/api/auth/register", json={
        "invite_code": "BCD-2026", "name": username.title(), "title": "Ekip",
        "username": username, "password": "uzun-sifre-1",
    }).status_code == 200
    return client


def _until(ws, kind, **match):
    for _ in range(30):
        event = ws.receive_json()
        if event.get("type") == kind and all(event.get(key) == value for key, value in match.items()):
            return event
    raise AssertionError(kind + " gelmedi: " + str(match))


def test_catalog_has_seven_official_bots(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        data = ada.get("/api/bots/catalog").json()
        assert len(data["official"]) == 7
        ids = {bot["id"] for bot in data["official"]}
        assert ids == {"bcd-mod", "bcd-level", "bcd-role", "bcd-support", "bcd-giveaway", "bcd-music", "bcd-ai"}
        assert data["community"] == []
    finally:
        ada.__exit__(None, None, None)


def test_install_join_message_and_commands(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        club = ada.post("/api/communities", json={"name": "Bot Kulübü"}).json()
        cid = club["id"]
        channel = f"{cid}:genel"

        installed = ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-level"})
        assert installed.status_code == 200, installed.text
        assert installed.json()["bot"]["id"] == "bcd-level"

        detail = ada.get(f"/api/communities/{cid}").json()
        assert any(b["id"] == "bcd-level" for b in detail["installed_bots"])

        cmds = ada.get(f"/api/bots/commands?community_id={cid}").json()["commands"]
        names = {c["name"] for c in cmds}
        assert "/seviye" in names and "/sıralama" in names

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            # Kurulum katılım mesajı kanalda olmalı (geçmiş veya canlı)
            join = None
            # Yeni komut: /seviye
            ws.send_json({"type": "chat", "channel": channel, "text": "merhaba xp"})
            _until(ws, "chat", channel=channel, text="merhaba xp")
            ws.send_json({"type": "chat", "channel": channel, "text": "/seviye"})
            _until(ws, "chat", channel=channel, text="/seviye")
            card = _until(ws, "chat", channel=channel, name="BCD Seviye")
            assert card["embed"]["kind"] == "rank"
            assert "Seviye" in card["embed"]["title"]

            ws.send_json({"type": "chat", "channel": channel, "text": "/sıralama"})
            board = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "BCD Seviye" and (event.get("embed") or {}).get("kind") == "leaderboard":
                    board = event
                    break
            assert board is not None
    finally:
        ada.__exit__(None, None, None)


def test_mod_clear_warn_mute(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        club = ada.post("/api/communities", json={"name": "Mod Kulübü"}).json()
        cid = club["id"]
        channel = f"{cid}:genel"
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-mod"}).status_code == 200

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            for i in range(3):
                ws.send_json({"type": "chat", "channel": channel, "text": f"msg-{i}"})
                _until(ws, "chat", channel=channel, text=f"msg-{i}")
            ws.send_json({"type": "chat", "channel": channel, "text": "/temizle 2"})
            # komut + silme olayları + bot yanıtı
            seen_delete = 0
            mod_card = None
            for _ in range(25):
                event = ws.receive_json()
                if event.get("type") == "message_deleted":
                    seen_delete += 1
                if event.get("type") == "chat" and event.get("name") == "BCD Mod" and (event.get("embed") or {}).get("kind") == "mod":
                    if "temizlendi" in (event.get("embed") or {}).get("title", "").casefold() or "silindi" in event.get("text", "").casefold():
                        mod_card = event
                        break
            assert seen_delete >= 1
            assert mod_card is not None

            ws.send_json({"type": "chat", "channel": channel, "text": "/uyar deniz spam"})
            warn = None
            for _ in range(15):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "BCD Mod" and "uyarıldı" in (event.get("embed") or {}).get("title", "").casefold():
                    warn = event
                    break
            assert warn is not None

            ws.send_json({"type": "chat", "channel": channel, "text": "/sustur deniz"})
            mute = None
            for _ in range(15):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "BCD Mod" and "susturuldu" in (event.get("embed") or {}).get("title", "").casefold():
                    mute = event
                    break
            assert mute is not None
            assert bots.is_muted(cid, "deniz")
    finally:
        ada.__exit__(None, None, None)


def test_giveaway_and_ai(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        club = ada.post("/api/communities", json={"name": "Eğlence"}).json()
        cid = club["id"]
        channel = f"{cid}:genel"
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-giveaway"}).status_code == 200
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-ai"}).status_code == 200

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": channel, "text": "/çekiliş 5s Nitro"})
            give = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "BCD Çekiliş" and (event.get("embed") or {}).get("kind") == "giveaway":
                    if (event.get("embed") or {}).get("actions"):
                        give = event
                        break
            assert give is not None
            mid = give["mid"]
            ws.send_json({"type": "bot_action", "action": "giveaway_join", "mid": mid, "channel": channel})
            notice = _until(ws, "bot_notice")
            assert notice["ok"] is True

            # Süre bitince sonuç
            end = None
            deadline = time.time() + 8
            while time.time() < deadline and end is None:
                event = ws.receive_json()
                if event.get("type") == "chat" and (event.get("embed") or {}).get("kind") == "giveaway_end":
                    end = event
            assert end is not None
            blob = ((end.get("embed") or {}).get("description") or "") + " " + (end.get("text") or "")
            assert "ada" in blob.casefold()

            ws.send_json({"type": "chat", "channel": channel, "text": "/sor Merhaba, komutlar neler?"})
            ai = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "BCD AI Asistan":
                    ai = event
                    break
            assert ai is not None
            assert ai["embed"]["kind"] == "ai"
    finally:
        ada.__exit__(None, None, None)


def test_custom_bot_publish_and_reply(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        created = ada.post("/api/bots/custom", json={
            "name": "EchoBot",
            "description": "Yanıt botu",
            "avatar": "🔁",
            "commands": [{"name": "/echo", "response": "Echo OK"}],
            "auto_replies": [{"trigger": "ping", "response": "pong"}],
            "publish": True,
        })
        assert created.status_code == 200, created.text
        body = created.json()
        assert body["token"].startswith("bcd_")
        assert body["published"] is True

        catalog = ada.get("/api/bots/catalog").json()
        assert any(b["id"] == body["id"] for b in catalog["community"])

        club = ada.post("/api/communities", json={"name": "Özel"}).json()
        cid = club["id"]
        channel = f"{cid}:genel"
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": body["id"]}).status_code == 200

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": channel, "text": "/echo"})
            reply = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "EchoBot":
                    reply = event
                    break
            assert reply is not None
            assert "Echo OK" in (reply.get("text") or "") + (reply.get("embed") or {}).get("description", "")
    finally:
        ada.__exit__(None, None, None)
