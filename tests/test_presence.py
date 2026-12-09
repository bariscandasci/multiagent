import re
import base64

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from api.app import create_app
from api.presence import mentions_in, reset_hub
from memory.session import Orchestrator


def _client() -> TestClient:
    reset_hub()
    return TestClient(create_app(Orchestrator()))


def test_mentions_map_the_department_tags():
    assert mentions_in("selam @finans ve @Arge") == ["finance", "rnd"]
    assert mentions_in("@Yönetici bakar mısın") == ["supervisor"]
    assert mentions_in("sadece ekip") == []


def test_channel_page_and_script_are_served():
    with _client() as client:
        page = client.get("/app")
        script = client.get("/collab.js")
        channels = client.get("/api/channels")
    assert page.status_code == 200
    assert 'id="profile-modal"' in page.text and 'id="employee-name"' in page.text
    assert 'id="nav-genel"' in page.text
    assert 'id="nav-projeler"' in page.text
    assert "Genel Toplantı Odası" in page.text
    assert ">3D Oda</button>" in page.text
    assert re.search(r'src="/collab\.js\?v=[\w-]+"', page.text)
    assert 'id="dm-call-panel"' in page.text
    assert 'id="dm-call-hangup"' in page.text
    assert 'id="stage-more"' in page.text
    assert 'id="stage-layout-pop"' in page.text
    assert 'data-stage-pref="grid"' in page.text
    assert 'id="voice-ping"' in page.text
    assert 'id="voice-activity"' not in page.text
    assert "showVoiceSurface" in script.text
    assert "paintDmCallPanel" in script.text
    assert "STAGE_PREFS_KEY" in script.text
    assert "filterStageList" in script.text
    assert re.search(r'src="/bots\.js\?v=[\w-]+"', page.text)
    assert 'id="view-bots"' in page.text
    assert 'id="nav-bots"' in page.text
    assert "Kayıtlı Ekip Üyeleri" in page.text
    assert "← Odaya Dön (ESC)" in page.text
    assert "3D Odadan Çık" in page.text
    assert 'id="screen-panel"' not in page.text
    assert re.search(r'src="/sharepop\.js\?v=[\w-]+"', page.text)
    assert "function uniquePeople" in script.text
    assert script.status_code == 200
    assert "/ws/office" in script.text
    assert "RTCPeerConnection" in script.text
    assert channels.status_code == 200
    assert channels.json()["channels"]["genel"] == []


