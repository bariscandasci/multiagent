"""Yılbaşı teması: tema listesi, hesapta saklama, arayüz kar katmanı ve 3D dekor dosyaları."""

from pathlib import Path

from fastapi.testclient import TestClient

from api.app import create_app
from memory.session import Orchestrator

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "static"


def test_theme_is_offered_with_the_requested_palette_and_decor():
    settings = (STATIC / "appsettings.js").read_text(encoding="utf-8")
    assert 'id: "new-year", name: "Yılbaşı"' in settings
    for color in ("#0B1614", "#10211E", "#162B27", "#DC2626", "#F59E0B", "rgba(245,197,66,0.22)"):
        assert color in settings
    css = (STATIC / "style.css").read_text(encoding="utf-8")
    assert 'html[data-theme="new-year"]' in css
    for token in ("#f8fafc", "#cbd5e1", "245, 197, 66, 0.22", "::after", "#snow-overlay"):
        assert token in css
    index = (STATIC / "index.html").read_text(encoding="utf-8")
    assert 'data-theme-cat="seasonal"' in index
    assert "/static/modules/snow.js" in index


def test_snow_overlay_is_light_and_never_blocks_clicks():
    snow = (STATIC / "modules" / "snow.js").read_text(encoding="utf-8")
    assert "low: 18" in snow and "high: 52" in snow
    assert 'dataset.theme === "new-year"' in snow
    css = (STATIC / "style.css").read_text(encoding="utf-8")
    assert "#snow-overlay { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none;" in css


def test_3d_decor_is_procedural_and_cleaned_up_with_the_theme():
    module = (STATIC / "modules" / "newyear3d.js").read_text(encoding="utf-8")
    for name in ("makeGift", "makeGiftCluster", "makeTree", "makeSnow", "THREE.Points", "emissive", "ExtrudeGeometry", "disposeShared"):
        assert name in module
    office = (STATIC / "office.js").read_text(encoding="utf-8")
    for name in ("festiveSync", "festiveClear", "festiveBuild", "festiveFree", "festiveTint", "festive: true"):
        assert name in office
    assert '"new-year"' in office


def test_theme_survives_in_the_account_preferences():
    with TestClient(create_app(Orchestrator())) as client:
        assert client.post(
            "/api/auth/register",
            json={"invite_code": "BCD-2026", "name": "Kar", "title": "Ekip", "username": "kar", "password": "uzun-sifre-1"},
        ).status_code in (200, 201)
        saved = client.put("/api/account/prefs", json={"theme": "new-year"})
        assert saved.status_code == 200
        assert saved.json()["theme"] == "new-year"
        assert client.get("/api/account/prefs").json()["theme"] == "new-year"
