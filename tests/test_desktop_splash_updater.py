"""Splash Updater yapılandırması: boyut, timeout, autoUpdater ve durum metinleri."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAIN = (ROOT / "desktop-app" / "main.js").read_text(encoding="utf-8")
SPLASH = (ROOT / "desktop-app" / "splash.html").read_text(encoding="utf-8")
PKG = (ROOT / "desktop-app" / "package.json").read_text(encoding="utf-8")
PRELOAD = (ROOT / "desktop-app" / "splash-preload.js").read_text(encoding="utf-8")


def test_splash_window_is_300x360_frameless_dark():
    assert "width: 300" in MAIN
    assert "height: 360" in MAIN
    assert "frame: false" in MAIN
    assert "transparent: true" in MAIN
    assert "#1e1f22" in SPLASH
    assert "border-radius: 16px" in SPLASH


def test_splash_status_copy_and_purple_progress():
    assert "Güncellemeler kontrol ediliyor..." in SPLASH
    assert "Yeni güncelleme indiriliyor" in SPLASH
    assert "Güncelleme kuruluyor, yeniden başlatılıyor..." in SPLASH
    assert "Uygulama başlatılıyor..." in SPLASH
    assert "#5865f2" in SPLASH
    assert "role=\"progressbar\"" in SPLASH


def test_autoupdater_flow_wired():
    assert "autoUpdater.autoDownload = true" in MAIN
    assert "autoUpdater.autoInstallOnAppQuit = true" in MAIN
    assert "autoUpdater.checkForUpdates()" in MAIN
    assert 'on("checking-for-update"' in MAIN
    assert 'on("update-available"' in MAIN
    assert 'on("download-progress"' in MAIN
    assert 'on("update-downloaded"' in MAIN
    assert 'on("update-not-available"' in MAIN
    assert "quitAndInstall(true, true)" in MAIN
    assert "CHECK_TIMEOUT_MS = 5000" in MAIN
    assert "SPLASH_DEV_MS = 1200" in MAIN
    assert "!app.isPackaged" in MAIN
    assert "electron-updater" in PKG
    assert "splash:status" in PRELOAD
    assert "bcdSplash" in PRELOAD


def test_splash_assets_packaged():
    assert '"splash.html"' in PKG
    assert '"splash-preload.js"' in PKG
    assert (ROOT / "desktop-app" / "splash.html").is_file()
    assert (ROOT / "desktop-app" / "splash-preload.js").is_file()