def test_two_employees_share_pose_chat_and_screen():
    with _client() as client:
        with client.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Barış Can Daşcı", "title": "Kurucu", "status": "online"})
            welcome = first.receive_json()
            assert welcome["type"] == "welcome"
            assert welcome["self"]["name"] == "Barış Can Daşcı"
            with client.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım"})
                joined = first.receive_json()
                assert joined["type"] == "peer"
                assert joined["peer"]["title"] == "Tasarım"
                second_welcome = second.receive_json()
                assert second_welcome["peers"][0]["id"] == welcome["self"]["id"]

                second.send_json({"type": "chat", "channel": "genel", "text": "selam @finans"})
                echo = second.receive_json()
                heard = first.receive_json()
                assert echo["channel"] == "genel"
                assert echo["mentions"] == ["finance"]
                assert heard["text"] == "selam @finans"

                second.send_json({"type": "chat", "channel": "yok", "text": "dışarı"})
                second.send_json({"type": "pose", "x": 99, "z": -2.5, "yaw": 0.4, "sitting": True, "speaking": True, "roomId": "game"})
                pose = first.receive_json()
                own_pose = second.receive_json()
                assert pose["type"] == "pose"
                assert pose["x"] == 11
                assert pose["z"] == -2.5
                assert pose["sitting"] is True
                assert pose["roomId"] == "game"
                assert pose["scene"] == "game"
                assert own_pose["speaking"] is True
                assert own_pose["roomId"] == "game"
                assert second_welcome["self"].get("roomId") == "main"
                # 3D oda (roomId/scene) yayınlanır; bilinmeyen değer Ana Ofis'e düşer.
                second.send_json({"type": "pose", "x": 1, "z": 1, "yaw": 0, "state": "stand", "scene": "meeting"})
                meet = first.receive_json()
                assert meet["scene"] == "meeting" and meet["roomId"] == "meeting"
                second.receive_json()
                second.send_json({"type": "pose", "x": 1, "z": 1, "yaw": 0, "state": "stand", "scene": "<x>"})
                bad = first.receive_json()
                assert bad["scene"] == "main" and bad["roomId"] == "main"
                second.receive_json()

                second.send_json({"type": "media", "mode": "youtube", "youtubeId": "jNQXAC9IVRw"})
                media = first.receive_json()
                second.receive_json()
                assert media["mode"] == "youtube"
                assert media["youtubeId"] == "jNQXAC9IVRw"

                # Sinyal yalnız aynı sesli kanaldakiler arasında taşınır: önce ikisi de katılır.
                for ws in (first, second):
                    ws.send_json({"type": "voice", "voice": True, "channel": "room"})
                    assert first.receive_json()["type"] == "peer"
                    assert second.receive_json()["type"] == "peer"
                second.send_json({"type": "signal", "to": welcome["self"]["id"], "data": {"sdp": {"type": "offer", "sdp": "v=0"}}})
                signal = first.receive_json()
                assert signal["type"] == "signal"
                assert signal["from"] == second_welcome["self"]["id"]

            left = None
            board = None
            for _ in range(10):
                event = first.receive_json()
                if event.get("type") == "peer-left":
                    left = event
                elif event.get("type") == "media":
                    board = event
                if left and board:
                    break
            assert left == {"type": "peer-left", "id": second_welcome["self"]["id"]}
            assert board is not None and board["type"] == "media"
            assert board["mode"] == "board"
            listing = client.get("/api/channels")
    body = listing.json()
    assert body["channels"]["genel"][0]["text"] == "selam @finans"
    assert [peer["name"] for peer in body["peers"]] == ["Barış Can Daşcı"]


def test_same_account_is_one_person_until_the_last_tab_closes(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "kurucu")
    monkeypatch.setenv("ADMIN_PASSWORD", "gizli-sifre")
    monkeypatch.setenv("TEAM_INVITE_CODE", "BCD-2026")
    reset_hub()
    employee = TestClient(create_app(Orchestrator()))
    founder = TestClient(create_app(Orchestrator()))
    try:
        created = employee.post(
            "/api/auth/register",
            json={
                "invite_code": "BCD-2026",
                "name": "Deniz Yılmaz",
                "title": "Tasarım",
                "username": "deniz",
                "password": "calisan-sifre",
            },
        )
        assert created.status_code == 200
        token = base64.b64encode(b"kurucu:gizli-sifre").decode()
        with founder.websocket_connect("/ws/office", headers={"Authorization": "Basic " + token}) as watcher:
            watcher.send_json({"type": "hello", "name": "Barış Can Daşcı", "title": "Kurucu", "status": "online"})
            watch = watcher.receive_json()
            assert watch["type"] == "welcome"
            with employee.websocket_connect("/ws/office") as first:
                first.send_json({"type": "hello", "name": "Deniz Yılmaz", "title": "Tasarım", "status": "online"})
                welcome = first.receive_json()
                joined = watcher.receive_json()
                assert joined["type"] == "peer"
                assert joined["peer"]["userId"] == "deniz"
                assert joined["peer"]["id"] == welcome["self"]["id"]
                with employee.websocket_connect("/ws/office") as second:
                    second.send_json({"type": "hello", "name": "Deniz Yılmaz", "title": "Tasarım", "status": "online"})
                    again = second.receive_json()
                    assert again["self"]["id"] == welcome["self"]["id"]
                    assert again["self"]["userId"] == "deniz"
                    assert [peer["id"] for peer in again["peers"]] == [watch["self"]["id"]]
                    second.send_json({"type": "pose", "x": 1, "z": 1, "yaw": 0.2, "sitting": False, "speaking": False})
                    assert second.receive_json()["type"] == "pose"
                    seen = watcher.receive_json()
                    assert seen["type"] == "pose"
                    assert seen["id"] == welcome["self"]["id"]
                first.send_json({"type": "pose", "x": 1.2, "z": 1, "yaw": 0.2, "sitting": False, "speaking": False})
                stayed = watcher.receive_json()
                assert stayed["type"] == "pose"
                assert stayed["id"] == welcome["self"]["id"]
            left = watcher.receive_json()
            assert left == {"type": "peer-left", "id": welcome["self"]["id"]}
    finally:
        employee.close()
        founder.close()


