"""Armut koltuk + kontrolcü: varlıklar, sahne bağlantısı ve oturma durumunun diğer oyunculara yayını."""

from pathlib import Path

from fastapi.testclient import TestClient

from api.app import create_app
from api.presence import reset_hub
from memory.session import Orchestrator

ROOT = Path(__file__).resolve().parents[1]


def _client() -> TestClient:
    reset_hub()
    return TestClient(create_app(Orchestrator()))


def test_models_are_draco_glb_and_wired_into_the_game_room():
    for name in ("beanbag.glb", "controller.glb"):
        data = (ROOT / "static" / "models" / "furniture" / name).read_bytes()
        assert data[:4] == b"glTF"
        assert b"KHR_draco_mesh_compression" in data
    module = (ROOT / "static" / "modules" / "beanbag.js").read_text(encoding="utf-8")
    assert "DRACOLoader" in module and "stripCameraAndLights" in module and "Box3" in module
    office = (ROOT / "static" / "office.js").read_text(encoding="utf-8")
    assert "buildBeanbags" in office and "updateLoungeColliders" in office and "ownLoungeSeat" in office
    index = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    assert "/office.js?v=20261209-8" in index


def test_lounge_pose_reaches_other_players_only_while_sitting():
    with _client() as client:
        with client.websocket_connect("/ws/office") as first:
            first.send_json({"type": "hello", "name": "Barış", "title": "Kurucu"})
            first.receive_json()
            with client.websocket_connect("/ws/office") as second:
                second.send_json({"type": "hello", "name": "Deniz", "title": "Tasarım"})
                first.receive_json()
                second.receive_json()
                sit = {"type": "pose", "x": 1.35, "z": 5.65, "yaw": 0, "state": "sit", "sitting": True, "lounge": True, "roomId": "game"}
                second.send_json(sit)
                seen = first.receive_json()
                second.receive_json()
                assert seen["sitting"] is True and seen["lounge"] is True
                # Ayağa kalkınca (lounge bayrağı yanlışlıkla true kalsa bile) elindeki kontrolcü gider.
                second.send_json({**sit, "state": "stand", "sitting": False})
                stood = first.receive_json()
                second.receive_json()
                assert stood["sitting"] is False and stood["lounge"] is False
