"""Etkinlik Botu: bot ekleme, etkinlik CRUD (en çok 10), kadro mantığı, zamanlama ve gerçek WebSocket akışı."""

from datetime import datetime

import pytest

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _lock, _person
from tools import events_bot as eb


def _club(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    cid = ada.post("/api/communities", json={"name": "Etkinlik Kulübü"}).json()["id"]
    code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
    for who in (deniz, ece):
        assert who.post("/api/communities/join", json={"invite_code": code}).status_code == 200
    assert ada.post(f"/api/communities/{cid}/channels", json={"name": "lobi", "kind": "voice"}).status_code == 200, "lobi kanalı"
    return ada, deniz, ece, cid


def _body(cid, **extra):
    return {"name": "Okey Gecesi", "description": "Akşam turnuvası", "announce_channel": f"{cid}:genel", "voice_channel": f"{cid}:sohbet", "main_cap": 2, "reserve_cap": 1, **extra}


def test_join_leave_promotion_and_cap_logic():
    event = {"main_cap": 2, "reserve_cap": 1, "roster": {"main": [], "reserve": []}}
    assert eb.join({}, event, "ada", "main")[0] == "main"
    assert eb.join({}, event, "deniz", "main")[0] == "main"
    assert eb.join({}, event, "ece", "main")[0] == "reserve"  # ana kadro dolu: yedek sıraya
    assert eb.join({}, event, "can", "reserve")[0] == "full"  # yedek de dolu
    assert event["roster"] == {"main": ["ada", "deniz"], "reserve": ["ece"]}
    eb.join({}, event, "ada", "leave")  # ana kadrodan çıkan: ilk yedek yükselir
    assert event["roster"] == {"main": ["deniz", "ece"], "reserve": []}
    eb.join({}, event, "deniz", "reserve")  # yedeğe geçmek isteyen: ana kadroda boş yer varsa yedek hemen yükselir
    assert event["roster"] == {"main": ["ece", "deniz"], "reserve": []}


def test_plan_pull_drops_absent_and_promotes_present_reserves():
    event = {"main_cap": 3, "roster": {"main": ["ada", "deniz", "ece"], "reserve": ["can", "eda", "ful"]}}
    plan = eb.plan_pull(event, {"ada", "can", "ful"})  # deniz ve ece seste değil
    assert plan["dropped"] == ["deniz", "ece"]
    assert plan["main"] == ["ada", "can", "ful"] and plan["promoted"] == ["can", "ful"]
    assert plan["reserve"] == ["eda"]  # seste olmayan yedek kalır


def test_due_schedule_hourly_once_and_no_repeat():
    event = {"id": "e1", "enabled": True, "mode": "hourly", "announce_min": 25, "pull_min": 35, "date": "", "hour": 20, "marks": {}}
    doc = {"events": [event]}
    assert [a for _, a in eb.due(doc, datetime(2026, 12, 11, 9, 25))] == ["announce"]
    assert [a for _, a in eb.due(doc, datetime(2026, 12, 11, 9, 35))] == ["pull"]
    assert eb.due(doc, datetime(2026, 12, 11, 9, 30)) == []
    event["marks"] = {"announce": "2026-12-11 09"}
    assert eb.due(doc, datetime(2026, 12, 11, 9, 25)) == []  # aynı saatte tekrar etmez
    assert eb.due(doc, datetime(2026, 12, 11, 10, 25))  # sonraki saat yeniden
    once = {**event, "mode": "once", "date": "2026-12-12", "hour": 21, "marks": {}}
    assert eb.due({"events": [once]}, datetime(2026, 12, 11, 21, 25)) == []  # yanlış gün
    assert eb.due({"events": [once]}, datetime(2026, 12, 12, 21, 25))
    assert eb.due({"events": [{**event, "enabled": False}]}, datetime(2026, 12, 11, 9, 25)) == []


def test_bot_add_remove_event_crud_limit_and_audit(monkeypatch):
    ada, deniz, ece, cid = _club(monkeypatch)
    try:
        assert deniz.put(f"/api/communities/{cid}/events-bot", json={"active": True}).status_code == 403
        status = ada.put(f"/api/communities/{cid}/events-bot", json={"active": True}).json()
        assert status["active"] and status["installed"] and status["bot_rank"] >= 11
        detail = ada.get(f"/api/communities/{cid}").json()
        assert any(r["name"] == "Etkinlik Botu" for r in detail["roles"])
        assert any(b["id"] == "bcd-events" for b in detail["installed_bots"])
        # bot rolü (99) üyelerin üstünde: uyarı yok
        assert detail["events_bot"]["rank_ok"] is True
        assert ada.post(f"/api/communities/{cid}/events", json={**_body(cid), "voice_channel": f"{cid}:genel"}).status_code == 422  # metin kanalı oda olamaz
        assert ada.post(f"/api/communities/{cid}/events", json={**_body(cid), "name": "x"}).status_code == 422
        made = ada.post(f"/api/communities/{cid}/events", json=_body(cid))
        assert made.status_code == 200 and made.json()["schedule"].startswith("Her saat :25")
        eid = made.json()["id"]
        patched = ada.patch(f"/api/communities/{cid}/events/{eid}", json={"main_cap": 4, "announce_min": 10, "pull_min": 20, "enabled": False})
        assert patched.json()["main_cap"] == 4 and patched.json()["enabled"] is False
        assert ada.patch(f"/api/communities/{cid}/events/{eid}", json={"announce_min": 20}).status_code == 422  # aynı dakika
        for i in range(9):
            assert ada.post(f"/api/communities/{cid}/events", json=_body(cid, name=f"Etkinlik {i}")).status_code == 200
        assert ada.post(f"/api/communities/{cid}/events", json=_body(cid, name="Fazla")).status_code == 403  # en çok 10
        assert len(ada.get(f"/api/communities/{cid}").json()["events"]) == 10
        assert ada.delete(f"/api/communities/{cid}/events/{eid}").status_code == 200
        assert len(ada.get(f"/api/communities/{cid}").json()["events"]) == 9
        actions = {e["action"] for e in ada.get(f"/api/communities/{cid}/audit").json()["events"]}
        assert {"events_bot_add", "event_create", "event_update", "event_delete"} <= actions
        off = ada.put(f"/api/communities/{cid}/events-bot", json={"active": False}).json()
        assert off["active"] is False
        assert not any(r["name"] == "Etkinlik Botu" for r in ada.get(f"/api/communities/{cid}").json()["roles"])
        assert ada.post(f"/api/communities/{cid}/events/none/announce").status_code in (404, 409)
    finally:
        for who in (ada, deniz, ece):
            who.__exit__(None, None, None)


def _ws(client, name):
    ws = client.websocket_connect("/ws/office")
    conn = ws.__enter__()
    conn.send_json({"type": "hello", "name": name})
    conn.receive_json()
    return ws, conn


def _until(conn, kind, limit=60, **match):
    for _ in range(limit):
        event = conn.receive_json()
        if event.get("type") == kind and all(event.get(k) == v for k, v in match.items()):
            return event
    raise AssertionError(kind + " gelmedi")


def test_end_to_end_card_join_and_voice_pull(monkeypatch):
    ada, deniz, ece, cid = _club(monkeypatch)
    channel, lobby, room = f"{cid}:genel", f"{cid}:lobi", f"{cid}:sohbet"
    wa = wd = we = None
    try:
        ada.put(f"/api/communities/{cid}/events-bot", json={"active": True})
        eid = ada.post(f"/api/communities/{cid}/events", json=_body(cid, main_cap=2, reserve_cap=2)).json()["id"]
        wa, a = _ws(ada, "Ada")
        wd, d = _ws(deniz, "Deniz")
        we, e = _ws(ece, "Ece")
        from api.presence import get_hub

        hub = get_hub()
        d.send_json({"type": "voice", "voice": True, "channel": lobby})
        _until(d, "peer")
        # duyuru: kart kanala düşer
        assert ada.post(f"/api/communities/{cid}/events/{eid}/announce").status_code == 200
        card = _until(d, "chat", channel=channel, name="Etkinlik Botu")
        assert card["embed"]["kind"] == "event_roster" and [x["id"] for x in card["embed"]["actions"]][0] == "event_main:" + eid
        mid = card["mid"]
        # deniz ve ece ana kadroya katılır; ana kadro (2) dolunca ada otomatik yedek sıraya alınır
        for conn in (d, e, a):
            conn.send_json({"type": "bot_action", "action": "event_main:" + eid, "mid": mid, "channel": channel})
            _until(conn, "bot_notice")
        live = _until(d, "message_updated", mid=mid)  # kart herkese canlı güncellenir
        assert live["embed"]["kind"] == "event_roster" and live["embed"]["fields"][0]["name"].startswith("Ana Kadro")
        roster = next(r for r in ada.get(f"/api/communities/{cid}").json()["events"] if r["id"] == eid)["roster"]
        assert roster == {"main": ["deniz", "ece"], "reserve": ["ada"]}
        # eski tur kartı artık geçersiz
        d.send_json({"type": "bot_action", "action": "event_leave:" + eid, "mid": "yanlis", "channel": channel})
        assert "sona erdi" in _until(d, "bot_notice")["text"]
        # çekme: seste yalnız deniz var; ece (ana kadro) seste değil -> çıkar, ada (yedek) seste değil -> kalır
        pulled = ada.post(f"/api/communities/{cid}/events/{eid}/pull")
        assert pulled.status_code == 200 and pulled.json()["result"]["moved"] == ["deniz"]
        assert pulled.json()["result"]["dropped"] == ["ece"]
        assert _until(d, "voice_moved")["channel"] == room
        deniz_id = next(pid for pid, p in hub.peers.items() if str(p.get("user_id")).casefold() == "deniz")
        assert hub.peers[deniz_id]["voice_channel"] == room
        summary = _until(d, "chat", channel=channel, name="Etkinlik Botu")
        assert "1 kişi" in summary["text"] and "kadrodan çıkan" in summary["text"]
        saved = next(r for r in ada.get(f"/api/communities/{cid}").json()["events"] if r["id"] == eid)
        # seste olmayan yedek (ada) kadroya alınmaz, yedekte kalır; seste olan ana kadro (deniz) odaya çekilmiştir
        assert saved["roster"]["main"] == ["deniz"] and saved["roster"]["reserve"] == ["ada"]
    finally:
        for ws in (wa, wd, we):  # önce soketler: aksi halde test başarısız olunca kapanış asılı kalır
            if ws is not None:
                ws.__exit__(None, None, None)
        for who in (ada, deniz, ece):
            who.__exit__(None, None, None)


def test_client_events_pane_is_real_not_placeholder():
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent
    js = (root / "static" / "communities.js").read_text(encoding="utf-8")
    assert "Otomatik kadro" not in js and "loadCsPrefs(\"events\"" not in js  # sahte localStorage kartları kalktı
    for needle in ("Bot Aktif", "Botu Kaldır", "Şimdi Duyur", "Kadroyu Odaya Çek", "Etkinlik sesli odası", "Duyuru dakikası", "/events-bot", "Rolleri Aç"):
        assert needle in js
    collab = (root / "static" / "collab.js").read_text(encoding="utf-8")
    assert "embed.roster" in collab and '"embed"].forEach' in collab
