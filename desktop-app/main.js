const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, session, desktopCapturer, shell } = require("electron");
const fs = require("fs");
const path = require("path");

// Sunucu adresi: BCD_SERVER_URL / NEXT_PUBLIC_SERVER_URL (ör. bulut adresi) veya eski BCD_OFFICE_URL.
const SERVER_URL = (process.env.BCD_SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL || "").trim().replace(/\/+$/, "");
// Varsayılan: 7/24 açık bulut sunucusu (Railway).
const DEFAULT_SERVER_URL = "https://web-production-a8fb4588.up.railway.app";
const START_URL = process.env.BCD_OFFICE_URL || (SERVER_URL || DEFAULT_SERVER_URL) + "/giris";
// Masaüstü kabuğunun güncellemeleri (latest.yml + kurulum dosyası) bu adresten okunur.
// Varsayılan: ofis sunucusunun /updates/ yolu. Başka bir sunucu için BCD_UPDATE_URL tanımlanabilir.
const UPDATE_URL = process.env.BCD_UPDATE_URL || new URL("/updates/", START_URL).toString();
const MEDIA_PERMISSIONS = new Set(["media", "display-capture", "audioCapture", "videoCapture", "mediaKeySystem"]);
const SPLASH_MIN_MS = 900;
const CHECK_TIMEOUT_MS = 3500;
const DOWNLOAD_STALL_MS = 20000;

Menu.setApplicationMenu(null);
// Windows bildirimlerinin (toast) uygulama adıyla görünmesi için.
if (process.platform === "win32") app.setAppUserModelId("com.bcdtechnologies.ofis");

let splash = null;
let mainWindow = null;
let launched = false;
let tray = null;
let quitting = false;

// ---- Sistem tepsisi: X ile pencere gizlenir, uygulama tepside çalışmaya devam eder ----
const SETTINGS_FILE = () => path.join(app.getPath("userData"), "desktop-settings.json");

function readSettings() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE(), "utf8")) || {};
  } catch (error) {
    return {};
  }
}

function writeSettings(change) {
  const next = Object.assign(readSettings(), change);
  try {
    fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(next));
  } catch (error) {
    /* ayar kaydedilemedi; varsayılan kullanılır */
  }
  return next;
}

