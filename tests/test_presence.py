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
        page = client.get("/")
        script = client.get("/collab.js")
        channels = client.get("/api/channels")
    assert page.status_code == 200
    assert 'id="employee-form"' in page.text
    assert 'id="nav-genel"' in page.text
    assert 'id="nav-projeler"' in page.text
    assert "Genel Toplantı Odası" in page.text
    assert ">3D Oda</button>" in page.text
    assert 'src="/collab.js"' in page.text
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
                second.send_json({"type": "pose", "x": 99, "z": -2.5, "yaw": 0.4, "sitting": True, "speaking": True})
                pose = first.receive_json()
                own_pose = second.receive_json()
                assert pose["type"] == "pose"
                assert pose["x"] == 5.55
                assert pose["z"] == -2.5
                assert pose["sitting"] is True
                assert own_pose["speaking"] is True

                second.send_json({"type": "media", "mode": "youtube", "youtubeId": "jNQXAC9IVRw"})
                media = first.receive_json()
                second.receive_json()
                assert media["mode"] == "youtube"
                assert media["youtubeId"] == "jNQXAC9IVRw"

                second.send_json({"type": "signal", "to": welcome["self"]["id"], "data": {"sdp": {"type": "offer", "sdp": "v=0"}}})
                signal = first.receive_json()
                assert signal["type"] == "signal"
                assert signal["from"] == second_welcome["self"]["id"]

            left = first.receive_json()
            board = first.receive_json()
            assert left == {"type": "peer-left", "id": second_welcome["self"]["id"]}
            assert board["type"] == "media"
            assert board["mode"] == "board"
            listing = client.get("/api/channels")
    body = listing.json()
    assert body["channels"]["genel"][0]["text"] == "selam @finans"
    assert [peer["name"] for peer in body["peers"]] == ["Barış Can Daşcı"]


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
