"""Topluluklar: oluşturma, davet, rol hiyerarşisi, yetkiler ve kanal yalıtımı."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator


def _lock(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")


def _person(app, username):
    client = TestClient(app)
    client.__enter__()
    response = client.post("/api/auth/register", json={
        "invite_code": "BCD-2026", "name": username.title(), "title": "Ekip", "username": username, "password": "uzun-sifre-1",
    })
    assert response.status_code == 200, response.text
    return client


def _founder(app):
    client = TestClient(app)
    client.__enter__()
    assert client.post("/api/auth/login", json={"username": "kurucu", "password": "gizli-sifre"}).status_code == 200
    return client


def test_create_join_and_role_hierarchy(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    try:
        listed = ada.get("/api/communities").json()["communities"]
        assert [item["id"] for item in listed] == ["bcd"]
        assert listed[0]["role"]["id"] == "member"

        made = ada.post("/api/communities", json={"name": "Tasarım Kulübü"})
        assert made.status_code == 200
        club = made.json()
        assert club["role"]["id"] == "owner" and club["agents_enabled"] is False
        detail = ada.get(f"/api/communities/{club['id']}").json()
        code = detail["invite_code"]
        assert [c["key"] for c in detail["channels"]] == [f"{club['id']}:genel", f"{club['id']}:sohbet"]

        assert deniz.get(f"/api/communities/{club['id']}").status_code == 403
        assert deniz.post("/api/communities/join", json={"invite_code": "YANLIS-1"}).status_code == 404
        assert deniz.post("/api/communities/join", json={"invite_code": code.lower()}).json()["role"]["id"] == "member"
        assert ece.post("/api/communities/join", json={"invite_code": code}).status_code == 200

        # Üye yetkisiz işlem yapamaz ve davet kodunu göremez
        assert "invite_code" not in deniz.get(f"/api/communities/{club['id']}").json()
        assert deniz.post(f"/api/communities/{club['id']}/channels", json={"name": "duyuru", "kind": "text"}).status_code == 403
        assert deniz.delete(f"/api/communities/{club['id']}/members/ece").status_code == 403

        # Kurucu yönetici atar; yönetici kanal açar, ama kurucuya ve kendine dokunamaz
        assert ada.patch(f"/api/communities/{club['id']}/members/deniz", json={"role": "admin"}).status_code == 200
        assert deniz.post(f"/api/communities/{club['id']}/channels", json={"name": "Duyurular", "kind": "text"}).json()["key"] == f"{club['id']}:duyurular"
        assert deniz.delete(f"/api/communities/{club['id']}/members/ada").status_code == 403
        assert deniz.patch(f"/api/communities/{club['id']}/members/deniz", json={"role": "moderator"}).status_code == 403
        assert deniz.patch(f"/api/communities/{club['id']}/members/ece", json={"role": "admin"}).status_code == 403
        assert deniz.patch(f"/api/communities/{club['id']}/members/ece", json={"role": "moderator"}).status_code == 200

        # Özel rol: yönetici kendi rütbesinin altında ve kendi yetkileriyle oluşturabilir
        role = deniz.post(f"/api/communities/{club['id']}/roles", json={"name": "Editör", "permissions": ["delete_messages"], "rank": 40})
        assert role.status_code == 200
        assert deniz.post(f"/api/communities/{club['id']}/roles", json={"name": "Süper", "rank": 90}).status_code == 403

        # Üye listesi rütbeye göre sıralı
        members = ada.get(f"/api/communities/{club['id']}").json()["members"]
        assert [(item["username"], item["role"]) for item in members] == [("ada", "owner"), ("deniz", "admin"), ("ece", "moderator")]

        # Moderatör atabilir; atılan üye topluluğu göremez
        assert ece.delete(f"/api/communities/{club['id']}/members/deniz").status_code == 403
        assert deniz.delete(f"/api/communities/{club['id']}/members/ece").status_code == 200
        assert ece.get(f"/api/communities/{club['id']}").status_code == 403
        assert ada.delete(f"/api/communities/{club['id']}/members/me").status_code == 422
    finally:
        for client in (ada, deniz, ece):
            client.__exit__(None, None, None)


def test_member_list_hidden_without_view_members(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Gizli Liste"}).json()
        code = ada.get(f"/api/communities/{club['id']}").json()["invite_code"]
        deniz.post("/api/communities/join", json={"invite_code": code})
        owner = ada.get(f"/api/communities/{club['id']}").json()
        assert owner["members_hidden"] is False
        assert {row["username"] for row in owner["members"]} == {"ada", "deniz"}
        guest = deniz.get(f"/api/communities/{club['id']}").json()
        assert guest["members_hidden"] is True
        assert [row["username"] for row in guest["members"]] == ["deniz"]
        assert "view_members" not in guest["permissions"]
        assert "view_members" in owner["permissions"]
    finally:
        for client in (ada, deniz):
            client.__exit__(None, None, None)


def test_only_bcd_founder_can_enable_agents_and_default_channels_need_permission(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder, ada = _founder(app), _person(app, "ada")
    try:
        club = ada.post("/api/communities", json={"name": "Kulüp"}).json()
        assert ada.patch(f"/api/communities/{club['id']}/agents", json={"enabled": True}).status_code == 403
        assert founder.patch(f"/api/communities/{club['id']}/agents", json={"enabled": True}).json()["agents_enabled"] is True
        assert ada.post("/api/channels", json={"name": "Yeni", "kind": "text"}).status_code == 403
        assert founder.post("/api/channels", json={"name": "Yeni", "kind": "text"}).status_code == 200
        bcd = founder.get("/api/communities/bcd").json()
        assert bcd["role"]["id"] == "owner"
        assert [item["role"] for item in bcd["members"]][:1] == ["owner"]
    finally:
        for client in (founder, ada):
            client.__exit__(None, None, None)


def test_community_messages_reach_members_only(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    try:
        club = ada.post("/api/communities", json={"name": "Kulüp"}).json()
        code = ada.get(f"/api/communities/{club['id']}").json()["invite_code"]
        deniz.post("/api/communities/join", json={"invite_code": code})
        key = f"{club['id']}:genel"
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d, ece.websocket_connect("/ws/office") as e:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"}); d.receive_json(); a.receive_json()
            e.send_json({"type": "hello", "name": "Ece"}); e.receive_json(); a.receive_json(); d.receive_json()
            e.send_json({"type": "chat", "channel": key, "text": "sızma"})
            a.send_json({"type": "chat", "channel": key, "text": "gizli plan"})
            assert a.receive_json()["text"] == "gizli plan"
            assert d.receive_json()["text"] == "gizli plan"
            a.send_json({"type": "chat", "channel": "genel", "text": "herkese"})
            assert a.receive_json()["text"] == "herkese"
            assert d.receive_json()["text"] == "herkese"
            # Üye olmayan kişi sızma denemesinde artık açık bir hata alır (sessiz düşmez) ve topluluk mesajını yine almaz.
            denied = e.receive_json()
            assert denied["type"] == "error" and "erişim yetkiniz yok" in denied["detail"]
            assert e.receive_json()["text"] == "herkese", "üye olmayan kişi topluluk mesajını almamalı"
        assert key in ada.get("/api/channels").json()["channels"]
        assert key not in ece.get("/api/channels").json()["channels"]
    finally:
        for client in (ada, deniz, ece):
            client.__exit__(None, None, None)


def test_community_voice_rooms_and_message_deletion(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz, ece = _person(app, "ada"), _person(app, "deniz"), _person(app, "ece")
    try:
        club = ada.post("/api/communities", json={"name": "Kulüp"}).json()
        code = ada.get(f"/api/communities/{club['id']}").json()["invite_code"]
        deniz.post("/api/communities/join", json={"invite_code": code})
        ece.post("/api/communities/join", json={"invite_code": code})
        voice, text = f"{club['id']}:sohbet", f"{club['id']}:genel"
        with ada.websocket_connect("/ws/office") as a, deniz.websocket_connect("/ws/office") as d:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            d.send_json({"type": "hello", "name": "Deniz"}); d.receive_json(); a.receive_json()
            # Sesli: yazı kanalına "sesli" girilemez; sesli kanala girilir ve kanal bilgisi yayılır
            d.send_json({"type": "voice", "voice": True, "channel": text})
            assert d.receive_json()["type"] == "error"
            d.send_json({"type": "voice", "voice": True, "channel": voice})
            joined = a.receive_json()["peer"]
            assert joined["voice"] is True and joined["voiceChannel"] == voice
            d.receive_json()
            # Silme: kendi mesajı silinir; başkasınınki yetki ister
            a.send_json({"type": "chat", "channel": text, "text": "ilk"})
            first = a.receive_json(); d.receive_json()
            assert first["mid"] and first["user"] == "ada"
            d.send_json({"type": "delete_message", "channel": text, "mid": first["mid"]})
            assert d.receive_json() == {"type": "error", "detail": "Bu mesajı silme yetkiniz yok."}
            d.send_json({"type": "chat", "channel": text, "text": "benim"})
            mine = d.receive_json(); a.receive_json()
            d.send_json({"type": "delete_message", "channel": text, "mid": mine["mid"]})
            gone = {"type": "message_deleted", "channel": text, "mid": mine["mid"]}
            assert d.receive_json() == gone and a.receive_json() == gone
            # Moderatör başkasının mesajını silebilir
            assert ada.patch(f"/api/communities/{club['id']}/members/deniz", json={"role": "moderator"}).status_code == 200
            assert a.receive_json()["type"] == "community" and d.receive_json()["type"] == "community"
            d.send_json({"type": "delete_message", "channel": text, "mid": first["mid"]})
            assert d.receive_json()["type"] == "message_deleted"
            assert a.receive_json()["mid"] == first["mid"]
        history = ada.get("/api/channels").json()["channels"][text]
        assert history == []
        # Üye olmayan sesli kanala giremez
        with TestClient(app) as stranger:
            stranger.post("/api/auth/register", json={"invite_code": "BCD-2026", "name": "Fırat", "title": "Ekip", "username": "firat", "password": "uzun-sifre-1"})
            with stranger.websocket_connect("/ws/office") as f:
                f.send_json({"type": "hello", "name": "Fırat"}); f.receive_json()
                f.send_json({"type": "voice", "voice": True, "channel": voice})
                assert f.receive_json()["type"] == "error"
    finally:
        for client in (ada, deniz, ece):
            client.__exit__(None, None, None)


def test_admins_add_and_remove_room_bots(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    try:
        club = ada.post("/api/communities", json={"name": "Kulüp"}).json()
        code = ada.get(f"/api/communities/{club['id']}").json()["invite_code"]
        deniz.post("/api/communities/join", json={"invite_code": code})
        # Yeni topluluk: oda boş başlar
        assert ada.get(f"/api/communities/{club['id']}").json()["bots"] == []
        made = ada.post(f"/api/communities/{club['id']}/bots", json={"name": "Asistan", "role": "Destek", "prompt": "Kısa yanıt ver."})
        assert made.status_code == 200, made.text
        bot = made.json()
        assert bot["name"] == "Asistan" and bot["color"] and bot["prompt"] == "Kısa yanıt ver."
        assert ada.post(f"/api/communities/{club['id']}/bots", json={"name": "asistan"}).status_code == 409
        # Üye botları görür ama ekleyemez, sistem promptunu göremez
        seen = deniz.get(f"/api/communities/{club['id']}").json()["bots"]
        assert seen == [{"id": bot["id"], "name": "Asistan", "role": "Destek", "color": bot["color"]}]
        assert deniz.post(f"/api/communities/{club['id']}/bots", json={"name": "Sızma"}).status_code == 403
        assert deniz.delete(f"/api/communities/{club['id']}/bots/{bot['id']}").status_code == 403
        for index in range(7):
            assert ada.post(f"/api/communities/{club['id']}/bots", json={"name": f"Bot {index}"}).status_code == 200
        assert ada.post(f"/api/communities/{club['id']}/bots", json={"name": "Fazla"}).status_code == 422
        assert ada.delete(f"/api/communities/{club['id']}/bots/{bot['id']}").status_code == 200
        assert len(ada.get(f"/api/communities/{club['id']}").json()["bots"]) == 7
        assert ada.delete(f"/api/communities/{club['id']}/bots/yok").status_code == 404
    finally:
        for client in (ada, deniz):
            client.__exit__(None, None, None)

def test_community_boost_levels_and_progress(monkeypatch, tmp_path):
    from tools import boost_wallet

    monkeypatch.setattr(boost_wallet, "PATH", tmp_path / "wallet.json")
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada = _person(app, "ada")
    try:
        for _ in range(4):
            assert ada.post("/api/communities/boost/wallet", json={"kind": "slot", "amount": 3}).status_code == 200
        assert ada.post("/api/communities/boost/wallet", json={"kind": "plus"}).json()["slots"] == 14  # 12 + 2 (Plus)
        club = ada.post("/api/communities", json={"name": "Boost Kulubu"}).json()
        cid = club["id"]
        detail = ada.get(f"/api/communities/{cid}").json()
        assert detail["boost_count"] == 0 and detail["boost_level"] == 0
        assert detail["boost_next"] == 2
        first = ada.post(f"/api/communities/{cid}/boost", json={"amount": 1})
        assert first.status_code == 200, first.text
        body = first.json()
        assert body["boost_count"] == 1 and body["boost_level"] == 0 and body["leveled_up"] is False
        second = ada.post(f"/api/communities/{cid}/boost", json={"amount": 1}).json()
        assert second["boost_count"] == 2 and second["boost_level"] == 1 and second["leveled_up"] is True
        big = ada.post(f"/api/communities/{cid}/boost", json={"amount": 12}).json()
        assert big["boost_count"] == 14 and big["boost_level"] == 3
        assert big["boost_next"] is None
    finally:
        ada.__exit__(None, None, None)


def test_invite_code_shown_for_default_and_missing_code(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    founder = _founder(app)
    try:
        assert founder.get("/api/communities/bcd").json()["invite_code"] == "BCD-2026"
        made = founder.post("/api/communities", json={"name": "Kulüp"}).json()
        cid = made["id"]
        # Kodu silinmiş eski topluluk: Davetler sayfası boş kalmaz, yeni kod verilir.
        from tools import communities as store

        doc = store.load(cid)
        doc["invite_code"] = ""
        store._save(doc)
        code = founder.get("/api/communities/" + cid).json()["invite_code"]
        assert code
        assert founder.get("/api/communities/" + cid).json()["invite_code"] == code
    finally:
        founder.__exit__(None, None, None)
