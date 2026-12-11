"""Berber Randevu: veri katmanı (durum akışı, doluluk) ve bot kaydı."""
import pytest

from tools import barber
from tools import bot_system as bots


@pytest.fixture(autouse=True)
def tmp_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(barber, "DIR", tmp_path / "barber")


PH = "0532 111 22 33"
RM = "214"


def future():
    # bugünden sonraki ilk gün: geçmiş saat sorunu olmaz
    return barber.allowed_dates()[1]


def test_bot_is_in_catalog_with_commands():
    bot = bots.get_bot("bcd-barber")
    assert bot and bot["name"] == "Berber Randevu"
    assert {c["name"] for c in bot["commands"]} == {"/randevu", "/randevularim", "/onaylirandevular"}
    assert bots.parse_command("/randevu")[0] == "randevu"
    assert "Randevu" in bots.catalog()["filters"]


def test_pending_holds_the_slot_until_decision():
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "10:00", "Sakal", "", "c1:genel", PH, RM)
    assert a["status"] == "pending"
    with pytest.raises(barber.BarberError) as exc:  # bekleyen talep, berber karar verene dek saati tutar
        barber.create("c1", "can", "Can", day, "10:00", "Sakal", "", "c1:genel", PH, RM)
    assert exc.value.status == 409
    row, auto = barber.decide("c1", a["id"], "approve", "berber")
    assert row["status"] == "approved" and auto == []
    with pytest.raises(barber.BarberError):
        barber.create("c1", "eda", "Eda", day, "10:00", "Sakal", "", "c1:genel", PH, RM)


def test_reject_and_withdraw_release_a_held_slot():
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "14:00", "Sakal", "", "c1:genel", PH, RM)
    barber.decide("c1", a["id"], "reject", "berber")  # Reddet: saat yeniden müsait
    b = barber.create("c1", "can", "Can", day, "14:00", "Sakal", "", "c1:genel", PH, RM)
    barber.withdraw("c1", b["id"], "can")  # müşteri iptali de serbest bırakır
    barber.create("c1", "eda", "Eda", day, "14:00", "Sakal", "", "c1:genel", PH, RM)


def test_pending_never_expires_and_stays_visible_to_manager_even_if_date_passed(monkeypatch):
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "09:30", "Sakal", "", "c1:genel", PH, RM)
    assert barber.pending_count("c1") == 1
    # tarih geçmiş olsa bile bekleyen talep silinmez, listelenir; geçmiş onaylı kayıtlar listelenmez
    real_now = barber._now
    monkeypatch.setattr(barber, "_now", lambda: real_now() + __import__("datetime").timedelta(days=30))
    assert [r["id"] for r in barber.list_for("c1", "berber", True)] == [a["id"]]
    assert [r["id"] for r in barber.list_for("c1", "ada", False)] == [a["id"]]  # müşteri kendi bekleyenini de görür
    assert barber.list_for("c1", "can", False) == []  # başka müşteri: geçmiş tarih, kimliksiz de gelmez
    assert barber.pending_count("c1") == 1
    barber.decide("c1", a["id"], "reject", "berber")
    assert barber.pending_count("c1") == 0


def test_reject_frees_the_slot_and_double_decision_fails():
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "11:30", "Saç Kesimi", "", "c1:genel", PH, RM)
    barber.decide("c1", a["id"], "reject", "berber")
    barber.create("c1", "can", "Can", day, "11:30", "Saç Kesimi", "", "c1:genel", PH, RM)
    with pytest.raises(barber.BarberError):
        barber.decide("c1", a["id"], "approve", "berber")


def test_validation_and_visibility():
    day = future()
    for args in ((day, "08:00", "Sakal"), (day, "10:00", "Boya"), ("2000-01-01", "10:00", "Sakal")):
        with pytest.raises(barber.BarberError):
            barber.create("c1", "ada", "Ada", args[0], args[1], args[2], "", "c1:genel", PH, RM)
    a = barber.create("c1", "ada", "Ada", day, "12:00", "Sakal", "gizli not", "c1:genel", PH, RM)
    barber.create("c1", "can", "Can", day, "13:00", "Sakal", "", "c1:genel", PH, RM)
    barber.decide("c1", a["id"], "approve", "berber")
    ada = barber.list_for("c1", "ada", False)
    can = barber.list_for("c1", "can", False)
    assert {r["time"] for r in can} == {"12:00", "13:00"}  # onaylı (dolu) + kendi talebi
    assert [r for r in can if r["time"] == "12:00"][0].get("note") is None  # başkasının notu gizli
    assert [r for r in ada if r["time"] == "12:00"][0]["note"] == "gizli not"
    assert len(barber.list_for("c1", "berber", True)) == 2


