"""Her topluluğun kendi çalışma alanı: veri yalıtımı, yetki, ajan kapısı ve 3D ofis."""

from pathlib import Path

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _founder, _lock, _person
from tools import workspace


def _grant(founder, *names):
    """Özel bölümler (finans, CRM, ajanlar...) yalnız kurucu ve izin verilen üyelerde açıktır."""
    for name in names:
        assert founder.post(f"/api/auth/users/{name}/private-access", json={"allowed": True}).status_code == 200


def _club(owner, *members):
    club = owner.post("/api/communities", json={"name": "Kulüp"}).json()
    code = owner.get(f"/api/communities/{club['id']}").json()["invite_code"]
    for client in members:
        assert client.post("/api/communities/join", json={"invite_code": code}).status_code == 200
    return club["id"]


def test_scoped_paths_keep_bcd_and_move_others():
    ledger = Path("/x/data/finans/giderler.json")
    assert workspace.scoped(ledger, "bcd") == ledger
    assert workspace.scoped(ledger, "c-0123456789") == Path("/x/data/alanlar/c-0123456789/finans/giderler.json")
    assert workspace.scoped(Path("/x/data/crm.json"), "c-0123456789") == Path("/x/data/alanlar/c-0123456789/crm.json")
    assert workspace.scoped(Path("/x/data/kullanicilar.json"), "c-0123456789") == Path("/x/data/kullanicilar.json")
    assert workspace.scoped_dir(Path("/x/data/oturumlar"), "c-0123456789") == Path("/x/data/alanlar/c-0123456789/oturumlar")
    assert workspace.area_key(Path("/x/data/alanlar/c-0123456789/finans/giderler.json")) == "ws/c-0123456789/finans/giderler.json"
    assert workspace.clean("../bcd") == "bcd"


