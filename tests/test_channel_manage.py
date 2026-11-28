"""Kanal adını düzenleme ve kanalı silme: yetki, kurallar ve gerçek zamanlı yayın."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator
from tests.test_communities import _founder, _lock, _person
from tests.test_workspace import _club


def _until(ws, kind):
    for _ in range(12):
        event = ws.receive_json()
        if event.get("type") == kind:
            return event
    raise AssertionError(kind + " gelmedi")


def test_rename_and_delete_default_channels_live():
    with TestClient(create_app(Orchestrator())) as client:
        assert client.post("/api/channels", json={"name": "oyun", "kind": "voice"}).status_code == 200
        assert client.post("/api/channels", json={"name": "duyuru", "kind": "text"}).status_code == 200
        with client.websocket_connect("/ws/office") as a, client.websocket_connect("/ws/office") as b:
            a.send_json({"type": "hello", "name": "Ada"}); a.receive_json()
            b.send_json({"type": "hello", "name": "Deniz"}); b.receive_json(); a.receive_json()
            b.send_json({"type": "chat", "channel": "duyuru", "text": "merhaba"})
            _until(b, "chat"); _until(a, "chat")
            # Ad düzenleme: baştaki # atılır, kimlik ve mesajlar korunur, herkes anında görür
            renamed = client.patch("/api/channels/duyuru", json={"label": "#  Duyurular "})
            assert renamed.status_code == 200 and renamed.json()["label"] == "Duyurular"
            renamed_event = _until(b, "channel_renamed")["channel"]
            assert renamed_event["key"] == "duyuru" and renamed_event["label"] == "Duyurular"
            assert renamed_event.get("is_locked") is False and renamed_event.get("max_users") == 0
            assert any(row["label"] == "Duyurular" for row in client.get("/api/channels").json()["catalog"])
            assert client.get("/api/channels/duyuru/messages").json()["messages"][0]["text"] == "merhaba"
            assert client.patch("/api/channels/duyuru", json={"label": " # "}).status_code == 422
            assert client.patch("/api/channels/yok", json={"label": "Yeni"}).status_code == 404
            # Sesli kanal silinince içindeki kişinin bağlantısı sunucuda kapanır
            b.send_json({"type": "voice", "voice": True, "channel": "oyun"})
            assert _until(b, "peer")["peer"]["voiceChannel"] == "oyun"
            assert client.delete("/api/channels/oyun").status_code == 200
            assert _until(a, "channel_removed")["channel"]["key"] == "oyun"
            gone = _until(b, "channel_removed")
            assert gone["channel"]["kind"] == "voice"
            peer = _until(b, "peer")["peer"]
            assert peer["voice"] is False and peer["voiceChannel"] == ""
            # Metin kanalı mesajlarıyla silinir; son metin kanalı ve varsayılan sesli oda silinmez
            assert client.delete("/api/channels/duyuru").status_code == 200
            assert client.get("/api/channels/duyuru/messages").status_code == 404
            assert client.delete("/api/channels/projeler").status_code == 200
            last = client.delete("/api/channels/genel")
            assert last.status_code == 422 and "En az bir metin kanalı" in last.json()["detail"]
            assert client.delete("/api/channels/room").status_code == 422
            names = {row["name"] for row in client.get("/api/channels").json()["catalog"]}
            assert names == {"genel", "room"}


def test_community_channel_manage_needs_permission(monkeypatch):
    _lock(monkeypatch)
    app = create_app(Orchestrator())
    ada, deniz = _person(app, "ada"), _person(app, "deniz")
    founder = _founder(app)
    try:
        club = _club(ada, deniz)
        made = ada.post(f"/api/communities/{club}/channels", json={"name": "duyuru", "kind": "text"})
        text = made.json()
        key = text["key"]
        assert deniz.patch(f"/api/channels/{key}", json={"label": "Yeni"}).status_code == 403
        assert deniz.delete(f"/api/channels/{key}").status_code == 403
        assert ada.patch("/api/channels/" + key.replace(":", "%3A"), json={"label": "Sohbet Odası"}).json()["label"] == "Sohbet Odası"
        labels = [row["label"] for row in deniz.get(f"/api/communities/{club}").json()["channels"]]
        assert "Sohbet Odası" in labels
        # BCD'de sıradan üye ana kanalları değiştiremez
        assert deniz.patch("/api/channels/genel", json={"label": "x-y"}).status_code == 403
        assert founder.patch("/api/channels/genel", json={"label": "genel-sohbet"}).status_code == 200
        texts = [row for row in ada.get(f"/api/communities/{club}").json()["channels"] if row["kind"] == "text"]
        for row in texts[:-1]:
            assert ada.delete(f"/api/channels/{row['key']}").status_code == 200
        assert ada.delete(f"/api/channels/{texts[-1]['key']}").status_code == 422
    finally:
        for client in (founder, ada, deniz):
            client.__exit__(None, None, None)