def test_youtube_sync_and_walk_update_every_viewer():
    with _client() as client:
        with client.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Barış Can Daşcı", "title": "Kurucu", "status": "online"})
            first.receive_json()
            with client.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım"})
                first.receive_json()
                second.receive_json()
                second.send_json({"type": "pose", "x": 1.25, "z": -1, "yaw": 0.4, "state": "walk", "sitting": False})
                moved = first.receive_json()
                second.receive_json()
                assert moved["type"] == "pose"
                assert moved["state"] == "walk"
                assert moved["x"] == 1.25
                assert moved["z"] == -1
                second.send_json({"type": "youtube", "video_id": "jNQXAC9IVRw", "playing": True, "timestamp": 4})
                synced = first.receive_json()
                second.receive_json()
                assert synced["type"] == "screen_media"
                assert synced["mode"] == "youtube"
                assert "youtube.com" in synced["url"]
                assert synced["video_id"] == "jNQXAC9IVRw"
                assert synced["playing"] is True
                assert synced["timestamp"] == 4
                with client.websocket_connect("/ws/office") as third:
                    third.send_json({"type": "hello", "name": "Ece", "title": "Satış"})
                    late = third.receive_json()
                    assert late["office_screen_state"]["mode"] == "youtube"
                    assert late["office_screen_state"]["video_id"] == "jNQXAC9IVRw"
                    assert late["media"]["video_id"] == "jNQXAC9IVRw"
                    assert late["media"]["playing"] is True
                    assert late["media"]["timestamp"] >= 4
                    assert first.receive_json()["type"] == "peer"
                assert first.receive_json()["type"] == "peer-left"
                second.send_json({"type": "media", "mode": "board", "youtubeId": ""})
                closed = first.receive_json()
                assert closed["type"] == "media"
                assert closed["mode"] == "board"
                assert closed["playing"] is False


def test_screen_media_reaches_everyone_and_a_late_arrival():
    with _client() as client:
        with client.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Barış Can Daşcı", "title": "Kurucu", "status": "online"})
            first.receive_json()
            with client.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım"})
                first.receive_json()
                second.receive_json()
                second.send_json({
                    "action": "screen_media",
                    "mode": "youtube",
                    "video_id": "jNQXAC9IVRw",
                    "url": "https://www.youtube.com/watch?v=jNQXAC9IVRw",
                    "title": "Me at the zoo",
                })
                synced = first.receive_json()
                second.receive_json()
                assert synced["type"] == "screen_media"
                assert synced["mode"] == "youtube"
                assert synced["video_id"] == "jNQXAC9IVRw"
                assert synced["url"] == "https://www.youtube.com/watch?v=jNQXAC9IVRw"
                assert synced["title"] == "Me at the zoo"
                with client.websocket_connect("/ws/office") as third:
                    third.send_json({"type": "hello", "name": "Ece", "title": "Satış"})
                    late = third.receive_json()
                    assert late["media"]["mode"] == "youtube"
                    assert late["media"]["video_id"] == "jNQXAC9IVRw"
                    assert late["media"]["title"] == "Me at the zoo"
                    assert late["media"]["playing"] is True
                    assert first.receive_json()["type"] == "peer"
                assert first.receive_json()["type"] == "peer-left"
                second.send_json({"type": "media_update", "mode": "youtube", "video_id": "abcdefghijk", "url": "https://www.youtube.com/watch?v=abcdefghijk"})
                updated = first.receive_json()
                second.receive_json()
                assert updated["type"] == "screen_media"
                assert updated["mode"] == "youtube"
                assert updated["video_id"] == "abcdefghijk"
                assert updated["url"] == "https://www.youtube.com/watch?v=abcdefghijk"
                second.send_json({"action": "screen_media", "mode": "default"})
                closed = first.receive_json()
                assert closed["action"] == "screen_media"
                assert closed["mode"] == "default"
                with client.websocket_connect("/ws/office") as fourth:
                    fourth.send_json({"type": "hello", "name": "Kerem", "title": "Yazılım"})
                    again = fourth.receive_json()
                    assert again["media"]["mode"] == "board"
                    assert again["media"]["playing"] is False
                    assert first.receive_json()["type"] == "peer"


