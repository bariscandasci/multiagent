"""Kullanıcı Ayarları: süsler, oda karakteri, referans, hesap güvenliği, gizlilik, bağlantılar."""

from fastapi.testclient import TestClient

from api.account import totp_now
from api.app import create_app
from api.connections import _save_oauth
from api.presence import reset_hub
from memory.session import Orchestrator
from tests.test_communities import _founder, _lock


def _link_github(username="ada", handle="ada-dev"):
    """Testlerde OAuth sonrası bağlantıyı doğrulanmış olarak yazar (elle PUT kapalı)."""
    return _save_oauth(
        {"username": username},
        "github",
        {
            "handle": handle,
            "display_name": handle,
            "avatar": "",
            "profile_url": f"https://github.com/{handle}",
        },
    )


def _register(app, username, ref=""):
    client = TestClient(app)
    client.__enter__()
    response = client.post("/api/auth/register", json={
        "invite_code": "BCD-2026", "name": username.title(), "title": "Ekip", "username": username,
        "password": "uzun-sifre-1", "ref": ref,
    })
    assert response.status_code == 200, response.text
    return client


def _login(app, username, password="uzun-sifre-1", otp=""):
    client = TestClient(app)
    client.__enter__()
    response = client.post("/api/auth/login", json={"username": username, "password": password, "otp": otp})
    return client, response


def _close(*clients):
    for client in clients:
        client.__exit__(None, None, None)


