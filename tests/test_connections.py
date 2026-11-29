"""Oyun algılama (activity) ve platform bağlantıları API testleri."""

import urllib.parse

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tools import game_activity


def _lock(monkeypatch, tmp_path):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")
    monkeypatch.delenv("STEAM_API_KEY", raising=False)
    monkeypatch.delenv("SPOTIFY_CLIENT_ID", raising=False)
    monkeypatch.delenv("EPIC_CLIENT_ID", raising=False)


def _person(app, username):
    client = TestClient(app)
    client.__enter__()
    assert client.post("/api/auth/register", json={
        "invite_code": "BCD-2026", "name": username.title(), "title": "Ekip",
        "username": username, "password": "uzun-sifre-1",
    }).status_code == 200
    return client


def _until(ws, kind, tries=30):
    for _ in range(tries):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_game_catalog_match_and_clean():
    hit = game_activity.match_processes(["chrome.exe", "cs2.exe", "explorer.exe"])
    assert hit and hit["name"] == "Counter-Strike 2"
    # Esnek eşleşme: stem / alias / büyük-küçük harf
    assert game_activity.match_processes(["CS2"])["name"] == "Counter-Strike 2"
    assert game_activity.match_processes(["VALORANT-Win64-Shipping.EXE"])["name"] == "VALORANT"
    assert game_activity.match_processes(["javaw.exe"])["name"] == "Minecraft"
    activity = game_activity.clean_activity({"game_name": "VALORANT", "game_icon": "🎯", "started_at": 1_700_000_000})
    assert activity["game_name"] == "VALORANT"
    assert activity["started_at"] >= 1_700_000_000_000
    assert game_activity.clean_activity({"clear": True}) is None