def test_two_users_and_http_fallback_deliver_screen_media():
    with _client() as room, _client() as http:
        with room.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Barış Can Daşcı", "title": "Kurucu", "status": "online"})
            first.receive_json()
            with room.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım"})
                first.receive_json()
                welcome = second.receive_json()
                assert welcome["office_screen_state"]["mode"] == "board"
                first.send_json({
                    "type": "screen_media",
                    "mode": "youtube",
                    "video_id": "jNQXAC9IVRw",
                    "url": "https://www.youtube.com/watch?v=jNQXAC9IVRw",
                })
                echoed = first.receive_json()
                delivered = second.receive_json()
                assert echoed["type"] == "screen_media"
                assert delivered["type"] == "screen_media"
                assert delivered["mode"] == "youtube"
                assert delivered["video_id"] == "jNQXAC9IVRw"
                assert delivered["url"] == "https://www.youtube.com/watch?v=jNQXAC9IVRw"
                first.send_json({"type": "ping", "t": 12345})
                sync = first.receive_json()
                assert sync["type"] == "screen_sync"
                assert sync.get("t") == 12345
                assert sync["office_screen_state"]["video_id"] == "jNQXAC9IVRw"
                posted = http.post("/api/office/screen", json={
                    "type": "screen_media",
                    "mode": "youtube",
                    "video_id": "abcdefghijk",
                    "url": "https://www.youtube.com/watch?v=abcdefghijk",
                })
                assert posted.status_code == 200
                assert posted.json()["office_screen_state"]["video_id"] == "abcdefghijk"
                pushed = second.receive_json()
                first.receive_json()
                assert pushed["type"] == "screen_media"
                assert pushed["video_id"] == "abcdefghijk"


def test_blank_name_is_rejected():
    with _client() as client:
        with client.websocket_connect("/ws/office") as socket:
            socket.send_json({"type": "hello", "name": "   "})
            assert socket.receive_json()["type"] == "error"


def test_office_socket_uses_the_same_admin_gate(monkeypatch):
    monkeypatch.setenv("ADMIN_USERNAME", "baris")
    monkeypatch.setenv("ADMIN_PASSWORD", "test-password")
    with _client() as client:
        with pytest.raises(WebSocketDisconnect):
            with client.websocket_connect("/ws/office") as socket:
                socket.receive_json()
        token = base64.b64encode(b"baris:test-password").decode()
        with client.websocket_connect("/ws/office", headers={"Authorization": "Basic " + token}) as socket:
            socket.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım"})
            assert socket.receive_json()["type"] == "welcome"


