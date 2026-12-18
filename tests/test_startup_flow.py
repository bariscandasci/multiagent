from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _read(*parts: str) -> str:
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


def test_boot_splash_does_not_miss_an_early_community_event():
    # communities.js olayı settings.js yüklenmeden yayınlayabilir; bayrak olmadan perde 4 sn takılıyordu.
    assert "window.__bcdCommunityReady = true" in _read("static", "communities.js")
    settings = _read("static", "settings.js")
    assert "if (window.__bcdCommunityReady) once();" in settings
    assert "window.setTimeout(once, 2500)" in settings


def test_offline_page_return_is_not_hijacked_into_a_popup():
    main = _read("desktop-app", "main.js")
    assert "next.origin === appOrigin()" in main
    assert "!/^https?:$/.test(cur.protocol)" in main
    offline = _read("desktop-app", "offline.html")
    assert "navigating = true" in offline


def test_main_window_is_prewarmed_without_touching_the_updater_flag():
    main = _read("desktop-app", "main.js")
    assert "createWindow({ reveal: false, prewarm: true })" in main
    assert "if (!opts.prewarm) {" in main
    prewarm = main[main.index("createWindow({ reveal: false, prewarm: true })") - 400 : main.index("createWindow({ reveal: false, prewarm: true })")]
    assert "launched = true" not in prewarm


def test_own_server_is_never_opened_in_the_system_browser():
    main = _read("desktop-app", "main.js")
    body = main[main.index("function openUrlSafely") : main.index("const BCD_TV_UA")]
    assert body.index("appOrigin()") < body.index("shell.openExternal")
    assert "externalOpenedAt" in body
