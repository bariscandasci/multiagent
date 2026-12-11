"""Bot Sistemi: katalog, kurulum, komut motoru (mod/XP/çekiliş/ticket/AI) ve özel bot."""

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
    monkeypatch.setattr(bots, "ECON_DIR", tmp_path / "bot_economy")
    monkeypatch.setattr(bots, "XP_COOLDOWN_SEC", 0)
    monkeypatch.setattr(bots, "XP_VOICE_COOLDOWN_SEC", 0)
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


def test_catalog_has_twenty_four_bots_with_svg_banners(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        data = ada.get("/api/bots/catalog").json()
        assert len(data["official"]) == 10
        ids = {bot["id"] for bot in data["official"]}
        assert ids == {
            "bcd-bot", "bcd-roster", "bcd-mod", "bcd-role",
            "bcd-support", "bcd-giveaway", "bcd-level", "bcd-ai", "bcd-barber", "bcd-events",
        }
        assert len(data["community"]) == 16
        community_ids = {bot["id"] for bot in data["community"]}
        assert {
            "bcd-music", "lofi-radio", "vibeup-dj", "okey-master", "pofu-pet",
            "squary-trivia", "steam-esport", "bcd-stream", "emojify-studio",
            "invite-tracker", "bcd-statup", "bcd-economy", "bcd-guard",
            "umayzeka", "devhub-git", "pomodoro-focus",
        } <= community_ids
        for bot in data["official"] + data["community"]:
            assert str(bot.get("banner") or "").startswith("data:image/svg+xml"), bot["id"]
            assert bot.get("brand")
            assert bot.get("short")
        assert "filters" in data
        filtered = ada.get("/api/bots/catalog?category=Moderasyon").json()
        assert all("Moderasyon" in (b.get("filter") or b.get("category") or "") for b in filtered["official"] + filtered["community"])
        detail = ada.get("/api/bots/bcd-mod").json()
        assert detail["bot"]["id"] == "bcd-mod"
        assert detail["bot"]["banner"].startswith("data:image/svg+xml")
        assert detail["bot"]["commands"][0].get("example")
        assert len(detail["bot"]["permissions"]) >= 8
        assert detail["similar"]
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
        assert "/seviye" in names and ("/sıralama" in names or "/siralama" in names)

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": channel, "text": "merhaba xp"})
            _until(ws, "chat", channel=channel, text="merhaba xp")
            ws.send_json({"type": "chat", "channel": channel, "text": "/seviye"})
            _until(ws, "chat", channel=channel, text="/seviye")
            card = _until(ws, "chat", channel=channel, name="BCD Seviye")
            assert card["embed"]["kind"] == "rank"
            assert "Seviye" in card["embed"]["title"]

            ws.send_json({"type": "chat", "channel": channel, "text": "/siralama"})
            board = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and event.get("name") == "BCD Seviye" and (event.get("embed") or {}).get("kind") == "leaderboard":
                    board = event
                    break
            assert board is not None

            ws.send_json({"type": "chat", "channel": channel, "text": "/yardim"})
            help_card = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and (event.get("embed") or {}).get("kind") == "help":
                    help_card = event
                    break
            assert help_card is not None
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
            ws.send_json({"type": "chat", "channel": channel, "text": "/sil 2"})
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


def test_giveaway_ticket_and_ai(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        club = ada.post("/api/communities", json={"name": "Eğlence"}).json()
        cid = club["id"]
        channel = f"{cid}:genel"
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-giveaway"}).status_code == 200
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-ai"}).status_code == 200
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-support"}).status_code == 200

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": channel, "text": "/cekilis 5s Nitro"})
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

            end = None
            deadline = time.time() + 8
            while time.time() < deadline and end is None:
                event = ws.receive_json()
                if event.get("type") == "chat" and (event.get("embed") or {}).get("kind") == "giveaway_end":
                    end = event
            assert end is not None
            blob = ((end.get("embed") or {}).get("description") or "") + " " + (end.get("text") or "")
            assert "ada" in blob.casefold()

            ws.send_json({"type": "chat", "channel": channel, "text": "/ticket-kur"})
            panel = None
            for _ in range(20):
                event = ws.receive_json()
                if event.get("type") == "chat" and (event.get("embed") or {}).get("kind") == "ticket_panel":
                    panel = event
                    break
            assert panel is not None
            assert any(a.get("id") == "ticket_open" for a in (panel.get("embed") or {}).get("actions") or [])

            ws.send_json({"type": "bot_action", "action": "ticket_open", "mid": panel["mid"], "channel": channel})
            ticket_notice = None
            ticket_chat = None
            for _ in range(25):
                event = ws.receive_json()
                if event.get("type") == "bot_notice":
                    ticket_notice = event
                if event.get("type") == "chat" and (event.get("embed") or {}).get("kind") == "ticket":
                    ticket_chat = event
                if ticket_notice and ticket_chat:
                    break
            assert ticket_notice and ticket_notice.get("ok") is True
            assert ticket_chat is not None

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
            "banner": "linear-gradient(135deg,#111,#5865f2)",
            "system_prompt": "Kısa ve net yanıt ver.",
            "permissions": ["Mesaj gönder", "Kanal görüntüle"],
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


def test_bot_runs_only_in_selected_text_channels(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    deniz = _person(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Randevu Kulübü"}).json()
        cid = club["id"]
        genel = f"{cid}:genel"
        made = ada.post(f"/api/communities/{cid}/channels", json={"name": "Randevu", "kind": "text"})
        assert made.status_code == 200, made.text
        randevu = made.json()["key"]
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-level"}).status_code == 200
        assert bots.bot_runs_in(cid, "bcd-level", genel) and bots.bot_runs_in(cid, "bcd-level", randevu)

        saved = ada.patch(f"/api/bots/install/{cid}/bcd-level", json={"channels": [randevu]})
        assert saved.status_code == 200, saved.text
        assert saved.json()["bot"]["channels"] == [randevu]
        assert saved.json()["bot"]["all_channels"] is False
        assert bots.bot_runs_in(cid, "bcd-level", randevu)
        assert not bots.bot_runs_in(cid, "bcd-level", genel)
        assert deniz.patch(f"/api/bots/install/{cid}/bcd-level", json={"enabled": False}).status_code == 403

        off = ada.patch(f"/api/bots/install/{cid}/bcd-level", json={"enabled": False})
        assert off.status_code == 200 and off.json()["bot"]["enabled"] is False
        assert not bots.bot_runs_in(cid, "bcd-level", randevu)
        assert ada.patch(f"/api/bots/install/{cid}/bcd-level", json={"enabled": True}).status_code == 200

        with ada.websocket_connect("/ws/office") as ws:
            ws.send_json({"type": "hello", "name": "Ada"})
            ws.receive_json()
            ws.send_json({"type": "chat", "channel": genel, "text": "/seviye"})
            ws.send_json({"type": "chat", "channel": randevu, "text": "/seviye"})
            seen = []
            for _ in range(16):
                event = ws.receive_json()
                if event.get("type") == "chat":
                    seen.append(event)
                if any(row.get("name") == "BCD Seviye" and row.get("channel") == randevu for row in seen):
                    break
        assert any(row.get("channel") == genel and row.get("text") == "/seviye" for row in seen)
        assert not any(row.get("name") == "BCD Seviye" and row.get("channel") == genel for row in seen)
        assert any(row.get("name") == "BCD Seviye" and row.get("channel") == randevu for row in seen)
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_send_off_still_accepts_bot_commands(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    deniz = _person(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Komut Kanalı"}).json()
        cid = club["id"]
        genel = f"{cid}:genel"
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-barber"}).status_code == 200
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-level"}).status_code == 200
        code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
        assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
        saved = ada.patch("/api/channels/" + genel.replace(":", "%3A"), json={"overrides": {"@everyone": {"send": -1}}})
        assert saved.status_code == 200, saved.text
        assert bots.command_open_without_send(cid, genel, "/randevu")
        assert bots.command_open_without_send(cid, genel, "/seviye")
        assert not bots.command_open_without_send(cid, genel, "merhaba")
        assert not bots.command_open_without_send(cid, genel, "/yokboyle")

        with deniz.websocket_connect("/ws/office") as guest:
            guest.send_json({"type": "hello", "name": "Deniz"})
            guest.receive_json()
            guest.send_json({"type": "chat", "channel": genel, "text": "merhaba", "nonce": "plain"})
            blocked = _until(guest, "error")
            assert "mesaj" in blocked["detail"].casefold()
            assert blocked.get("nonce") == "plain"
            guest.send_json({"type": "chat", "channel": genel, "text": "/yokboyle", "nonce": "fake"})
            unknown = _until(guest, "error")
            assert unknown.get("nonce") == "fake"
            guest.send_json({"type": "chat", "channel": genel, "text": "/randevu", "nonce": "appt"})
            guest.send_json({"type": "chat", "channel": genel, "text": "/seviye", "nonce": "rank"})
            seen = []
            for _ in range(20):
                event = guest.receive_json()
                if event.get("type") == "chat":
                    seen.append(event)
                if any(row.get("name") == "BCD Seviye" for row in seen) and any(row.get("name") == "Berber Randevu" for row in seen):
                    break
        assert any(row.get("name") == "Berber Randevu" and row.get("nonce") == "appt" for row in seen)
        assert any(row.get("name") == "BCD Seviye" and row.get("channel") == genel for row in seen)
        assert not any(row.get("text") == "merhaba" for row in seen)
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)
