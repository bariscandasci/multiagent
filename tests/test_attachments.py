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


def test_upload_rejects_spoofed_content_and_size_but_accepts_every_file_type():
    with _client() as client:
        spoof = client.post("/api/attachments", files={"file": ("resim.png", b"<script>alert(1)</script>", "image/png")})
        large = client.post("/api/attachments", files={"file": ("buyuk.txt", b"a" * (10 * 1024 * 1024 + 1), "text/plain")})
        pdf = client.post("/api/attachments", files={"file": ("rapor.pdf", b"%PDF-1.7\n...", "application/pdf")})
        odd = {}
        for name in ("kur.exe", "paket.rar", "arsiv.7z", "model.glb", "betik.py", "kod.ts", "veri.json", "muzik.mp3", "uzantisiz", "sayfa.html", "cizim.svg"):
            odd[name] = client.post("/api/attachments", files={"file": (name, b"\x01\x02binary\x00data", "application/octet-stream")})
    assert spoof.status_code == 422
    assert large.status_code == 413
    assert pdf.status_code == 200 and pdf.json()["kind"] == "file"
    for name, response in odd.items():
        assert response.status_code == 200, name
        assert response.json()["kind"] == "file"
        assert response.json()["name"] == name


def test_unknown_types_are_never_served_inline_and_video_gets_ranges():
    with _client() as client:
        html = client.post("/api/attachments", files={"file": ("sayfa.html", b"<script>alert(1)</script>", "text/html")}).json()
        served = client.get(html["url"])
        video = client.post("/api/attachments", files={"file": ("klip.mp4", b"0123456789abcdef", "video/mp4")}).json()
        whole = client.get(video["url"])
        part = client.get(video["url"], headers={"range": "bytes=2-5"})
        past = client.get(video["url"], headers={"range": "bytes=99-"})
    assert html["kind"] == "file"
    assert served.headers["content-disposition"].startswith("attachment")
    assert served.headers["content-type"].startswith("application/octet-stream")
    assert video["kind"] == "video" and whole.headers["content-disposition"].startswith("inline")
    assert part.status_code == 206 and part.content == b"2345" and part.headers["content-range"] == "bytes 2-5/16"
    assert past.status_code == 416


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
