"""Depo kodundan çıkarılan iş özeti."""

from tools.github_repo import enrich_record, select_source_paths
from tools.github_tools import save_project
from api.app import create_app
from fastapi.testclient import TestClient
from memory.session import Orchestrator


ANKARAS_TREE = [
    ".claude/launch.json",
    "Code.gs",
    "app.js",
    "assets/tepe-logo.png",
    "candidates.js",
    "data.js",
    "dolmus_lines.json",
    "index.html",
    "live_bus.js",
    "server.py",
    "transit_network.json",
    "transit_network_geometry.json",
]


def test_entry_files_come_before_data_and_images():
    chosen = select_source_paths(ANKARAS_TREE)
    assert chosen == ["server.py", "app.js", "index.html", "candidates.js", "Code.gs"]


def test_enrich_stays_offline_without_a_key(monkeypatch):
    def explode(record):
        del record
        raise AssertionError("kaynak okunmamalı")

    monkeypatch.setattr("tools.github_repo.collect_sources", explode)
    record = {"owner": "bariscandasci", "repo": "ankaras", "tree": ANKARAS_TREE}
    assert enrich_record(record) == record


def test_saved_summary_replaces_the_empty_card(monkeypatch):
    monkeypatch.setattr(
        "tools.github_repo.get_settings",
        lambda: type("Settings", (), {"configured": True})(),
    )
    monkeypatch.setattr("tools.github_repo.collect_sources", lambda record: "canlı hat kodu")
    monkeypatch.setattr(
        "tools.github_repo.ask_model",
        lambda text: {
            "aciklama": "Ankara dolmuş hatlarını canlı izler.",
            "is_ozeti": "Yolcu, hattın nereden geçtiğini haritada görür.",
            "hedef_kitle": "Toplu taşıma yolcusu",
            "temel_ozellikler": ["Canlı hat geometrisi"],
            "ticari_konumlandirma": "Haritalama paketi",
        },
    )
    record = enrich_record(
        {
            "company": "BCD TECHNOLOGIES",
            "owner": "bariscandasci",
            "repo": "ankaras",
            "slug": "bariscandasci__ankaras",
            "url": "https://github.com/bariscandasci/ankaras",
            "description": "",
            "default_branch": "main",
            "tree": ANKARAS_TREE,
            "fetched_at": "2026-11-17T00:00:00+00:00",
        }
    )
    save_project(record)
    with TestClient(create_app(Orchestrator())) as client:
        listing = client.get("/api/projects")
    row = listing.json()[0]
    assert row["aciklama"] == "Ankara dolmuş hatlarını canlı izler."
    assert row["description"] == "Yolcu, hattın nereden geçtiğini haritada görür."
    assert row["is_ozeti"].startswith("Yolcu")