def test_api_flow_request_forbidden_approve_and_taken(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from api.app import create_app
    from memory.session import Orchestrator
    from tests.test_bot_system import _lock, _person

    _lock(monkeypatch, tmp_path)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    deniz = _person(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Berber Kulübü"}).json()
        cid = club["id"]
        code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
        assert deniz.post("/api/communities/join", json={"invite_code": code}).status_code == 200
        # bot kurulu değilken uçlar kapalı
        assert deniz.get(f"/api/bots/barber/{cid}/state").status_code == 404
        assert ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-barber"}).status_code == 200
        state = deniz.get(f"/api/bots/barber/{cid}/state").json()
        assert state["manager"] is False and ada.get(f"/api/bots/barber/{cid}/state").json()["manager"] is True
        day = state["config"]["dates"][1]
        body = {"date": day, "time": "10:00", "service": "Sakal", "note": "kısa", "channel": f"{cid}:genel", "phone": "0532 111 22 33", "room": "214"}
        no_phone = {k: v for k, v in body.items() if k != "phone"}
        assert deniz.post(f"/api/bots/barber/{cid}/request", json=no_phone).status_code == 422
        assert deniz.post(f"/api/bots/barber/{cid}/request", json={**body, "room": "  "}).status_code == 400
        made = deniz.post(f"/api/bots/barber/{cid}/request", json=body)
        assert made.status_code == 200, made.text
        appt = made.json()["appointment"]
        assert appt["status"] == "pending"
        # müşteri onaylayamaz; berber (kurucu) onaylar
        assert deniz.post(f"/api/bots/barber/{cid}/appointments/{appt['id']}/decide", json={"decision": "approve"}).status_code == 403
        done = ada.post(f"/api/bots/barber/{cid}/appointments/{appt['id']}/decide", json={"decision": "approve"})
        assert done.status_code == 200 and done.json()["appointment"]["status"] == "approved"
        # onaylanan saat herkes için dolu
        again = ada.post(f"/api/bots/barber/{cid}/request", json=body)
        assert again.status_code == 409
        times = {(r["date"], r["time"]) for r in deniz.get(f"/api/bots/barber/{cid}/state").json()["appointments"] if r["status"] == "approved"}
        assert (day, "10:00") in times
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_phone_and_room_required_and_visible_only_to_owner_and_manager():
    day = future()
    for phone, room in (("", RM), (PH, ""), ("123", RM), ("abc defg hij", RM), (PH, "x" * 13), (PH, "<b>")):
        with pytest.raises(barber.BarberError) as exc:
            barber.create("c1", "ada", "Ada", day, "15:00", "Sakal", "", "c1:genel", phone, room)
        assert exc.value.status == 400
    a = barber.create("c1", "ada", "Ada", day, "15:00", "Sakal", "", "c1:genel", "+90 (532) 111-22-33", "A-12")
    assert a["phone"] == "+90 (532) 111-22-33" and a["room"] == "A-12"
    barber.decide("c1", a["id"], "approve", "berber")
    other = barber.list_for("c1", "can", False)
    assert other[0]["time"] == "15:00" and "phone" not in other[0] and "room" not in other[0]  # onaylı saat dolu görünür, kişisel veri gizli
    boss = barber.list_for("c1", "berber", True)[0]
    assert boss["phone"] and boss["room"] == "A-12"


def test_complete_and_cancel_flow():
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "16:00", "Sakal", "", "c1:genel", PH, RM)
    with pytest.raises(barber.BarberError):
        barber.decide("c1", a["id"], "complete", "berber")  # bekleyen tamamlanamaz
    barber.decide("c1", a["id"], "approve", "berber")
    done, _ = barber.decide("c1", a["id"], "complete", "berber")
    assert done["status"] == "completed"
    with pytest.raises(barber.BarberError):
        barber.create("c1", "can", "Can", day, "16:00", "Sakal", "", "c1:genel", PH, RM)  # tamamlanan saat dolu kalır
    b = barber.create("c1", "can", "Can", day, "17:00", "Sakal", "", "c1:genel", PH, RM)
    barber.decide("c1", b["id"], "approve", "berber")
    cancelled, _ = barber.decide("c1", b["id"], "cancel", "berber")
    assert cancelled["status"] == "cancelled"
    barber.create("c1", "eda", "Eda", day, "17:00", "Sakal", "", "c1:genel", PH, RM)  # iptal saati serbest bırakır


def test_others_see_only_taken_slots_without_identity():
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "10:00", "Sakal", "özel", "c1:genel", PH, RM)
    barber.decide("c1", a["id"], "approve", "berber")
    barber.create("c1", "ada", "Ada", day, "11:00", "Sakal", "özel not", "c1:genel", PH, RM)  # bekleyen
    seen = barber.list_for("c1", "can", False)
    assert [r["time"] for r in seen] == ["10:00", "11:00"]  # başkasının bekleyen talebi de saati tutar (dolu görünür)
    assert all(set(r) == {"id", "date", "time", "status", "channel"} for r in seen)  # ama ad, telefon, oda, hizmet, not yok
    mine = barber.list_for("c1", "ada", False)
    assert {r["time"] for r in mine} == {"10:00", "11:00"} and all(r["phone"] for r in mine)