def test_each_community_has_its_own_finance_crm_and_memory(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder, ada, deniz, ece = _founder(app), _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    _grant(founder, "ada", "deniz", "ece")
    try:
        club = _club(ada, deniz)
        head = {"x-community": club}
        # Ayrı defter: kulübün defteri boş başlar, BCD'nin kaydı görünmez
        bcd_rows = founder.get("/api/expenses").json()
        assert any(row["name"] == "Ofis ve altyapı" for row in bcd_rows["fixed_monthly"])
        club_rows = ada.get("/api/expenses", headers=head).json()
        assert club_rows["fixed_monthly"] == []
        added = ada.post("/api/expenses", headers=head, json={"name": "Kulüp sunucusu", "amount": 900, "category": "sabit"})
        assert added.status_code == 200, added.text
        assert [row["name"] for row in ada.get("/api/expenses", headers=head).json()["fixed_monthly"]] == ["Kulüp sunucusu"]
        assert all(row["name"] != "Kulüp sunucusu" for row in founder.get("/api/expenses").json()["fixed_monthly"])
        # Üye defteri görür ama değiştiremez; yönetici atanınca değiştirebilir
        assert deniz.get("/api/expenses", headers=head).status_code == 200
        assert deniz.post("/api/expenses", headers=head, json={"name": "Kahve", "amount": 50}).status_code == 403
        assert ada.patch(f"/api/communities/{club}/members/deniz", json={"role": "admin"}).status_code == 200
        assert deniz.post("/api/expenses", headers=head, json={"name": "Kahve", "amount": 50}).status_code == 200
        # BCD'de sıradan üye defteri değiştiremez, kurucu değiştirebilir
        assert ece.post("/api/expenses", json={"name": "Kahve", "amount": 50}).status_code == 403
        assert founder.post("/api/expenses", json={"name": "Lisans", "amount": 75}).status_code == 200
        # CRM ve hafıza da ayrı
        assert ada.post("/api/crm", headers=head, json={"musteri_adi": "Kulüp Müşterisi"}).status_code == 200
        assert [row["musteri_adi"] for row in ada.get("/api/crm", headers=head).json()["opportunities"]] == ["Kulüp Müşterisi"]
        assert founder.get("/api/crm").json()["opportunities"] == []
        assert ada.post("/api/memory", headers=head, json={"text": "Kulüp toplantısı salı"}).status_code == 200
        assert [note["text"] for note in ada.get("/api/memory", headers=head).json()["notes"]] == ["Kulüp toplantısı salı"]
        assert all(note["text"] != "Kulüp toplantısı salı" for note in founder.get("/api/memory").json()["notes"])
        # Üye olmayan alana erişemez; geçersiz kimlik reddedilir
        assert ece.get("/api/expenses", headers=head).status_code == 403
        assert ece.get("/api/crm", headers=head).status_code == 403
        assert ada.get("/api/expenses", headers={"x-community": "../bcd"}).status_code == 400
    finally:
        for client in (founder, ada, deniz, ece):
            client.__exit__(None, None, None)


def test_agents_only_run_where_enabled(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder, ada = _founder(app), _person(app, "ada")
    _grant(founder, "ada")
    try:
        club = _club(ada)
        head = {"x-community": club}
        assert ada.post("/api/chat", headers=head, json={"message": "Aylık sabit giderleri çıkar", "session_id": "s1"}).status_code == 403
        assert ada.post("/api/chat/stream", headers=head, json={"message": "Selam", "session_id": "s1"}).status_code == 403
        # Ajan ayarlarını yalnız topluluk sahibi değiştirir; ajanları yalnız BCD kurucusu açar
        assert ada.patch(f"/api/communities/{club}/agents", json={"enabled": True}).status_code == 403
        assert founder.patch(f"/api/communities/{club}/agents", json={"enabled": True}).status_code == 200
        answer = ada.post("/api/chat", headers=head, json={"message": "Aylık sabit giderleri çıkar", "session_id": "s1"})
        assert answer.status_code == 200, answer.text
        # Ajan kulübün defterini okur, BCD'nin defterini değil
        assert "Ofis ve altyapı" not in answer.json()["answer"]
        sessions = ada.get("/api/sessions", headers=head).json()
        assert [row["id"] for row in sessions] == ["s1"]
        assert all(row["id"] != "s1" for row in founder.get("/api/sessions").json())
        streamed = ada.post("/api/chat/stream", headers=head, json={"message": "Aylık sabit giderleri çıkar", "session_id": "s2"})
        assert streamed.status_code == 200 and '"phase": "done"' in streamed.text
        assert {row["id"] for row in ada.get("/api/sessions", headers=head).json()} == {"s1", "s2"}
    finally:
        for client in (founder, ada):
            client.__exit__(None, None, None)


def test_each_community_has_its_own_office(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    try:
        club = _club(ada, deniz)
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d, ece.websocket_connect("/ws/office") as e:
            a.send_json({"type": "hello", "name": "Ada"}); assert a.receive_json()["self"]["office"] == "bcd"
            d.send_json({"type": "hello", "name": "Deniz"}); d.receive_json(); a.receive_json()
            e.send_json({"type": "hello", "name": "Ece"}); e.receive_json(); a.receive_json(); d.receive_json()
            # Üye olmayan topluluğun ofisine giremez
            e.send_json({"type": "office", "community": club})
            assert e.receive_json()["type"] == "error"
            # Ada ve Deniz kulüp ofisine geçer; herkes geçişi görür
            a.send_json({"type": "office", "community": club})
            moved = a.receive_json()
            assert moved["type"] == "peer" and moved["peer"]["office"] == club
            assert a.receive_json()["type"] == "screen_sync"
            assert d.receive_json()["peer"]["office"] == club and e.receive_json()["peer"]["office"] == club
            d.send_json({"type": "office", "community": club})
            a.receive_json(); d.receive_json(); d.receive_json(); e.receive_json()
            # Kulüp ofisindeki hareket ve ekran yalnız oradakilere gider
            a.send_json({"type": "pose", "x": 1, "z": 1, "yaw": 0})
            assert d.receive_json()["type"] == "pose"
            a.send_json({"type": "youtube", "video_id": "dQw4w9WgXcQ", "url": "https://youtu.be/dQw4w9WgXcQ"})
            assert a.receive_json()["type"] == "pose"
            assert a.receive_json()["video_id"] == "dQw4w9WgXcQ" and d.receive_json()["video_id"] == "dQw4w9WgXcQ"
            e.send_json({"type": "pose", "x": 2, "z": 2, "yaw": 0})
            assert e.receive_json()["type"] == "pose"
            # BCD ofisinin ekranı boş kalır
            e.send_json({"type": "ping"})
            assert e.receive_json()["office_screen_state"]["mode"] != "youtube"
            a.send_json({"type": "ping"})
            assert a.receive_json()["office_screen_state"]["video_id"] == "dQw4w9WgXcQ"
            assert ada.get("/api/office/screen", headers={"x-community": club}).json()["office_screen_state"]["video_id"] == "dQw4w9WgXcQ"
            assert ada.get("/api/office/screen").json()["office_screen_state"]["mode"] != "youtube"
    finally:
        for client in (ada, deniz, ece):
            client.__exit__(None, None, None)


def test_each_voice_channel_has_its_own_3d_room():
    from api.app import create_app as make
    from memory.session import Orchestrator as Orch

    with TestClient(make(Orch())) as client:
        assert client.post("/api/channels", json={"name": "oyun", "kind": "voice"}).status_code == 200
        with client.websocket_connect("/ws/office") as a, client.websocket_connect("/ws/office") as b:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            b.send_json({"type": "hello", "name": "Deniz"}); b.receive_json(); a.receive_json()
            # Ada "oyun" sesli kanalının odasına, Deniz "Genel" (room) odasına geçer
            a.send_json({"type": "office", "room": "oyun"})
            assert a.receive_json()["peer"]["office"] == "oyun"
            assert a.receive_json()["type"] == "screen_sync"
            b.receive_json()
            b.send_json({"type": "office", "room": "room"})
            b.receive_json(); b.receive_json(); a.receive_json()
            # Hareket yalnız aynı odadakilere gider
            a.send_json({"type": "pose", "x": 1, "z": 1, "yaw": 0})
            assert a.receive_json()["type"] == "pose"
            b.send_json({"type": "ping"})
            assert b.receive_json()["type"] == "screen_sync", "farklı ses kanalındaki kişi hareketi almamalı"
            # Ekran da oda başına ayrı
            a.send_json({"type": "youtube", "video_id": "dQw4w9WgXcQ"})
            assert a.receive_json()["video_id"] == "dQw4w9WgXcQ"
            b.send_json({"type": "ping"})
            assert b.receive_json()["office_screen_state"]["mode"] != "youtube"
            assert client.get("/api/office/screen", params={"room": "oyun"}).json()["office_screen_state"]["video_id"] == "dQw4w9WgXcQ"
            # Var olmayan sesli kanal odasına girilemez
            a.send_json({"type": "office", "room": "yok"})
            assert a.receive_json()["type"] == "error"