def test_activity_update_broadcast(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    deniz = _person(app, "deniz")
    try:
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d:
            a.send_json({"type": "hello", "name": "Ada"})
            a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"})
            d.receive_json()
            # Ada, Deniz katılımını alır
            _until(a, "peer")
            a.send_json({
                "type": "activity_update",
                "game_name": "Counter-Strike 2",
                "game_icon": "🔫",
                "started_at": 1_700_000_000_000,
            })
            # Deniz activity peer olayını alır (Ada da kendi yayınını alır)
            peer = None
            for _ in range(20):
                event = d.receive_json()
                if event.get("type") == "peer" and (event.get("peer") or {}).get("activity"):
                    peer = event["peer"]
                    break
            assert peer is not None
            assert peer["activity"]["game_name"] == "Counter-Strike 2"
            a.send_json({"type": "activity_update", "clear": True})
            cleared = None
            for _ in range(20):
                event = d.receive_json()
                if event.get("type") == "peer" and str((event.get("peer") or {}).get("userId") or "").casefold() == "ada":
                    cleared = event["peer"]
                    if cleared.get("activity") in (None, {}):
                        break
            assert cleared is not None
            assert cleared.get("activity") in (None, {})
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_activity_privacy_hides_game(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    deniz = _person(app, "deniz")
    try:
        assert ada.patch("/api/connections/activity", json={"show_activity": False}).status_code == 200
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d:
            a.send_json({"type": "hello", "name": "Ada"})
            a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"})
            d.receive_json()
            _until(a, "peer")
            a.send_json({"type": "activity_update", "game_name": "Minecraft", "started_at": 1_700_000_000_000})
            peer = None
            for _ in range(20):
                event = d.receive_json()
                if event.get("type") == "peer" and str((event.get("peer") or {}).get("userId") or "").casefold() == "ada":
                    peer = event["peer"]
                    break
            assert peer is not None
            assert peer.get("activity") in (None, {})
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_steam_openid_and_custom_games(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    monkeypatch.setenv("PUBLIC_SERVER_URL", "https://web-production-a8fb4588.up.railway.app")
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        status = ada.get("/api/connections/status").json()
        assert status["steam_api"] is False
        assert status["connectable"]["steam"] is True
        assert status["connectable"]["github"] is True
        assert "güvenle" in status["guide"]["security"].casefold() or "resmi" in status["guide"]["security"].casefold()
        assert "setup" not in status or not status.get("setup")

        login = ada.get("/auth/steam/login?format=json&popup=1&user_id=ada")
        assert login.status_code == 200, login.text
        body = login.json()
        assert "steamcommunity.com/openid" in body["url"]
        assert body["popup"] is True
        assert "openid.return_to=" in body["url"]
        assert "auth%2Fsteam%2Fcallback" in body["url"] or "/auth/steam/callback" in urllib.parse.unquote(body["url"])
        assert "user_id=ada" in urllib.parse.unquote(body["url"])
        assert "web-production-a8fb4588.up.railway.app" in urllib.parse.unquote(body["url"])

        # Steam OpenID callback → doğrulanmış kayıt + başarı sayfası
        import api.connections as connections_mod
        monkeypatch.setattr(connections_mod, "_verify_steam_openid", lambda params: True)
        monkeypatch.setattr(connections_mod, "steam_summaries", lambda steam_id: {
            "steam_id": steam_id,
            "handle": "AdaSteam",
            "display_name": "AdaSteam",
            "avatar": "https://example.com/a.jpg",
            "profile_url": f"https://steamcommunity.com/profiles/{steam_id}",
            "recent_games": [],
            "verified": True,
            "api": False,
        })
        cb = ada.get(
            "/auth/steam/callback"
            "?user_id=ada&state=test"
            "&openid.claimed_id=https://steamcommunity.com/openid/id/76561198000000000"
            "&openid.identity=https://steamcommunity.com/openid/id/76561198000000000"
            "&openid.mode=id_res"
        )
        assert cb.status_code == 200, cb.text
        assert "Steam hesabınız bağlandı" in cb.text
        mine = ada.get("/api/user/connections").json()
        assert any(r["provider"] == "steam" and r["handle"] == "AdaSteam" and r["verified"] for r in mine["connections"])

        # Elle kullanıcı adı / Steam ID ile bağlama kapalı
        assert ada.post("/api/connections/steam/manual", json={"profile": "https://steamcommunity.com/id/gaben"}).status_code == 403
        assert ada.put("/api/connections/epic/manual", json={"handle": "ada-epic"}).status_code == 403

        # OAuth yokken giriş sonrası onay ile eşitleme
        synced = ada.post("/api/connections/twitch/confirm", json={"handle": "@ada_twitch"})
        assert synced.status_code == 200, synced.text
        rows = synced.json()["connections"]
        assert any(r["provider"] == "twitch" and r["handle"] == "ada_twitch" and not r["verified"] for r in rows)

        games = ada.patch("/api/connections/activity", json={
            "show_activity": True,
            "custom_games": [{"exe": "MyIndie.exe", "name": "My Indie Game"}],
        }).json()["activity"]
        assert games["custom_games"][0]["exe"] == "MyIndie.exe"
        catalog = ada.get("/api/connections/games").json()
        assert any(g["exe"].lower() == "cs2.exe" for g in catalog["games"])
        assert catalog["custom_games"][0]["name"] == "My Indie Game"
    finally:
        ada.__exit__(None, None, None)


def test_oauth_falls_back_to_public_login_without_keys(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        # Anahtar yoksa teknik 503 / modal yok — resmi giriş sayfası
        res = ada.get("/api/connections/spotify/login", follow_redirects=False)
        assert res.status_code in {200, 307, 302}
        auth = ada.get("/auth/connect/spotify?format=json&popup=1")
        assert auth.status_code == 200, auth.text
        body = auth.json()
        assert "accounts.spotify.com/tr/login" in body["url"]
        assert body.get("oauth") is False
        assert "setup" not in body
        assert "CLIENT_ID" not in str(body)

        github = ada.get("/auth/connect/github?format=json&popup=1").json()
        assert github["url"].startswith("https://github.com/login")
        assert "oauth/authorize" not in github["url"]
        assert github.get("oauth") is False

        twitch = ada.get("/auth/connect/twitch?format=json&popup=1").json()
        assert "twitch.tv/login" in twitch["url"]
        kick = ada.get("/auth/connect/kick?format=json&popup=1").json()
        assert "kick.com/login" in kick["url"]
        riot = ada.get("/auth/connect/riot?format=json&popup=1").json()
        assert riot["url"].rstrip("/").endswith("auth.riotgames.com") or "auth.riotgames.com" in riot["url"]
    finally:
        ada.__exit__(None, None, None)


def test_oauth_login_redirects_when_configured(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    monkeypatch.setenv("PUBLIC_SERVER_URL", "https://web-production-a8fb4588.up.railway.app")
    monkeypatch.setenv("GITHUB_CLIENT_ID", "gh-client")
    monkeypatch.setenv("GITHUB_CLIENT_SECRET", "gh-secret")
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        res = ada.get("/auth/oauth/github/login?format=json&popup=1&user_id=ada")
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["oauth"] is True
        assert "github.com/login/oauth/authorize" in body["url"]
        assert "client_id=gh-client" in body["url"]
        decoded = urllib.parse.unquote(body["url"])
        assert "/auth/oauth/github/callback" in decoded
        assert "web-production-a8fb4588.up.railway.app" in decoded
    finally:
        ada.__exit__(None, None, None)


def test_detected_game_from_local_processes(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    monkeypatch.setattr(game_activity, "list_processes", lambda: ["explorer.exe", "cs2.exe", "chrome.exe"])
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        res = ada.get("/api/connections/detected-game")
        assert res.status_code == 200
        body = res.json()
        assert body["activity"]["game_name"] == "Counter-Strike 2"
        assert body["activity"]["exe"].lower() == "cs2.exe"
        assert body["matched_exe"].lower() == "cs2.exe"
        assert body["process_count"] == 3
        assert body["source"] == "local_process"
        assert ada.patch("/api/connections/activity", json={"show_activity": False}).status_code == 200
        hidden = ada.get("/api/connections/detected-game").json()
        assert hidden["activity"] is None
        assert hidden["source"] == "privacy"
    finally:
        ada.__exit__(None, None, None)