def test_referrals_unlock_cosmetics(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada = _register(app, "ada")
    deniz = _register(app, "deniz", ref="ada")
    ece = _register(app, "ece", ref="ada")
    try:
        view = ada.get("/api/account").json()
        assert view["referral"]["counts"] == {"pending": 2, "valid": 0, "rejected": 0}
        assert view["referral"]["tiers"][0] == {"goal": 1, "slot": "frame", "reward": "Elçi Çerçevesi", "progress": 0, "done": False}
        assert ada.patch("/api/account/cosmetics", json={"frame": "elci"}).status_code == 403
        assert ada.patch("/api/account/cosmetics", json={"frame": "kayip"}).status_code == 422
        equipped = ada.patch("/api/account/cosmetics", json={"frame": "sakura", "plate": "neon-altin", "effect": "gece-taci"})
        assert equipped.json()["equipped"] == {"frame": "sakura", "plate": "neon-altin", "effect": "gece-taci"}

        relog, response = _login(app, "deniz")
        assert response.status_code == 200
        founder = _founder(app)
        assert founder.post("/api/auth/users/ece/disable").status_code == 200
        view = ada.get("/api/account").json()
        assert view["referral"]["counts"] == {"pending": 0, "valid": 1, "rejected": 1}
        assert view["referral"]["tiers"][0]["done"] and not view["referral"]["tiers"][1]["done"]
        assert ada.patch("/api/account/cosmetics", json={"frame": "elci"}).status_code == 200
        assert ada.patch("/api/account/cosmetics", json={"plate": "elci"}).status_code == 403
        me = ada.get("/api/auth/me").json()
        assert me["cosmetics"]["frame"] == "elci"
        link = ada.get("/api/account/referral-link").json()["link"]
        assert "giris?ref=ada" in link and "davet=BCD-2026" in link
        _close(relog, founder)
    finally:
        _close(ada, deniz, ece)


def test_appearance_reaches_3d_peers_live(monkeypatch):
    _lock(monkeypatch)
    reset_hub()
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        assert ada.patch("/api/account/appearance", json={"top": "red"}).status_code == 422
        assert ada.patch("/api/account/appearance", json={"hat": "taç"}).status_code == 422
        with ada.websocket_connect("/ws/office") as mine, deniz.websocket_connect("/ws/office") as theirs:
            mine.send_json({"type": "hello", "name": "Ada", "title": "Ekip"})
            welcome = mine.receive_json()
            assert welcome["self"]["appearance"]["hat"] == "none"
            theirs.send_json({"type": "hello", "name": "Deniz", "title": "Ekip"})
            theirs.receive_json()
            saved = ada.patch("/api/account/appearance", json={"top": "#FF0000", "hat": "crown", "glasses": "shades"}).json()
            assert saved["appearance"]["top"] == "#ff0000"
            for _ in range(10):
                event = theirs.receive_json()
                if event.get("type") == "peer" and event["peer"]["appearance"].get("hat") == "crown":
                    break
            else:
                raise AssertionError("karakter güncellemesi diğer kişiye ulaşmadı")
            assert event["peer"]["appearance"]["glasses"] == "shades"
        assert ada.get("/api/auth/me").json()["appearance"]["top"] == "#ff0000"
        # Modern avatarın kıyafet tarzı ve kulaklığı da aynı kayıtla saklanır ve doğrulanır.
        assert ada.patch("/api/account/appearance", json={"outfit": "zırh"}).status_code == 422
        assert ada.patch("/api/account/appearance", json={"headphones": "belki"}).status_code == 422
        styled = ada.patch("/api/account/appearance", json={"outfit": "jacket", "headphones": "on"}).json()["appearance"]
        assert styled["outfit"] == "jacket" and styled["headphones"] == "on" and styled["hat"] == "crown"
        assert ada.get("/api/auth/me").json()["appearance"]["outfit"] == "jacket"
    finally:
        _close(ada, deniz)


def test_email_password_and_sessions(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    first = _register(app, "ada")
    second, response = _login(app, "ada")
    try:
        assert first.put("/api/account/email", json={"email": "yanlis"}).status_code == 422
        masked = first.put("/api/account/email", json={"email": "ada@ornek.com"}).json()
        assert masked == {"masked": "a••@o••••.com", "set": True, "verified": False}
        assert first.put("/api/account/email", json={"email": "yeni@ornek.com", "password": "hatali"}).status_code == 403
        assert first.get("/api/account/email").json()["email"] == "ada@ornek.com"

        sessions = first.get("/api/account").json()["security"]["sessions"]
        assert len(sessions) == 2 and sum(item["current"] for item in sessions) == 1
        assert first.post("/api/account/password", json={"current": "hatali", "new": "yeni-sifre-12"}).status_code == 403
        assert first.post("/api/account/password", json={"current": "uzun-sifre-1", "new": "kisa"}).status_code == 422
        assert first.post("/api/account/password", json={"current": "uzun-sifre-1", "new": "yeni-sifre-12"}).status_code == 200
        assert second.get("/api/account").status_code == 401, "diğer oturum parola değişince kapanır"
        assert first.get("/api/account").status_code == 200
        assert _login(app, "ada")[1].status_code == 401
        third, response = _login(app, "ada", "yeni-sifre-12")
        assert response.status_code == 200
        current = [item for item in third.get("/api/account").json()["security"]["sessions"] if item["current"]][0]
        other = [item for item in third.get("/api/account").json()["security"]["sessions"] if not item["current"]][0]
        assert third.delete(f"/api/account/sessions/{other['id']}").status_code == 200
        assert first.get("/api/account").status_code == 401
        assert third.post("/api/auth/logout").status_code == 200
        assert all(item["id"] != current["id"] for item in _login(app, "ada", "yeni-sifre-12")[0].get("/api/account").json()["security"]["sessions"])
        _close(third)
    finally:
        _close(first, second)


def test_two_factor_login(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada = _register(app, "ada")
    try:
        assert ada.post("/api/account/2fa/enable", json={"code": "123456"}).status_code == 409
        secret = ada.post("/api/account/2fa/setup").json()["secret"]
        assert ada.post("/api/account/2fa/enable", json={"code": "000000"}).status_code == 422
        assert ada.post("/api/account/2fa/enable", json={"code": totp_now(secret)}).status_code == 200
        assert ada.get("/api/account").json()["security"]["totp_enabled"] is True

        _, response = _login(app, "ada")
        assert response.status_code == 428
        _, response = _login(app, "ada", otp="111111")
        assert response.status_code == 401
        client, response = _login(app, "ada", otp=totp_now(secret))
        assert response.status_code == 200
        basic = TestClient(app).get("/api/account", auth=("ada", "uzun-sifre-1"))
        assert basic.status_code == 401, "Basic Auth 2FA'yı atlatamaz"

        assert ada.post("/api/account/2fa/disable", json={"code": totp_now(secret)}).status_code == 200
        assert _login(app, "ada")[1].status_code == 200
        _close(client)
    finally:
        _close(ada)


def test_username_change_cascades(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Tasarım Kulübü"}).json()
        code = ada.get(f"/api/communities/{club['id']}").json()["invite_code"]
        assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
        assert deniz.post("/api/social/requests", json={"username": "ada"}).status_code == 200
        assert ada.post("/api/social/requests/deniz/accept").status_code == 200
        assert deniz.post("/api/social/dm/ada", json={"text": "selam"}).status_code == 200

        assert ada.post("/api/account/username", json={"username": "deniz", "password": "uzun-sifre-1"}).status_code == 409
        assert ada.post("/api/account/username", json={"username": "ada.yeni", "password": "hatali"}).status_code == 403
        renamed = ada.post("/api/account/username", json={"username": "ada.yeni", "password": "uzun-sifre-1"})
        assert renamed.status_code == 200
        assert ada.get("/api/auth/me").json()["username"] == "ada.yeni"
        assert ada.get(f"/api/communities/{club['id']}").json()["role"]["id"] == "owner"
        assert [item["username"] for item in deniz.get("/api/social").json()["friends"]] == ["ada.yeni"]
        assert deniz.get("/api/social/dm/ada.yeni").json()["messages"][0]["text"] == "selam"
        assert ada.post("/api/account/username", json={"username": "ada.uc", "password": "uzun-sifre-1"}).status_code == 429
        assert _login(app, "ada")[1].status_code == 401
        assert _login(app, "ada.yeni")[1].status_code == 200
    finally:
        _close(ada, deniz)


def test_privacy_connections_export_and_danger_zone(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        assert ada.patch("/api/account/privacy", json={"visibility": "herkes"}).status_code == 422
        saved = ada.patch("/api/account/privacy", json={"visibility": "friends", "friend_requests": False, "calls": "nobody"}).json()
        assert saved["privacy"] == {
            "visibility": "friends", "friend_requests": False, "direct_messages": True,
            "calls": "nobody", "show_activity": True,
        }
        assert deniz.post("/api/social/requests", json={"username": "ada"}).status_code == 403
        ada.patch("/api/account/privacy", json={"friend_requests": True, "direct_messages": False})
        assert deniz.post("/api/social/requests", json={"username": "ada"}).status_code == 200
        assert ada.post("/api/social/requests/deniz/accept").status_code == 200
        assert deniz.post("/api/social/dm/ada", json={"text": "selam"}).status_code == 403

        assert ada.put("/api/account/connections/myspace", json={"handle": "ada"}).status_code == 404
        # Elle kullanıcı adı ile bağlama kapalı — resmi OAuth zorunlu
        assert ada.put("/api/account/connections/github", json={"handle": "a b"}).status_code == 403
        assert ada.put("/api/account/connections/github", json={"handle": "@ada-dev"}).status_code == 403
        rows = _link_github("ada", "ada-dev")
        assert any(r["provider"] == "github" and r["handle"] == "ada-dev" and r["verified"] for r in rows)
        assert ada.get("/api/auth/me").json()["connections"][0]["handle"] == "ada-dev"
        ada.patch("/api/account/connections", json={"show": False})
        assert ada.get("/api/auth/me").json()["connections"] == []
        assert ada.delete("/api/account/connections/github").json()["connections"] == []

        exported = ada.get("/api/account/export")
        assert exported.status_code == 200 and "attachment" in exported.headers["content-disposition"]
        data = exported.json()
        assert data["username"] == "ada" and "password_hash" not in data["account"] and "sessions" not in data["account"]

        assert ada.post("/api/account/delete", json={"password": "uzun-sifre-1", "confirm": "yanlis"}).status_code == 422
        assert deniz.post("/api/account/disable", json={"password": "hatali"}).status_code == 403
        assert deniz.post("/api/account/disable", json={"password": "uzun-sifre-1"}).status_code == 200
        assert _login(app, "deniz")[1].status_code == 403
        assert ada.post("/api/account/delete", json={"password": "uzun-sifre-1", "confirm": "ada"}).status_code == 200
        assert _login(app, "ada")[1].status_code == 401
    finally:
        _close(ada, deniz)


def test_founder_credentials_stay_env_managed(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder = _founder(app)
    try:
        view = founder.get("/api/account").json()
        assert view["managed_by_env"] is True
        assert founder.post("/api/account/password", json={"current": "gizli-sifre", "new": "yeni-sifre-12"}).status_code == 403
        assert founder.post("/api/account/username", json={"username": "baska", "password": "gizli-sifre"}).status_code == 403
        assert founder.post("/api/account/delete", json={"password": "gizli-sifre", "confirm": "kurucu"}).status_code == 403
        assert founder.patch("/api/account/cosmetics", json={"frame": "neon-altin"}).status_code == 200
    finally:
        _close(founder)


def test_profile_card_shows_customizations_and_respects_privacy(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _register(app, "ada"), _register(app, "deniz"), _register(app, "ece")
    try:
        ada.patch("/api/auth/me", json={"name": "Ada", "title": "Tasarım", "style": {"font": "retro", "nameColor": "#FF00AA", "bannerColor": "#eb459e", "bio": "Piksel sever"}})
        ada.patch("/api/account/cosmetics", json={"frame": "sakura", "plate": "neon-altin", "effect": "gece-taci"})
        _link_github("ada", "ada-dev")
        card = deniz.get("/api/account/card/ada").json()
        assert card["limited"] is False and card["relation"] == "none"
        assert card["style"]["font"] == "retro" and card["style"]["bio"] == "Piksel sever"
        assert card["cosmetics"] == {"frame": "sakura", "plate": "neon-altin", "effect": "gece-taci"}
        assert card["connections"][0]["handle"] == "ada-dev"
        assert [item["id"] for item in card["mutual_communities"]] == ["bcd"]
        assert ada.get("/api/account/card/ada").json()["relation"] == "self"
        assert deniz.get("/api/account/card/yok").status_code == 404

        ada.patch("/api/account/privacy", json={"visibility": "friends"})
        hidden = deniz.get("/api/account/card/ada").json()
        assert hidden["limited"] is True and "style" not in hidden and "connections" not in hidden
        deniz.post("/api/social/requests", json={"username": "ada"})
        assert ada.get("/api/account/card/deniz").json()["relation"] == "incoming"
        ada.post("/api/social/requests/deniz/accept")
        assert deniz.get("/api/account/card/ada").json()["limited"] is False
        ada.patch("/api/account/privacy", json={"visibility": "private"})
        assert deniz.get("/api/account/card/ada").json()["limited"] is True
        assert ece.get("/api/account/card/ada").json()["relation"] == "none"
    finally:
        _close(ada, deniz, ece)


def test_block_cuts_friendship_requests_and_dms(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        deniz.post("/api/social/requests", json={"username": "ada"})
        ada.post("/api/social/requests/deniz/accept")
        assert ada.post("/api/social/blocks", json={"username": "ada"}).status_code == 422
        assert ada.post("/api/social/blocks", json={"username": "deniz"}).status_code == 200
        assert ada.get("/api/social").json()["friends"] == []
        assert [row["username"] for row in ada.get("/api/social").json()["blocked"]] == ["deniz"]
        assert ada.get("/api/account/card/deniz").json()["relation"] == "blocked"
        assert deniz.get("/api/account/card/ada").json()["relation"] == "blocked_by"
        assert deniz.post("/api/social/requests", json={"username": "ada"}).status_code == 403
        assert ada.post("/api/social/requests", json={"username": "deniz"}).status_code == 403
        assert deniz.post("/api/social/dm/ada", json={"text": "selam"}).status_code == 403
        assert deniz.delete("/api/social/blocks/ada").status_code == 404
        assert ada.delete("/api/social/blocks/deniz").status_code == 200
        assert deniz.post("/api/social/requests", json={"username": "ada"}).status_code == 200
    finally:
        _close(ada, deniz)


def test_app_prefs_and_profile_update_broadcast(monkeypatch):
    _lock(monkeypatch)
    reset_hub()
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        assert ada.get("/api/account/prefs").json() == {"theme": "koyu-gece", "custom_css": "", "app": {}}
        assert ada.put("/api/account/prefs", json={"theme": "pembe"}).status_code == 422
        assert ada.put("/api/account/prefs", json={"custom_css": "x" * 20001}).status_code == 422
        saved = ada.put("/api/account/prefs", json={"theme": "mor-lounge", "custom_css": ".msg { color: red; }"}).json()
        assert saved == {"theme": "mor-lounge", "custom_css": ".msg { color: red; }", "app": {}}
        # Görünüm tercihleri hesapta saklanır; bilinmeyen alanlar ve sınır dışı değerler süzülür.
        app = ada.put("/api/account/prefs", json={"app": {"zoom": 500, "chatFont": 16, "wallpaper": True, "spoilers": "x", "evil": 1}}).json()["app"]
        assert app == {"zoom": 200, "chatFont": 16, "wallpaper": True}
        assert ada.get("/api/account/prefs").json()["app"]["chatFont"] == 16
        assert deniz.get("/api/account/prefs").json()["theme"] == "koyu-gece"
        with deniz.websocket_connect("/ws/office") as theirs:
            theirs.send_json({"type": "hello", "name": "Deniz", "title": "Ekip"})
            theirs.receive_json()
            ada.patch("/api/account/cosmetics", json={"frame": "neon-altin"})
            for _ in range(10):
                event = theirs.receive_json()
                if event.get("type") == "profile_update":
                    break
            else:
                raise AssertionError("profile_update yayını gelmedi")
            assert event["username"] == "ada"
    finally:
        _close(ada, deniz)


def _until(ws, kind):
    for _ in range(12):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_channel_reply_edit_and_reactions(monkeypatch):
    _lock(monkeypatch)
    reset_hub()
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"}); d.receive_json()
            a.send_json({"type": "chat", "channel": "genel", "text": "toplantı saat kaçta?"})
            first = _until(a, "chat"); _until(d, "chat")
            d.send_json({"type": "chat", "channel": "genel", "text": "15:00", "reply_to": first["mid"]})
            reply = _until(d, "chat"); _until(a, "chat")
            assert reply["reply_to"] == {"mid": first["mid"], "name": "Ada", "user": "ada", "text": "toplantı saat kaçta?"}
            # Düzenleme: yalnız sahibi
            d.send_json({"type": "edit_message", "channel": "genel", "mid": first["mid"], "text": "hack"})
            assert _until(d, "error")["detail"] == "Yalnız kendi mesajını düzenleyebilirsin."
            a.send_json({"type": "edit_message", "channel": "genel", "mid": first["mid"], "text": "toplantı kaçta @deniz?"})
            edited = _until(d, "message_updated"); _until(a, "message_updated")
            assert edited["text"] == "toplantı kaçta @deniz?" and edited["edited_at"] and edited["user_mentions"]["users"] == ["deniz"]
            # Tepki aç / kapa
            d.send_json({"type": "react", "channel": "genel", "mid": first["mid"], "emoji": "abc"})
            a.send_json({"type": "react", "channel": "genel", "mid": first["mid"], "emoji": "👍"})
            assert _until(d, "message_updated")["reactions"] == {"👍": ["ada"]}
            _until(a, "message_updated")
            d.send_json({"type": "react", "channel": "genel", "mid": first["mid"], "emoji": "👍"})
            assert _until(a, "message_updated")["reactions"] == {"👍": ["ada", "deniz"]}
            _until(d, "message_updated")
            a.send_json({"type": "react", "channel": "genel", "mid": first["mid"], "emoji": "👍"})
            assert _until(a, "message_updated")["reactions"] == {"👍": ["deniz"]}
        rows = ada.get("/api/channels").json()["channels"]["genel"]
        saved = next(row for row in rows if row.get("mid") == first["mid"])
        assert saved["text"] == "toplantı kaçta @deniz?" and saved["reactions"] == {"👍": ["deniz"]} and saved["edited_at"]
    finally:
        _close(ada, deniz)


def test_db_keeps_reactions_reply_and_edit():
    from api.db import load_messages, save_message, update_message

    save_message({"channel": "genel", "id": "p1", "name": "Ada", "text": "selam", "mid": "m1", "user": "ada", "at": "t"})
    save_message({"channel": "genel", "id": "p2", "name": "Deniz", "text": "merhaba", "mid": "m2", "user": "deniz", "at": "t",
                  "reply_to": {"mid": "m1", "name": "Ada", "user": "ada", "text": "selam"}})
    update_message("genel", "m1", {"text": "selam!", "edited_at": "2026-11-28T10:00:00+00:00", "reactions": {"🔥": ["deniz"]}})
    rows = {row["mid"]: row for row in load_messages()["genel"] if row.get("mid")}
    assert rows["m1"]["text"] == "selam!" and rows["m1"]["reactions"] == {"🔥": ["deniz"]} and rows["m1"]["edited_at"]
    assert rows["m2"]["reply_to"]["mid"] == "m1" and "reactions" not in rows["m2"]


def test_dm_edit_and_reactions(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        deniz.post("/api/social/requests", json={"username": "ada"})
        ada.post("/api/social/requests/deniz/accept")
        sent = deniz.post("/api/social/dm/ada", json={"text": "selam"}).json()
        assert ada.patch(f"/api/social/dm/deniz/{sent['mid']}", json={"text": "değiştir"}).status_code == 403
        edited = deniz.patch(f"/api/social/dm/ada/{sent['mid']}", json={"text": "selam, naber?"}).json()
        assert edited["text"] == "selam, naber?" and edited["edited_at"]
        assert ada.post(f"/api/social/dm/deniz/{sent['mid']}/reactions", json={"emoji": "x"}).status_code == 422
        assert ada.post(f"/api/social/dm/deniz/{sent['mid']}/reactions", json={"emoji": "❤️"}).json()["reactions"] == {"❤️": ["ada"]}
        assert ada.post(f"/api/social/dm/deniz/{sent['mid']}/reactions", json={"emoji": "❤️"}).json().get("reactions", {}) == {}
        deniz.post(f"/api/social/dm/ada/{sent['mid']}/reactions", json={"emoji": "😂"})
        row = ada.get("/api/social/dm/deniz").json()["messages"][0]
        assert row["text"] == "selam, naber?" and row["reactions"] == {"😂": ["deniz"]} and row["edited_at"]
        assert deniz.patch("/api/social/dm/ada/yok", json={"text": "x"}).status_code == 404
    finally:
        _close(ada, deniz)


def test_profile_card_shows_in_app_game_activity(monkeypatch):
    _lock(monkeypatch)
    reset_hub()
    from api import table_games

    monkeypatch.setattr(table_games, "_games", None)
    app = create_app(Orchestrator())
    ada, deniz = _register(app, "ada"), _register(app, "deniz")
    try:
        with ada.websocket_connect("/ws/office") as a:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            assert deniz.get("/api/account/card/ada").json()["activity"] is None
            a.send_json({"type": "game", "action": "join", "table_id": "okey101", "seat": 0})
            a.receive_json()
            activity = deniz.get("/api/account/card/ada").json()["activity"]
            assert activity == {"source": "table", "game_name": "Okey 101", "game": "okey101", "state": "Masada bekliyor", "players": 1, "seats": 4}
    finally:
        _close(ada, deniz)


def test_extended_appearance_options_and_optional_colors():
    from api.account import clean_appearance, APPEARANCE_MODELS

    for key, value in (("hat", "wizard"), ("glasses", "aviator"), ("outfit", "bomber"), ("hair_style", "mohawk"), ("beard", "full"), ("headphones", "cat")):
        assert value in APPEARANCE_MODELS[key]
    clean = clean_appearance({"hat": "wizard", "beard": "full", "accent": "#ABCDEF", "trim": "nope", "eyes": "#112233", "outfit": "x"})
    assert clean["hat"] == "wizard" and clean["beard"] == "full"
    assert clean["accent"] == "#abcdef" and clean["trim"] == "" and clean["eyes"] == "#112233"
    assert clean["outfit"] == "hoodie"
    # Eski kayıtlar yeni alanlar olmadan da geçerli kalır.
    assert clean_appearance({"hat": "cap"})["beard"] == "none"