def test_voice_state_reaches_every_participant_and_leaves_on_disconnect():
    with _client() as client:
        with client.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Ada", "title": "Ar-Ge", "status": "online"})
            ada = first.receive_json()["self"]
            with client.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım", "status": "online"})
                welcome = second.receive_json()
                assert first.receive_json()["type"] == "peer"
                second.send_json({"type": "voice", "voice": True, "muted": True, "deaf": False, "speaking": False})
                joined = first.receive_json()
                assert joined["type"] == "peer"
                assert joined["peer"]["voice"] is True
                assert joined["peer"]["muted"] is True
                assert joined["peer"]["deaf"] is False
                assert second.receive_json()["peer"]["voice"] is True
                second.send_json({"type": "voice", "voice": True, "muted": False, "deaf": True, "speaking": True})
                update = first.receive_json()["peer"]
                assert (update["muted"], update["deaf"], update["speaking"]) == (False, True, True)
                second.receive_json()
                first.send_json({"type": "voice", "voice": True})
                assert first.receive_json()["peer"]["id"] == ada["id"]
                listed = second.receive_json()["peer"]
                assert listed["voice"] is True and listed["deaf"] is False
                second.send_json({"type": "voice", "voice": False, "speaking": True})
                off = first.receive_json()["peer"]
                assert off["voice"] is False and off["speaking"] is False
                second.receive_json()
            left = first.receive_json()
            assert left == {"type": "peer-left", "id": welcome["self"]["id"]}


def test_failed_send_drops_the_ghost_and_tells_the_room():
    import asyncio

    from api.presence import PresenceHub

    class Live:
        def __init__(self):
            self.sent = []

        async def send_json(self, event):
            self.sent.append(event)

    class Dead:
        async def send_json(self, event):
            raise RuntimeError("kapandı")

    hub = PresenceHub()
    alive_id, alive_conn, _ = hub.admit({"type": "hello", "name": "Ada"})
    ghost_id, ghost_conn, _ = hub.admit({"type": "hello", "name": "Deniz"})
    live = Live()
    hub.attach(alive_conn, alive_id, live)
    hub.attach(ghost_conn, ghost_id, Dead())
    asyncio.run(hub.broadcast({"type": "ping"}))
    assert ghost_id not in hub.peers
    assert {"type": "peer-left", "id": ghost_id} in live.sent


def test_youtube_screen_survives_a_restart():
    from api.presence import PresenceHub, flush_writes

    hub = PresenceHub()
    peer_id, _, _ = hub.admit({"type": "hello", "name": "Ada"})
    hub.apply(peer_id, {"type": "youtube", "mode": "youtube", "video_id": "jNQXAC9IVRw", "timestamp": 30})
    hub.apply(peer_id, {"type": "screen_control", "action": "pause", "current_time": 42})
    flush_writes()
    restarted = PresenceHub()
    restarted.load_persisted()
    view = restarted.media_view()
    assert view["mode"] == "youtube"
    assert view["video_id"] == "jNQXAC9IVRw"
    assert view["is_playing"] is False
    assert int(view["position_sec"]) == 42


def test_typing_reaches_others_only_and_peers_carry_their_role():
    with _client() as client:
        with client.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Ada", "title": "Ar-Ge", "status": "online"})
            welcome = first.receive_json()
            assert welcome["self"]["role"] == ""
            with client.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım", "status": "online"})
                second.receive_json()
                joined = first.receive_json()
                assert joined["type"] == "peer" and "role" in joined["peer"]
                second.send_json({"type": "typing", "channel": "genel", "typing": True})
                second.send_json({"type": "typing", "channel": "yok", "typing": True})
                second.send_json({"type": "chat", "channel": "genel", "text": "selam"})
                typing = first.receive_json()
                assert typing == {"type": "typing", "channel": "genel", "id": joined["peer"]["id"], "name": "Deniz", "typing": True}
                chat = first.receive_json()
                assert chat["type"] == "chat"
                echo = second.receive_json()
                assert echo["type"] == "chat", "yazan kişiye kendi 'yazıyor' sinyali dönmemeli"