def test_customer_can_withdraw_only_own_and_slot_is_freed():
    day = future()
    a = barber.create("c1", "ada", "Ada", day, "12:00", "Sakal", "", "c1:genel", PH, RM)
    barber.decide("c1", a["id"], "approve", "berber")
    with pytest.raises(barber.BarberError) as exc:
        barber.withdraw("c1", a["id"], "can")
    assert exc.value.status == 404
    assert barber.withdraw("c1", a["id"], "ada")["status"] == "cancelled"
    barber.create("c1", "can", "Can", day, "12:00", "Sakal", "", "c1:genel", PH, RM)
    with pytest.raises(barber.BarberError):
        barber.withdraw("c1", a["id"], "ada")  # iptal edilen yeniden iptal edilemez


class FakeHub:
    def __init__(self):
        self.sent = []
        self.channels = {}

    def _viewer(self, peer_id):
        return "ada", "member"

    def may_use(self, peer_id, channel):
        return True

    async def notify_users(self, usernames, event):
        self.sent.append((sorted(usernames), event))


def test_slash_command_is_private_and_not_stored(monkeypatch):
    import asyncio

    from api import bot_system as api_bots

    monkeypatch.setattr(api_bots.bots, "installed_ids", lambda cid: {"bcd-barber"})
    hub = FakeHub()
    consumed = asyncio.run(api_bots.maybe_private_command(hub, "p1", {"type": "chat", "channel": "c1:genel", "text": "/randevu", "nonce": "n1"}))
    assert consumed is True
    assert hub.channels == {}  # kanal geçmişine yazılmadı
    (users, event), = hub.sent
    assert users == ["ada"] and event["ephemeral"] is True and event["nonce"] == "n1" and event["embed"]["auto_open"] is True
    # bot kurulu değilse ya da başka komutsa mesaj normal akar
    monkeypatch.setattr(api_bots.bots, "installed_ids", lambda cid: set())
    assert asyncio.run(api_bots.maybe_private_command(hub, "p1", {"type": "chat", "channel": "c1:genel", "text": "/randevu"})) is False
    monkeypatch.setattr(api_bots.bots, "installed_ids", lambda cid: {"bcd-barber"})
    assert asyncio.run(api_bots.maybe_private_command(hub, "p1", {"type": "chat", "channel": "c1:genel", "text": "merhaba"})) is False


def test_presence_hook_and_role_tabs_present():
    from pathlib import Path

    root = Path(__file__).resolve().parent.parent
    assert "maybe_private_command" in (root / "api" / "presence.py").read_text(encoding="utf-8")
    js = (root / "static" / "barber.js").read_text(encoding="utf-8")
    for label in ("Randevu Al", "Randevularım", "Bekleyen Talepler", "Onaylanan Randevular"):
        assert label in js


