"""Oyun algılama (activity) ve platform bağlantıları API testleri."""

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


def test_steam_manual_and_custom_games(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        status = ada.get("/api/connections/status").json()
        assert status["steam_api"] is False
        assert "steam" in status["guide"]["steam"].casefold() or "STEAM" in status["guide"]["steam"]

        login = ada.get("/api/connections/steam/login?format=json&popup=1")
        assert login.status_code == 200, login.text
        body = login.json()
        assert "steamcommunity.com/openid" in body["url"]
        assert body["popup"] is True
        assert "state=" in body["url"] or "openid.return_to=" in body["url"]

        linked = ada.post("/api/connections/steam/manual", json={"profile": "https://steamcommunity.com/id/gaben"})
        assert linked.status_code == 200, linked.text
        rows = linked.json()["connections"]
        assert any(r["provider"] == "steam" and r["handle"] == "gaben" for r in rows)

        games = ada.patch("/api/connections/activity", json={
            "show_activity": True,
            "custom_games": [{"exe": "MyIndie.exe", "name": "My Indie Game"}],
        }).json()["activity"]
        assert games["custom_games"][0]["exe"] == "MyIndie.exe"
        catalog = ada.get("/api/connections/games").json()
        assert any(g["exe"].lower() == "cs2.exe" for g in catalog["games"])
        assert catalog["custom_games"][0]["name"] == "My Indie Game"

        epic = ada.put("/api/connections/epic/manual", json={"handle": "ada-epic"})
        assert epic.status_code == 200
        assert any(r["provider"] == "epic" for r in epic.json()["connections"])
    finally:
        ada.__exit__(None, None, None)


def test_oauth_login_requires_client_id(monkeypatch, tmp_path):
    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        res = ada.get("/api/connections/spotify/login", follow_redirects=False)
        assert res.status_code == 503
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
