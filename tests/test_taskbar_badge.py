"""Görev çubuğu simgesi: okunmamış rozeti + yanıp sönme + iki ayrı ayar anahtarı."""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def read(*parts):
    return ROOT.joinpath(*parts).read_text(encoding="utf-8")


def test_main_process_applies_overlay_and_flash():
    main = read("desktop-app", "main.js")
    assert "setOverlayIcon" in main and "flashFrame(true)" in main and "flashFrame(false)" in main
    assert 'ipcMain.on("desktop:set-unread"' in main and 'ipcMain.on("desktop:flash"' in main
    # Yalnız ana pencereden gelen mesajlar işlenir; odaklanınca durur; ayarlar kalıcı.
    assert "fromMainWindow(event)" in main
    assert 'mainWindow.on("focus", stopTaskbarFlash)' in main
    assert "taskbarFlash" in main and "taskbarBadge" in main and "writeSettings" in main


def test_toggles_default_on_and_independent():
    main = read("desktop-app", "main.js")
    assert 'readSettings().taskbarFlash !== false' in main
    assert 'readSettings().taskbarBadge !== false' in main
    html = read("static", "index.html")
    assert 'id="notify-taskbar-flash"' in html and 'id="notify-taskbar-badge"' in html


def test_preload_exposes_taskbar_api():
    preload = read("desktop-app", "main-preload.js")
    for name in ("setUnread", "flashTaskbar", "getTaskbarPrefs", "setTaskbarPref"):
        assert name in preload


def test_single_unread_source_feeds_badge():
    collab = read("static", "collab.js")
    social = read("static", "social.js")
    assert "total()" in collab and "window.bcdUnread.total()" in collab
    assert "window.bcdDmUnread" in social
    assert '"99+"' in collab


def test_main_process_behaviour_with_stubbed_electron():
    """Ana süreç kodunu (rozet, yanıp sönme, iki anahtar) sahte pencereyle çalıştırır."""
    import shutil
    import subprocess

    import pytest

    node = shutil.which("node")
    if not node:
        pytest.skip("node yok")
    result = subprocess.run([node, str(ROOT / "tests" / "js" / "taskbar_main.test.js")], capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout + result.stderr