function closeToTray() {
  return readSettings().closeToTray !== false;
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    if (launched) createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return;
  const image = nativeImage.createFromPath(path.join(__dirname, "icon.ico"));
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  tray.setToolTip("BCD TECHNOLOGIES");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Uygulamayı Aç", click: showMain },
    { type: "separator" },
    { label: "Tamamen Çıkış Yap", click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on("click", showMain);
  tray.on("double-click", showMain);
}

ipcMain.on("desktop:show", showMain);
ipcMain.on("desktop:close-to-tray", (_event, enabled) => writeSettings({ closeToTray: Boolean(enabled) }));
ipcMain.handle("desktop:get-close-to-tray", () => closeToTray());
app.on("before-quit", () => { quitting = true; });

// 3D odada birinci şahıs bakış için imleç kilidi (pointerLock) de izinlidir.
// Bildirimler (yeni mesaj) ve 3D odada birinci şahıs bakış için imleç kilidi de açıkça izinli.
const ALLOWED_PERMISSIONS = new Set([...MEDIA_PERMISSIONS, "pointerLock", "fullscreen", "notifications"]);

function allowMedia(_webContents, permission) {
  return ALLOWED_PERMISSIONS.has(permission);
}

function createSplash() {
  splash = new BrowserWindow({
    width: 420,
    height: 300,
    frame: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    center: true,
    backgroundColor: "#0b0b0d",
    icon: path.join(__dirname, "icon.ico"),
    title: "BCD Ofis",
    webPreferences: {
      preload: path.join(__dirname, "splash-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  splash.once("ready-to-show", () => splash && splash.show());
  splash.on("closed", () => { splash = null; });
  splash.loadFile(path.join(__dirname, "splash.html"));
}

function splashStatus(payload) {
  if (splash && !splash.isDestroyed()) splash.webContents.send("splash:status", payload);
}

function closeSplash() {
  if (splash && !splash.isDestroyed()) splash.close();
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: "#121316",
    icon: path.join(__dirname, "icon.ico"),
    autoHideMenuBar: true,
    title: "BCD Ofis",
    webPreferences: {
      preload: path.join(__dirname, "main-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Tepsideyken de bildirimler ve ses bağlantısı çalışsın.
      backgroundThrottling: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.on("close", (event) => {
    if (quitting || !closeToTray()) return;
    event.preventDefault();
    mainWindow.hide();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  const reveal = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) return;
    mainWindow.show();
    closeSplash();
  };
  mainWindow.once("ready-to-show", reveal);
  // Sunucu yavaşsa kullanıcı splash ekranında beklemez.
  setTimeout(reveal, 2500);
  mainWindow.on("closed", () => { mainWindow = null; });
  mainWindow.loadURL(START_URL);
}

function openMain() {
  if (launched) return;
  launched = true;
  createWindow();
  createTray();
}

function startUpdateFlow() {
  const started = Date.now();
  const proceed = () => {
    const wait = Math.max(0, SPLASH_MIN_MS - (Date.now() - started));
    setTimeout(openMain, wait);
  };
  if (!app.isPackaged) {
    splashStatus({ state: "dev" });
    proceed();
    return;
  }
  let autoUpdater;
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch (error) {
    proceed();
    return;
  }
  let downloading = false;
  let stallTimer = null;
  const checkTimer = setTimeout(() => {
    if (!downloading) {
      splashStatus({ state: "offline" });
      proceed();
    }
  }, CHECK_TIMEOUT_MS);
  const watchStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      splashStatus({ state: "offline" });
      proceed();
    }, DOWNLOAD_STALL_MS);
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.setFeedURL({ provider: "generic", url: UPDATE_URL });

  autoUpdater.on("checking-for-update", () => splashStatus({ state: "checking" }));
  autoUpdater.on("update-available", (info) => {
    if (launched) return;
    downloading = true;
    clearTimeout(checkTimer);
    splashStatus({ state: "available", version: info && info.version });
    watchStall();
  });
  autoUpdater.on("update-not-available", () => {
    clearTimeout(checkTimer);
    splashStatus({ state: "latest" });
    proceed();
  });
  autoUpdater.on("download-progress", (progress) => {
    watchStall();
    splashStatus({
      state: "downloading",
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
    });
  });
  autoUpdater.on("update-downloaded", () => {
    clearTimeout(stallTimer);
    if (launched) return;
    splashStatus({ state: "installing" });
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 900);
  });
  autoUpdater.on("error", () => {
    clearTimeout(checkTimer);
    clearTimeout(stallTimer);
    splashStatus({ state: "offline" });
    proceed();
  });
  autoUpdater.checkForUpdates().catch(() => {
    clearTimeout(checkTimer);
    proceed();
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionCheckHandler(allowMedia);
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    // 3D odada birinci şahıs bakış: imleç kilidi her zaman verilir.
    if (permission === "pointerLock") {
      callback(true);
      return;
    }
    callback(allowMedia(null, permission));
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
    const screen = sources.find((item) => String(item.id).startsWith("screen")) || sources[0];
    if (!screen) {
      callback({});
      return;
    }
    // Sayfa sesi de istediyse (ekran paylaşımında sistem sesi) Windows'ta sistem çıkışı yakalanır.
    const wantsAudio = Boolean(request && request.audioRequested) && process.platform === "win32";
    callback(wantsAudio ? { video: screen, audio: "loopback" } : { video: screen });
  }, { useSystemPicker: true });
  createSplash();
  startUpdateFlow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// İkinci kez açılınca yeni pencere yerine tepsideki pencere öne gelir.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", showMain);
}