def test_approved_command_is_private_and_manager_only(monkeypatch):
    import asyncio

    from api import bot_system as api_bots

    monkeypatch.setattr(api_bots.bots, "installed_ids", lambda cid: {"bcd-barber"})
    monkeypatch.setattr(api_bots, "load", lambda cid: {"id": cid})
    msg = {"type": "chat", "channel": "c1:genel", "text": "/onaylirandevular", "nonce": "n9"}
    # berber: panel onaylanan sekmede açılır, yalnız ona gider
    monkeypatch.setattr(api_bots, "can", lambda doc, account, perm: True)
    hub = FakeHub()
    assert asyncio.run(api_bots.maybe_private_command(hub, "p1", msg)) is True
    (users, event), = hub.sent
    assert users == ["ada"] and event["ephemeral"] and event["embed"]["start_tab"] == "approved" and event["embed"]["auto_open"]
    assert hub.channels == {}
    # müşteri: komut tüketilir (kanala yazılmaz), yalnız yetkisiz uyarısı döner
    monkeypatch.setattr(api_bots, "can", lambda doc, account, perm: False)
    hub = FakeHub()
    assert asyncio.run(api_bots.maybe_private_command(hub, "p1", msg)) is True
    (users, event), = hub.sent
    assert users == ["ada"] and "Yetkisiz" in event["embed"]["title"]
    assert api_bots.bots.parse_command("/onaylırandevular")[0] == "onaylirandevular"
    assert any(c["name"] == "/onaylirandevular" for c in bots.get_bot("bcd-barber")["commands"])


def test_detail_shows_pending_badge_count_only_to_barber(monkeypatch):
    from tests.test_bot_system import _lock, _person
    from api.app import create_app
    from memory.session import Orchestrator

    _lock(monkeypatch, tmp_path := __import__("pathlib").Path(__import__("tempfile").mkdtemp()))
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    try:
        cid = ada.post("/api/communities", json={"name": "Rozet Kulübü"}).json()["id"]
        code = ada.get(f"/api/communities/{cid}").json()["invite_code"]
        deniz.post("/api/communities/join", json={"invite_code": code})
        assert "barber_pending" not in ada.get(f"/api/communities/{cid}").json()  # bot kurulu değilken yok
        ada.post("/api/bots/install", json={"community_id": cid, "bot_id": "bcd-barber"})
        assert ada.get(f"/api/communities/{cid}").json()["barber_pending"] == 0
        day = ada.get(f"/api/bots/barber/{cid}/state").json()["config"]["dates"][1]
        body = {"date": day, "time": "10:00", "service": "Sakal", "note": "", "phone": PH, "room": RM, "channel": f"{cid}:genel"}
        assert deniz.post(f"/api/bots/barber/{cid}/request", json=body).status_code == 200
        # aynı saate başka talep: bekleyen talep saati tutar
        assert ada.post(f"/api/bots/barber/{cid}/request", json=body).status_code == 409
        # berber (çevrimdışıydı) sonradan girince sayacı ve talebi görür; müşteri sayacı görmez
        assert ada.get(f"/api/communities/{cid}").json()["barber_pending"] == 1
        assert "barber_pending" not in deniz.get(f"/api/communities/{cid}").json()
        pending = [r for r in ada.get(f"/api/bots/barber/{cid}/state").json()["appointments"] if r["status"] == "pending"]
        assert len(pending) == 1 and pending[0]["customer"] == "deniz" and pending[0]["phone"] == PH
        other = ada.get(f"/api/bots/barber/{cid}/state").json()
        theirs = deniz.get(f"/api/bots/barber/{cid}/state").json()["appointments"]
        assert theirs[0]["customer"] == "deniz"  # müşteri yalnız kendi kaydını tam görür
    finally:
        ada.__exit__(None, None, None)
        deniz.__exit__(None, None, None)


def test_client_has_persistent_pending_badge():
    from pathlib import Path

    js = (Path(__file__).resolve().parent.parent / "static" / "barber.js").read_text(encoding="utf-8")
    for needle in ("barber-pending-pill", "Bekleyen Talepler (", "barber_pending", 'row.status === "pending") && row.date === date'):
        assert needle in js
