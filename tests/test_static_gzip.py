"""Sayfa ve statik varlıklar gzip'lenir; API, indirme ve Range istekleri etkilenmez."""

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator


def _client() -> TestClient:
    return TestClient(create_app(Orchestrator()))


def test_assets_and_pages_are_gzipped_and_decode_identically():
    client = _client()
    for path in ("/style.css", "/office.js", "/app", "/"):
        plain = client.get(path, headers={"Accept-Encoding": "identity"})
        packed = client.get(path, headers={"Accept-Encoding": "gzip"})
        assert plain.status_code == packed.status_code == 200
        assert "content-encoding" not in plain.headers
        assert packed.headers["content-encoding"] == "gzip", path
        assert "accept-encoding" in packed.headers["vary"].lower()
        assert packed.content == plain.content


def test_gzip_is_skipped_for_api_downloads_ranges_and_tiny_bodies():
    client = _client()
    gzip = {"Accept-Encoding": "gzip"}
    assert "content-encoding" not in client.get("/api/health", headers=gzip).headers
    assert "content-encoding" not in client.get("/download/windows", headers={**gzip, "Range": "bytes=0-9"}).headers
    ranged = client.get("/style.css", headers={**gzip, "Range": "bytes=0-99"})
    assert ranged.status_code == 206 and "content-encoding" not in ranged.headers and len(ranged.content) == 100
    assert "content-encoding" not in client.get("/favicon.ico", headers=gzip).headers
