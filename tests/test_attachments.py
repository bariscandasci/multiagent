"""Sohbet ekleri: yükleme doğrulaması, mesaja iliştirme ve indirme."""

import base64

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


def _client() -> TestClient:
    return TestClient(create_app(Orchestrator()))


def test_image_upload_attach_and_download():
    with _client() as client:
        uploaded = client.post("/api/attachments", files={"file": ("ekran görüntüsü.png", PNG, "image/png")})
        assert uploaded.status_code == 200
        body = uploaded.json()
        assert body["kind"] == "image" and body["mime"] == "image/png" and body["size"] == len(PNG)
        assert body["url"] == "/api/attachments/" + body["id"]
        assert "key" not in body
        with client.websocket_connect("/ws/office") as socket:
            socket.send_json({"type": "hello", "name": "Ada", "title": "Ar-Ge", "status": "online"})
            socket.receive_json()
            socket.send_json({"type": "chat", "channel": "genel", "text": "", "attachments": [body["id"], "att-yok"]})
            message = socket.receive_json()
        assert message["type"] == "chat"
        assert message["text"] == ""
        assert [item["id"] for item in message["attachments"]] == [body["id"]]
        served = client.get(body["url"])
        assert served.status_code == 200
        assert served.content == PNG
        assert served.headers["content-type"] == "image/png"
        assert served.headers["content-disposition"].startswith("inline")
        assert served.headers["x-content-type-options"] == "nosniff"
        download = client.get(body["url"] + "?download=1")
        assert download.headers["content-disposition"].startswith("attachment")
        assert client.get("/api/attachments/att-000000000000000000000000").status_code == 404
        assert client.get("/api/attachments/../../etc/passwd").status_code == 404


def test_upload_rejects_wrong_type_spoofed_content_and_size():
    with _client() as client:
        exe = client.post("/api/attachments", files={"file": ("kur.exe", b"MZ\x90\x00", "application/octet-stream")})
        spoof = client.post("/api/attachments", files={"file": ("resim.png", b"<script>alert(1)</script>", "image/png")})
        large = client.post("/api/attachments", files={"file": ("buyuk.txt", b"a" * (10 * 1024 * 1024 + 1), "text/plain")})
        pdf = client.post("/api/attachments", files={"file": ("rapor.pdf", b"%PDF-1.7\n...", "application/pdf")})
    assert exe.status_code == 422
    assert spoof.status_code == 422
    assert large.status_code == 413
    assert pdf.status_code == 200 and pdf.json()["kind"] == "file"


def test_cannot_attach_someone_elses_upload():
    from tools.attachments import save_attachment

    record = save_attachment("gizli.pdf", b"%PDF-1.4 gizli", uploader="baskasi")
    with _client() as client:
        with client.websocket_connect("/ws/office") as socket:
            socket.send_json({"type": "hello", "name": "Ada", "title": "Ar-Ge", "status": "online"})
            socket.receive_json()
            socket.send_json({"type": "chat", "channel": "genel", "text": "bak", "attachments": [record["id"]]})
            message = socket.receive_json()
    assert "attachments" not in message


def test_attachments_survive_in_channel_history():
    from api.db import load_messages, save_message

    save_message({"channel": "genel", "id": "p1", "name": "Ada", "text": "", "mentions": [], "agent": False, "at": "",
                  "attachments": [{"id": "att-" + "a" * 24, "name": "x.png", "size": 1, "mime": "image/png", "kind": "image", "url": "/api/attachments/att-" + "a" * 24}]})
    history = load_messages()["genel"]
    assert history[-1]["attachments"][0]["name"] == "x.png"


def test_small_image_survives_without_local_blob(tmp_path, monkeypatch):
    """Profil fotoğrafı meta belgesine gömülür; disk silinse bile /api/attachments okunur."""
    import tools.attachments as attachments

    monkeypatch.setattr(attachments, "META_DIR", tmp_path / "ekler")
    monkeypatch.setattr(attachments, "BLOB_DIR", tmp_path / "ekler" / "dosyalar")
    monkeypatch.setattr(attachments, "_recent", {})
    monkeypatch.setattr(attachments, "_supabase", lambda: None)
    record = attachments.save_attachment("avatar.png", PNG, uploader="ada")
    assert record.get("inline")
    blob_path = attachments.BLOB_DIR / record["key"]
    assert blob_path.is_file()
    blob_path.unlink()
    restored = attachments.load_attachment(record["id"])
    assert attachments.read_blob(restored) == PNG
    with _client() as client:
        served = client.get("/api/attachments/" + record["id"])
    assert served.status_code == 200
    assert served.content == PNG
