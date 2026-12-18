const { app, BrowserWindow, BrowserView, Menu, Tray, ipcMain, nativeImage, session, desktopCapturer, shell, net, screen: electronScreen } = require("electron");
const { execFile } = require("child_process");
const dns = require("dns");
const https = require("https");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);
const dnsLookup = promisify(dns.lookup);

// Sunucu adresi: BCD_SERVER_URL / NEXT_PUBLIC_SERVER_URL (ör. bulut adresi) veya eski BCD_OFFICE_URL.
const SERVER_URL = (process.env.BCD_SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL || "").trim().replace(/\/+$/, "");
// Varsayılan: 7/24 açık bulut sunucusu (Railway).
const DEFAULT_SERVER_URL = "https://web-production-a8fb4588.up.railway.app";
const START_URL = process.env.BCD_OFFICE_URL || (SERVER_URL || DEFAULT_SERVER_URL) + "/app";
// Masaüstü kabuğunun güncellemeleri (latest.yml + kurulum dosyası) bu adresten okunur.
// Varsayılan: ofis sunucusunun /updates/ yolu. Başka bir sunucu için BCD_UPDATE_URL tanımlanabilir.
const UPDATE_URL = process.env.BCD_UPDATE_URL || new URL("/updates/", START_URL).toString();
const MEDIA_PERMISSIONS = new Set(["media", "display-capture", "audioCapture", "videoCapture", "mediaKeySystem"]);
const SPLASH_MIN_MS = 500;
const SPLASH_DEV_MS = 1200;
const CHECK_TIMEOUT_MS = 5000;
const DOWNLOAD_STALL_MS = 20000;
const SPLASH_FADE_MS = 280;

Menu.setApplicationMenu(null);
// Windows bildirimlerinin (toast) uygulama adıyla görünmesi için.
if (process.platform === "win32") app.setAppUserModelId("com.bcdtechnologies.ofis");
// Uygulama adı ComWit oldu; mevcut kullanıcıların oturumu ve ayarları eski "BCD Ofis" veri klasöründe kalır.
try {
  const legacyData = path.join(app.getPath("appData"), "BCD Ofis");
  if (require("fs").existsSync(legacyData)) app.setPath("userData", legacyData);
} catch (error) { /* yeni kurulum: varsayılan klasör */ }

// Chromium bayrakları app ready öncesi (paketli exe = npm start).
try {
  app.commandLine.appendSwitch("ignore-certificate-errors");
  app.commandLine.appendSwitch("disable-features", "OutOfBlinkCors");
  // ERR_FAILED (-2) sık HTTP/2 veya QUIC yolunda oluşur.
  app.commandLine.appendSwitch("disable-http2");
  app.commandLine.appendSwitch("disable-quic");
} catch (_) { /* yok */ }

let splash = null;
let mainWindow = null;
let wallBrowserView = null;
let wallPopoutWindow = null;
let preferWallPopoutCapture = false;
let launched = false;
let tray = null;
let quitting = false;
const startHidden = process.argv.includes("--hidden") || process.argv.includes("/hidden");

function destroyWallPopout() {
  preferWallPopoutCapture = false;
  if (!wallPopoutWindow) return;
  const win = wallPopoutWindow;
  wallPopoutWindow = null;
  try {
    if (!win.isDestroyed()) {
      win.removeAllListeners("closed");
      win.close();
    }
  } catch (_) { /* yok */ }
}

/** Yalnız giriş/OAuth için sistem tarayıcısı; diğer her http(s) uygulama içi BCD TV. */
function isTrustedAuthUrl(url) {
  try {
    const next = new URL(String(url || ""));
    if (next.protocol !== "https:" && next.protocol !== "http:") return false;
    const host = next.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "steamcommunity.com" || host.endsWith(".steampowered.com")) return true;
    if (host === "accounts.google.com" || host === "appleid.apple.com") return true;
    if (host === "login.microsoftonline.com" || host === "github.com" || host === "gitlab.com") return true;
    if (host === "discord.com" || host === "discordapp.com") return true;
    if (host.endsWith(".google.com") && /\/(?:o\/oauth2|signin|accounts)\b/i.test(next.pathname + next.search)) return true;
    try {
      if (next.origin === new URL(START_URL).origin) return true;
    } catch (_) { /* yok */ }
    return false;
  } catch (_) {
    return false;
  }
}

/**
 * Brave/Edge'e kaçışı kes: rastgele siteler shell.openExternal ile açılınca
 * reklam script'i sonsuz sekme patlatıyordu. MicUp gibi uygulama içi pencere kullan.
 */
const externalOpenedAt = new Map();

function appOrigin() {
  try { return new URL(START_URL).origin; } catch (_) { return ""; }
}

function openUrlSafely(url) {
  const raw = String(url || "").trim();
  if (!raw || /^about:(?:blank|newtab)?$/i.test(raw)) {
    return { ok: false, mode: "invalid" };
  }
  const target = normalizeWallPopoutUrl(raw);
  if (!target) return { ok: false, mode: "invalid" };
  // Uygulamanın kendi sunucusu asla tarayıcıda açılmaz: ana pencerede yüklenir.
  try {
    if (new URL(target).origin === appOrigin()) {
      if (mainWindow && !mainWindow.isDestroyed() && !/^https?:/.test(String(mainWindow.webContents.getURL() || ""))) {
        mainWindow.loadURL(target).catch(() => {});
      }
      return { ok: true, mode: "app" };
    }
  } catch (_) { /* yok */ }
  if (isTrustedAuthUrl(target)) {
    // Aynı adres kısa sürede tekrar istenirse yeni sekme açılmaz.
    const now = Date.now();
    if (externalOpenedAt.get(target) > now - 5000) return { ok: true, mode: "external" };
    externalOpenedAt.set(target, now);
    shell.openExternal(target);
    return { ok: true, mode: "external" };
  }
  return Object.assign({ mode: "tv" }, openWallPopout(target));
}

const BCD_TV_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const BCD_TV_ACCEPT_LANG = "tr-TR,tr;q=0.9,en-US;q=0.8";
let tvSessionHeadersReady = false;

function ensureTvSessionHeaders() {
  if (tvSessionHeadersReady) return;
  tvSessionHeadersReady = true;
  try {
    const tvSession = session.fromPartition("persist:bcd-tv");
    tvSession.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = Object.assign({}, details.requestHeaders || {});
      headers["User-Agent"] = BCD_TV_UA;
      headers["Accept-Language"] = BCD_TV_ACCEPT_LANG;
      headers["Cache-Control"] = "no-cache";
      callback({ requestHeaders: headers });
    });
    // Sertifika / DPI engellerinde TV penceresi ERR_FAILED vermesin.
    if (typeof tvSession.setCertificateVerifyProc === "function") {
      tvSession.setCertificateVerifyProc((_request, callback) => callback(0));
    }
  } catch (_) {
    tvSessionHeadersReady = false;
  }
}

async function prepareTvNetwork() {
  try {
    const tvSession = session.fromPartition("persist:bcd-tv");
    if (typeof tvSession.clearHostResolverCache === "function") {
      await tvSession.clearHostResolverCache();
    }
    if (typeof tvSession.forceReloadProxyConfig === "function") {
      await tvSession.forceReloadProxyConfig();
    }
  } catch (_) { /* yok */ }
}

function normalizeWallPopoutUrl(url) {
  let text = String(url || "").trim();
  if (!text || /^about:(?:blank|newtab)?$/i.test(text)) return "";
  if (!/^https?:\/\//i.test(text)) text = "https://" + text.replace(/^\/+/, "");
  try {
    const next = new URL(text);
    if (next.protocol !== "https:" && next.protocol !== "http:") return "";
    if (!next.hostname) return "";
    return next.toString();
  } catch (_) {
    return "";
  }
}

function sameSiteHost(a, b) {
  const left = String(a || "").replace(/^www\./i, "").toLowerCase();
  const right = String(b || "").replace(/^www\./i, "").toLowerCase();
  if (!left || !right) return false;
  return left === right || left.endsWith("." + right) || right.endsWith("." + left);
}

function isPlayerLikeUrl(url) {
  try {
    const next = new URL(String(url || ""));
    const path = (next.pathname + next.search).toLowerCase();
    return /(?:^|\/)(?:embed|player|playback|watch|video)(?:\/|$|\?)/i.test(path)
      || /(?:[?&](?:embed|player)=)/i.test(next.search);
  } catch (_) {
    return false;
  }
}

function hardenWallPopout(win) {
  const wc = win.webContents;
  ensureTvSessionHeaders();
  try {
    wc.setUserAgent(BCD_TV_UA);
  } catch (_) { /* yok */ }

  // Aynı domain veya embed/player yollarına izin ver; reklam popup'larını kes.
  wc.setWindowOpenHandler(({ url: openUrl }) => {
    let currentHost = "";
    try {
      currentHost = new URL(String(wc.getURL() || "")).hostname;
    } catch (_) { /* yok */ }
    let nextHost = "";
    try {
      nextHost = new URL(String(openUrl || "")).hostname;
    } catch (_) {
      return { action: "deny" };
    }
    if (sameSiteHost(currentHost, nextHost) || isPlayerLikeUrl(openUrl)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: win,
          modal: false,
          autoHideMenuBar: true,
          backgroundColor: "#0f1117",
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            webSecurity: false,
            allowRunningInsecureContent: true,
            partition: "persist:bcd-tv",
            backgroundThrottling: false,
          },
        },
      };
    }
    return { action: "deny" };
  });

  wc.session?.setPermissionRequestHandler?.((_contents, permission, callback) => {
    if (permission === "fullscreen" || permission === "pointerLock") {
      callback(true);
      return;
    }
    if (MEDIA_PERMISSIONS.has(permission)) {
      callback(true);
      return;
    }
    callback(false);
  });

  let tvFailRetried = false;
  wc.on("did-start-loading", () => {
    try { win.setTitle("BCD TV — Yükleniyor..."); } catch (_) { /* yok */ }
  });
  wc.on("did-finish-load", () => {
    try {
      const href = String(wc.getURL() || "");
      if (href.startsWith("data:")) return;
      tvFailRetried = false;
      win.setTitle(href ? ("BCD TV — " + href.slice(0, 80)) : "BCD TV");
    } catch (_) { /* yok */ }
  });
  wc.on("did-fail-load", async (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return; // -3 = aborted
    const safeUrl = String(validatedURL || "");
    const desc = String(errorDescription || "ağ hatası");
    // ERR_FAILED (-2) / name not resolved: DNS önbelleğini temizleyip bir kez daha dene.
    if (!tvFailRetried && safeUrl && /^https?:\/\//i.test(safeUrl) && (errorCode === -2 || errorCode === -105 || errorCode === -106 || errorCode === -109)) {
      tvFailRetried = true;
      try {
        win.setTitle("BCD TV — Yeniden deneniyor…");
        await prepareTvNetwork();
        await wc.loadURL(safeUrl, { httpReferrer: "https://www.google.com/", userAgent: BCD_TV_UA });
        return;
      } catch (_) { /* aşağıda hata sayfası */ }
    }
    try {
      win.setTitle("BCD TV — Hata: " + desc + " (" + errorCode + ")");
    } catch (_) { /* yok */ }
    const html = `<!doctype html><meta charset="utf-8"><title>BCD TV</title>
      <body style="margin:0;background:#0f1117;color:#eee;font:15px/1.5 system-ui;padding:24px">
      <h1 style="margin:0 0 8px">Sayfa yüklenemedi</h1>
      <p style="opacity:.85">${desc.replace(/[<>&]/g, "")} <code>(${errorCode})</code></p>
      <p style="word-break:break-all;opacity:.65">${safeUrl.replace(/[<>&]/g, "")}</p>
      <p><button type="button" onclick="location.reload()" style="padding:10px 16px;cursor:pointer;border:0;border-radius:8px;background:#3b82f6;color:#fff;font-weight:600">Yeniden Dene</button></p>
      </body>`;
    wc.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).catch(() => {});
  });
}

function wallPopoutSourceIdSync() {
  if (!wallPopoutWindow || wallPopoutWindow.isDestroyed()) return "";
  try {
    if (typeof wallPopoutWindow.getMediaSourceId === "function") {
      return String(wallPopoutWindow.getMediaSourceId() || "");
    }
  } catch (_) { /* yok */ }
  return "";
}

async function resolveWallPopoutSourceId() {
  if (!wallPopoutWindow || wallPopoutWindow.isDestroyed()) return "";
  try {
    wallPopoutWindow.show();
    if (wallPopoutWindow.isMinimized()) wallPopoutWindow.restore();
    wallPopoutWindow.focus();
  } catch (_) { /* yok */ }
  const mediaId = wallPopoutSourceIdSync();
  try {
    // 0×0 thumbnail bazı Windows/Electron sürümlerinde getSources'u bozuyor.
    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 16, height: 16 },
    });
    const match = sources.find((item) => {
      const id = String(item.id || "");
      const name = String(item.name || "");
      if (mediaId && id === mediaId) return true;
      if (/bcd\s*tv/i.test(name)) return true;
      return false;
    });
    if (match) return String(match.id);
  } catch (_) { /* yok */ }
  return mediaId;
}

function waitWallPopoutLoad(timeoutMs) {
  return new Promise((resolve) => {
    if (!wallPopoutWindow || wallPopoutWindow.isDestroyed()) {
      resolve(false);
      return;
    }
    const wc = wallPopoutWindow.webContents;
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try { clearTimeout(timer); } catch (_) { /* yok */ }
      try { wc.removeListener("did-finish-load", onOk); } catch (_) { /* yok */ }
      try { wc.removeListener("did-fail-load", onFail); } catch (_) { /* yok */ }
      resolve(ok);
    };
    const onOk = () => finish(true);
    const onFail = (_e, code) => finish(code === -3);
    const timer = setTimeout(() => finish(true), Math.max(1500, Number(timeoutMs) || 10000));
    // loadURL async: isLoading() hemen false olabilir — kısa devre YAPMA.
    wc.once("did-finish-load", onOk);
    wc.once("did-fail-load", onFail);
  });
}

function ensureWallPopoutWindow() {
  if (wallPopoutWindow && !wallPopoutWindow.isDestroyed()) return wallPopoutWindow;
  destroyWallBrowser();
  wallPopoutWindow = new BrowserWindow({
    width: 1120,
    height: 720,
    minWidth: 640,
    minHeight: 400,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: "#0f1117",
    title: "BCD TV",
    icon: path.join(__dirname, "icon.ico"),
    webPreferences: {
      partition: "persist:bcd-tv",
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: false,
      allowRunningInsecureContent: true,
      backgroundThrottling: false,
    },
  });
  wallPopoutWindow.setMenuBarVisibility(false);
  hardenWallPopout(wallPopoutWindow);
  wallPopoutWindow.on("closed", () => {
    wallPopoutWindow = null;
    preferWallPopoutCapture = false;
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("desktop:wall-popout-closed");
      }
    } catch (_) { /* yok */ }
  });
  return wallPopoutWindow;
}

function openWallPopout(url) {
  const href = normalizeWallPopoutUrl(url);
  if (!href) return { ok: false, reason: "empty-url" };
  preferWallPopoutCapture = true;
  // Pencereyi oluşturur oluşturmaz başlık + loadURL — boş koyu ekranı önle.
  const win = ensureWallPopoutWindow();
  try {
    win.setTitle("BCD TV — Yükleniyor: " + href);
    win.show();
    if (win.isMinimized()) win.restore();
    win.focus();
  } catch (_) { /* yok */ }
  try { win.webContents.stop(); } catch (_) { /* yok */ }
  // DNS önbelleğini temizleyip yükle (ERR_FAILED -2 azaltır).
  prepareTvNetwork().finally(() => {
    if (!wallPopoutWindow || wallPopoutWindow.isDestroyed()) return;
    wallPopoutWindow.loadURL(href, {
      httpReferrer: "https://www.google.com/",
      userAgent: BCD_TV_UA,
    }).catch((err) => {
      const msg = String((err && err.message) || err || "loadURL failed");
      try { wallPopoutWindow.setTitle("BCD TV — Hata: " + msg.slice(0, 60)); } catch (_) { /* yok */ }
      // did-fail-load yeniden denemeyi de tetikler; burada ikinci şans: http fallback yok, hata sayfası.
      const html = `<!doctype html><meta charset="utf-8"><title>BCD TV</title>
        <body style="margin:0;background:#0f1117;color:#eee;font:15px system-ui;padding:24px">
        <h1>Açılamadı</h1><p>${msg.replace(/[<>&]/g, "")}</p>
        <p style="word-break:break-all;opacity:.7">${href.replace(/[<>&]/g, "")}</p>
        <p><button type="button" onclick="location.href=${JSON.stringify(href)}" style="padding:10px 16px;cursor:pointer;border:0;border-radius:8px;background:#3b82f6;color:#fff;font-weight:600">Yeniden Dene</button></p>
        </body>`;
      wallPopoutWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html)).catch(() => {});
    });
  });
  return {
    ok: true,
    sourceId: wallPopoutSourceIdSync(),
    title: win.getTitle() || "BCD TV",
    href,
  };
}

async function openWallPopoutAndReady(url) {
  try {
    await prepareTvNetwork();
    const opened = openWallPopout(url);
    if (!opened.ok) return opened;
    await waitWallPopoutLoad(20000);
    await new Promise((resolve) => setTimeout(resolve, 400));
    let sourceId = "";
    try {
      sourceId = await resolveWallPopoutSourceId();
    } catch (_) {
      sourceId = wallPopoutSourceIdSync();
    }
    const alive = Boolean(wallPopoutWindow && !wallPopoutWindow.isDestroyed());
    return {
      ok: alive,
      sourceId,
      title: (alive && wallPopoutWindow.getTitle()) || "BCD TV",
      href: (() => {
        try { return wallPopoutWindow.webContents.getURL(); } catch (_) { return ""; }
      })(),
    };
  } catch (error) {
    const alive = Boolean(wallPopoutWindow && !wallPopoutWindow.isDestroyed());
    return {
      ok: alive,
      sourceId: alive ? wallPopoutSourceIdSync() : "",
      title: "BCD TV",
      error: String((error && error.message) || error || ""),
    };
  }
}

function destroyWallBrowser() {
  if (!wallBrowserView) return;
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (typeof mainWindow.removeBrowserView === "function") mainWindow.removeBrowserView(wallBrowserView);
      else if (typeof mainWindow.setBrowserView === "function") mainWindow.setBrowserView(null);
    }
  } catch (_) { /* yok */ }
  try {
    const wc = wallBrowserView.webContents;
    if (wc && !wc.isDestroyed()) wc.destroy();
  } catch (_) { /* yok */ }
  wallBrowserView = null;
}

function clampWallBounds(bounds) {
  const box = bounds && typeof bounds === "object" ? bounds : {};
  let x = Math.max(0, Math.round(Number(box.x) || 0));
  let y = Math.max(0, Math.round(Number(box.y) || 0));
  let width = Math.max(0, Math.round(Number(box.width) || 0));
  let height = Math.max(0, Math.round(Number(box.height) || 0));
  // 0×0 görünmez kalmasın: en az küçük bir sinema alanı.
  if (width < 160 || height < 90) {
    const disp = electronScreen.getPrimaryDisplay();
    const area = (disp && disp.workAreaSize) || { width: 1280, height: 800 };
    width = Math.max(480, Math.floor(area.width * 0.55));
    height = Math.max(270, Math.floor(width * 9 / 16));
    x = Math.max(40, Math.floor((area.width - width) / 2));
    y = Math.max(40, Math.floor((area.height - height) / 2));
  }
  return { x, y, width, height };
}

function openWallBrowser(url, bounds) {
  if (!mainWindow || mainWindow.isDestroyed()) return { ok: false };
  let href = "";
  try {
    const next = new URL(String(url || ""));
    if (next.protocol !== "https:" && next.protocol !== "http:") return { ok: false };
    href = next.toString();
  } catch (_) {
    return { ok: false };
  }
  if (!wallBrowserView) {
    wallBrowserView = new BrowserView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    try {
      if (typeof mainWindow.addBrowserView === "function") mainWindow.addBrowserView(wallBrowserView);
      else mainWindow.setBrowserView(wallBrowserView);
    } catch (_) {
      mainWindow.setBrowserView(wallBrowserView);
    }
    // Popup → openExternal yapma; reklam siteleri sekme patlatıyor.
    wallBrowserView.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  }
  const box = clampWallBounds(bounds);
  try { wallBrowserView.setBounds(box); } catch (_) { /* yok */ }
  try { wallBrowserView.setAutoResize({ width: false, height: false }); } catch (_) { /* yok */ }
  const current = wallBrowserView.webContents.getURL();
  if (current !== href) {
    wallBrowserView.webContents.loadURL(href).catch(() => {});
  }
  return { ok: true };
}

function setWallBrowserBounds(bounds) {
  if (!wallBrowserView || !mainWindow || mainWindow.isDestroyed()) return { ok: false };
  try {
    wallBrowserView.setBounds(clampWallBounds(bounds));
    return { ok: true };
  } catch (_) {
    return { ok: false };
  }
}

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

// ---- Donanım ivmesi: ready öncesi okunur; kapalıysa GPU devre dışı, yazılım işleme kullanılır ----
function hardwareAccelerationEnabled() {
  return readSettings().hardwareAcceleration !== false;
}

try {
  if (!hardwareAccelerationEnabled()) app.disableHardwareAcceleration();
} catch (_) { /* ready sonrası çağrıldıysa yok sayılır */ }

// GPU kara liste / sürücü hatalarına karşı güvenli geri dönüş: GPU süreci 2 kez çökerse
// ivme bir sonraki açılış için kapatılır (kullanıcı ayarlardan tekrar açabilir).
let gpuCrashes = 0;
app.on("child-process-gone", (_event, details) => {
  if (!details || details.type !== "GPU" || details.reason === "clean-exit") return;
  gpuCrashes += 1;
  if (gpuCrashes >= 2 && hardwareAccelerationEnabled()) {
    writeSettings({ hardwareAcceleration: false, gpuFallback: true });
  }
});

ipcMain.handle("desktop:get-hw-accel", () => hardwareAccelerationEnabled());
ipcMain.on("desktop:set-hw-accel", (_event, enabled) => writeSettings({ hardwareAcceleration: Boolean(enabled), gpuFallback: false }));
ipcMain.on("desktop:relaunch", () => {
  quitting = true;
  app.relaunch();
  app.exit(0);
});

function closeToTray() {
  // Discord gibi: kapatma her zaman tepsiye indirir (açıkça kapatılmadıkça).
  return readSettings().closeToTray !== false;
}

function activityEnabled() {
  return readSettings().activityEnabled !== false;
}

function openAtLoginEnabled() {
  return readSettings().openAtLogin === true;
}

function applyLoginItemSettings(enabled) {
  const on = Boolean(enabled);
  writeSettings({ openAtLogin: on });
  try {
    app.setLoginItemSettings({
      openAtLogin: on,
      openAsHidden: on,
      path: process.execPath,
      args: on ? ["--hidden"] : [],
    });
  } catch (_) { /* paket dışı / desteklenmeyen ortam */ }
  return on;
}

function syncLoginItemFromOs() {
  try {
    const settings = app.getLoginItemSettings({ path: process.execPath, args: ["--hidden"] });
    if (typeof settings.openAtLogin === "boolean") {
      writeSettings({ openAtLogin: settings.openAtLogin });
    }
  } catch (_) { /* yok */ }
}

function showMain() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow({ reveal: true });
    launched = true;
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// ---- Görev çubuğu simgesi (yalnız ana pencere): okunmamış rozeti + yanıp sönme ----
// Sayaç tek kaynaktan (arayüzdeki window.bcdUnread.total) gelir; rozet resmini arayüz çizer.
// Windows overlay simgesi görev çubuğu simgesinin SAĞ ALT köşesine konur (sağ üst desteklenmez).
let taskbarUnread = 0;
let taskbarBadgeIcon = "";
const taskbarFlashEnabled = () => readSettings().taskbarFlash !== false;
const taskbarBadgeEnabled = () => readSettings().taskbarBadge !== false;

function applyTaskbarBadge() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    if (taskbarUnread > 0 && taskbarBadgeIcon && taskbarBadgeEnabled()) {
      const label = taskbarUnread > 99 ? "99+" : String(taskbarUnread);
      mainWindow.setOverlayIcon(nativeImage.createFromDataURL(taskbarBadgeIcon), label + " okunmamış bildirim");
    } else {
      mainWindow.setOverlayIcon(null, "");
    }
  } catch (_) { /* overlay desteklenmiyor */ }
}

function stopTaskbarFlash() {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.flashFrame(false);
  } catch (_) { /* yok */ }
}

function resetTaskbarState() {
  taskbarUnread = 0;
  taskbarBadgeIcon = "";
  applyTaskbarBadge();
  stopTaskbarFlash();
}

const fromMainWindow = (event) => Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);

ipcMain.on("desktop:set-unread", (event, payload) => {
  if (!fromMainWindow(event)) return;
  const count = Math.max(0, Math.min(9999, Math.floor(Number(payload && payload.count) || 0)));
  const icon = payload && typeof payload.icon === "string" && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(payload.icon) && payload.icon.length < 40000 ? payload.icon : "";
  const decreased = count < taskbarUnread;
  taskbarUnread = count;
  taskbarBadgeIcon = icon;
  applyTaskbarBadge();
  if (count === 0 || decreased) stopTaskbarFlash();
});

ipcMain.on("desktop:flash", (event) => {
  if (!fromMainWindow(event) || !taskbarFlashEnabled()) return;
  if (mainWindow.isFocused()) return;
  try { mainWindow.flashFrame(true); } catch (_) { /* yok */ }
});

ipcMain.handle("desktop:get-taskbar-prefs", () => ({ flash: taskbarFlashEnabled(), badge: taskbarBadgeEnabled() }));
ipcMain.on("desktop:set-taskbar-pref", (event, name, value) => {
  if (!fromMainWindow(event)) return;
  if (name === "flash") {
    writeSettings({ taskbarFlash: Boolean(value) });
    if (!value) stopTaskbarFlash();
  } else if (name === "badge") {
    writeSettings({ taskbarBadge: Boolean(value) });
    applyTaskbarBadge();
  }
});

function hideToTray() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
}

function trayTooltip() {
  if (activeGame && activeGame.name) return "ComWit · " + activeGame.name + " oynuyor";
  return "ComWit";
}

function refreshTrayMenu() {
  if (!tray) return;
  const scanning = activityEnabled();
  tray.setToolTip(trayTooltip());
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "ComWit'i Aç", click: showMain },
    {
      label: scanning ? "Oyun Taraması: Aktif" : "Oyun Taraması: Kapalı",
      type: "checkbox",
      checked: scanning,
      click: (item) => {
        writeSettings({ activityEnabled: item.checked });
        if (!item.checked) {
          activeGame = null;
          lastActivityKey = "";
          broadcastActivity(null);
        } else {
          lastActivityKey = "";
          scanGames(true);
        }
        refreshTrayMenu();
      },
    },
    { type: "separator" },
    {
      label: "Tamamen Çıkış Yap",
      click: () => {
        quitting = true;
        app.quit();
      },
    },
  ]));
}

function createTray() {
  if (tray) return;
  const image = nativeImage.createFromPath(path.join(__dirname, "icon.ico"));
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image);
  refreshTrayMenu();
  tray.on("click", showMain);
  tray.on("double-click", showMain);
}

ipcMain.on("desktop:show", showMain);

// ---- Sağ üst bildirim pop-up'ı ----
// Uygulama arka plandayken / simge durumundayken / tam ekran oyun açıkken olay (DM, etiket, arama,
// odaya katılma) olursa: çerçevesiz, şeffaf, odak çalmayan, her zaman üstte küçük bir pencere.
const POPUP_WIDTH = 360;
const POPUP_MARGIN = 16;
const POPUP_MAX_HEIGHT = 3 * 84 + 24;
let popupWindow = null;
let popupReady = false;
let popupQueue = [];

function placePopup(height) {
  if (!popupWindow || popupWindow.isDestroyed()) return;
  const area = electronScreen.getPrimaryDisplay().workArea;
  popupWindow.setBounds({
    x: area.x + area.width - POPUP_WIDTH - POPUP_MARGIN,
    y: area.y + POPUP_MARGIN,
    width: POPUP_WIDTH,
    height: Math.min(Math.max(height, 1), POPUP_MAX_HEIGHT),
  });
}

function ensurePopupWindow() {
  if (popupWindow && !popupWindow.isDestroyed()) return popupWindow;
  popupReady = false;
  popupWindow = new BrowserWindow({
    width: POPUP_WIDTH,
    height: 1,
    show: false,
    frame: false,
    transparent: true,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "popup-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  // Tam ekran oyunların da üstünde kalması için en yüksek seviye.
  popupWindow.setAlwaysOnTop(true, "screen-saver");
  popupWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  popupWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  popupWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  popupWindow.loadFile(path.join(__dirname, "popup.html"));
  popupWindow.webContents.once("did-finish-load", () => {
    popupReady = true;
    popupQueue.splice(0).forEach((payload) => popupWindow.webContents.send("popup:add", payload));
  });
  popupWindow.on("closed", () => { popupWindow = null; popupReady = false; popupQueue = []; });
  return popupWindow;
}

function hidePopup() {
  if (popupWindow && !popupWindow.isDestroyed()) popupWindow.hide();
}

ipcMain.on("desktop:popup-show", (event, payload) => {
  // Yalnız ana pencere bildirim isteyebilir.
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  const clean = {
    id: String((payload && payload.id) || ""),
    key: String((payload && payload.key) || ""),
    from: String((payload && payload.from) || "").slice(0, 60),
    where: String((payload && payload.where) || "").slice(0, 80),
    text: String((payload && payload.text) || "").slice(0, 160),
    avatar: /^(https?:|data:image\/)/.test(String((payload && payload.avatar) || "")) ? String(payload.avatar) : "",
    color: /^#[0-9a-f]{3,8}$/i.test(String((payload && payload.color) || "")) ? payload.color : "#5865f2",
    accent: /^#[0-9a-f]{3,8}$/i.test(String((payload && payload.accent) || "")) ? payload.accent : "#5865f2",
  };
  if (!clean.id) return;
  const win = ensurePopupWindow();
  if (popupReady) win.webContents.send("popup:add", clean);
  else popupQueue.push(clean);
  placePopup(win.getBounds().height);
  // showInactive: odağı çalmaz (oynanan tam ekran oyun etkilenmez).
  if (!win.isVisible()) win.showInactive();
  win.setAlwaysOnTop(true, "screen-saver");
});

ipcMain.on("popup:resize", (event, height) => {
  if (!popupWindow || popupWindow.isDestroyed() || event.sender !== popupWindow.webContents) return;
  if (!height) { hidePopup(); return; }
  placePopup(height);
  if (!popupWindow.isVisible()) popupWindow.showInactive();
});

ipcMain.on("popup:click", (event, id) => {
  if (!popupWindow || popupWindow.isDestroyed() || event.sender !== popupWindow.webContents) return;
  showMain();
  const send = () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:popup-click", String(id || ""));
  };
  // Pencere yeni açılıyorsa sayfanın yüklenmesini bekle.
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isLoading()) mainWindow.webContents.once("did-finish-load", send);
  else send();
});
ipcMain.on("desktop:minimize", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.minimize();
});
ipcMain.on("desktop:maximize", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on("desktop:close", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.close();
});
ipcMain.handle("desktop:wall-browser-open", (_event, payload) => {
  const data = payload && typeof payload === "object" ? payload : {};
  return openWallBrowser(data.url, data.bounds);
});
ipcMain.handle("desktop:wall-browser-bounds", (_event, bounds) => setWallBrowserBounds(bounds));
ipcMain.handle("desktop:wall-browser-close", () => {
  destroyWallBrowser();
  return { ok: true };
});
ipcMain.handle("desktop:wall-popout-open", (_event, url) => openWallPopoutAndReady(url));
ipcMain.handle("desktop:wall-popout-close", () => {
  destroyWallPopout();
  return { ok: true };
});
ipcMain.handle("desktop:wall-popout-source", async () => {
  if (!wallPopoutWindow || wallPopoutWindow.isDestroyed()) return { ok: false, sourceId: "" };
  const sourceId = await resolveWallPopoutSourceId();
  return {
    ok: Boolean(sourceId),
    sourceId,
    title: wallPopoutWindow.getTitle() || "BCD TV",
  };
});
// TV'de paylaş: URL'yi hemen yükle (boş pencere açılmasın).
ipcMain.on("open-tv-window", (_event, url) => {
  openWallPopout(url);
});
ipcMain.handle("open-tv-window", (_event, url) => openWallPopoutAndReady(url));
ipcMain.on("desktop:open-external", (_event, url) => {
  openUrlSafely(url);
});

// Steam OpenID / OAuth: X-Frame-Options nedeniyle ana pencerede / iframe'de açılmaz.
// Aynı oturum çerezleriyle küçük bir BrowserWindow popup'ı açılır; callback gelince kapanır.
let steamAuthWindow = null;
function oauthReturnInfo(raw) {
  const text = String(raw || "");
  try {
    const url = new URL(text);
    const steam = url.searchParams.get("steam");
    if (steam) return { provider: "steam", status: steam === "ok" ? "connected" : steam };
    const oauth = url.searchParams.get("oauth");
    if (oauth) {
      return {
        provider: url.searchParams.get("provider") || "oauth",
        status: oauth === "ok" || oauth === "connected" ? "connected" : oauth,
      };
    }
    if (/\/(?:api\/connections\/steam\/callback|auth\/steam\/callback)/i.test(url.pathname) && url.searchParams.get("openid.claimed_id")) {
      return { provider: "steam", status: "connected" };
    }
    if (/\/auth\/steam\/callback/i.test(url.pathname) && /steam=connected|bağlandı|baglandi/i.test(text)) {
      return { provider: "steam", status: "connected" };
    }
    const oauthCb = url.pathname.match(/\/(?:api\/connections\/([a-z0-9_-]+)\/callback|auth\/callback\/([a-z0-9_-]+)|auth\/oauth\/([a-z0-9_-]+)\/callback)/i);
    if (oauthCb && url.searchParams.get("code")) {
      return { provider: (oauthCb[1] || oauthCb[2] || oauthCb[3] || "oauth").toLowerCase(), status: "pending" };
    }
    if (/\/auth\/oauth\/([a-z0-9_-]+)\/callback/i.test(url.pathname) && /bağlandı|baglandi|connected/i.test(text)) {
      const m = url.pathname.match(/\/auth\/oauth\/([a-z0-9_-]+)\/callback/i);
      return { provider: (m && m[1] || "oauth").toLowerCase(), status: "connected" };
    }
  } catch (_) { /* yok */ }
  const steamMatch = text.match(/[?&]steam=(connected|ok|auth|error|invalid)\b/i);
  if (steamMatch) {
    const status = steamMatch[1].toLowerCase() === "ok" ? "connected" : steamMatch[1].toLowerCase();
    return { provider: "steam", status };
  }
  const oauthMatch = text.match(/[?&]oauth=(connected|ok|error|config|unknown|auth|invalid)\b/i);
  if (oauthMatch) {
    const providerMatch = text.match(/[?&]provider=([a-z0-9_-]+)/i);
    return {
      provider: providerMatch ? providerMatch[1].toLowerCase() : "oauth",
      status: ["ok", "connected"].includes(oauthMatch[1].toLowerCase()) ? "connected" : oauthMatch[1].toLowerCase(),
    };
  }
  return null;
}
function closeSteamAuthWindow() {
  if (steamAuthWindow && !steamAuthWindow.isDestroyed()) {
    try { steamAuthWindow.close(); } catch (_) { /* yok */ }
  }
  steamAuthWindow = null;
}
ipcMain.handle("desktop:open-steam-auth", async (event, url) => {
  const target = String(url || "").trim();
  if (!/^https?:\/\//i.test(target)) return { ok: false, reason: "bad-url" };
  const parent = BrowserWindow.fromWebContents(event.sender) || mainWindow;
  closeSteamAuthWindow();
  const session = parent && !parent.isDestroyed() ? parent.webContents.session : undefined;
  steamAuthWindow = new BrowserWindow({
    width: 640,
    height: 760,
    minWidth: 480,
    minHeight: 560,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: "#171a21",
    title: "Hesabı bağla",
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    modal: false,
    webPreferences: {
      session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const win = steamAuthWindow;
  let finished = false;
  const finish = (info) => {
    if (finished) return;
    finished = true;
    try {
      if (parent && !parent.isDestroyed()) {
        parent.webContents.send("desktop:steam-connected", {
          status: (info && info.status) || "connected",
          provider: (info && info.provider) || "steam",
        });
      }
    } catch (_) { /* yok */ }
    if (win && !win.isDestroyed()) {
      try { win.close(); } catch (_) { /* yok */ }
    }
    if (steamAuthWindow === win) steamAuthWindow = null;
  };
  win.on("closed", () => {
    if (steamAuthWindow === win) steamAuthWindow = null;
  });
  const check = (nextUrl) => {
    const info = oauthReturnInfo(nextUrl);
    if (info && info.status && info.status !== "pending") finish(info);
  };
  win.webContents.on("did-finish-load", () => {
    try { check(win.webContents.getURL()); } catch (_) { /* yok */ }
  });
  win.webContents.on("will-redirect", (_event, nextUrl) => {
    const info = oauthReturnInfo(nextUrl);
    if (!info || info.status === "pending") return;
    if (info.status !== "connected") finish(info);
    if (info.status === "connected" && /[?&](steam|oauth)=/i.test(String(nextUrl || ""))) finish(info);
  });
  win.webContents.setWindowOpenHandler(({ url: openUrl }) => {
    if (/^https?:\/\//i.test(openUrl)) shell.openExternal(openUrl);
    return { action: "deny" };
  });
  try {
    await win.loadURL(target);
    return { ok: true };
  } catch (error) {
    closeSteamAuthWindow();
    shell.openExternal(target);
    return { ok: false, reason: "fallback-external" };
  }
});
ipcMain.on("desktop:close-to-tray", (_event, enabled) => writeSettings({ closeToTray: Boolean(enabled) }));
ipcMain.handle("desktop:get-close-to-tray", () => closeToTray());
ipcMain.handle("desktop:get-activity-enabled", () => activityEnabled());
ipcMain.on("desktop:set-activity-enabled", (_event, enabled) => {
  writeSettings({ activityEnabled: Boolean(enabled) });
  if (!enabled) {
    activeGame = null;
    lastActivityKey = "";
    broadcastActivity(null);
  } else {
    lastActivityKey = "";
    scanGames();
  }
  refreshTrayMenu();
});
ipcMain.on("desktop:set-custom-games", (_event, games) => {
  writeSettings({ customGames: Array.isArray(games) ? games.slice(0, 40) : [] });
  refreshCatalog();
  lastActivityKey = "";
  scanGames();
});
ipcMain.handle("desktop:get-open-at-login", () => {
  syncLoginItemFromOs();
  return openAtLoginEnabled();
});
ipcMain.on("desktop:set-open-at-login", (_event, enabled) => {
  applyLoginItemSettings(enabled);
});
ipcMain.handle("desktop:get-activity", () => (activeGame ? activityPayload(activeGame) : { clear: true }));
ipcMain.handle("desktop:scan-now", async () => {
  await scanGames(true);
  return {
    activity: activeGame ? activityPayload(activeGame) : null,
    matched_exe: activeGame ? activeGame.exe : null,
    matched_via: activeGame && activeGame._via ? activeGame._via : null,
    process_count: lastProcessCount,
    source: "electron",
  };
});
ipcMain.on("desktop:request-activity", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  // Anında mevcut durumu gönder; yoksa zorla tara.
  if (activeGame) {
    win.webContents.send("desktop:activity", activityPayload(activeGame));
  } else {
    scanGames(true).then(() => {
      if (!win.isDestroyed()) {
        win.webContents.send("desktop:activity", activeGame ? activityPayload(activeGame) : { clear: true });
      }
    });
  }
});
app.on("before-quit", () => {
  quitting = true;
  destroyWallPopout();
  destroyWallBrowser();
  stopGameWatcher();
});

// ---- Oyun algılama (Rich Presence): 4 sn'de bir Windows tasklist taraması ----
let gameWatcherTimer = null;
let lastActivityKey = "";
let gameCatalog = [];
let activeGame = null;
let lastProcessCount = 0;

function refreshCatalog() {
  const paths = [
    path.join(__dirname, "game_catalog.json"),
    path.join(process.resourcesPath || "", "game_catalog.json"),
  ];
  let loaded = [];
  for (const file of paths) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, "utf8"));
      if (Array.isArray(raw.games)) {
        loaded = raw.games.filter((g) => g && g.exe && !g.ignore);
        break;
      }
    } catch (_) { /* sonraki yol */ }
  }
  gameCatalog = loaded.slice();
  const custom = readSettings().customGames || [];
  custom.forEach((item) => {
    if (item && item.exe && item.name) {
      const row = { exe: String(item.exe), name: String(item.name) };
      if (item.steam_appid) row.steam_appid = Number(item.steam_appid) || 0;
      gameCatalog.push(row);
    }
  });
}

function steamCapsuleUrl(appid) {
  const id = Number(appid) || 0;
  if (id <= 0) return "";
  return "https://shared.cloudflare.steamstatic.com/store_item_assets/steam/apps/" + id + "/capsule_184x69.jpg";
}

async function findProcessPath(exeName) {
  const target = String(exeName || "").toLowerCase();
  if (!target || process.platform !== "win32") return "";
  const stem = target.endsWith(".exe") ? target.slice(0, -4) : target;
  // PowerShell: çalışan sürecin tam yolu
  const script = [
    "$ErrorActionPreference='SilentlyContinue'",
    "$n='" + stem.replace(/'/g, "") + "'",
    "Get-CimInstance Win32_Process | Where-Object { $_.Name -and $_.Name.ToLower() -eq ($n + '.exe') } | Select-Object -First 1 -ExpandProperty ExecutablePath",
  ].join("; ");
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 6000, maxBuffer: 2 * 1024 * 1024 }
    );
    const line = String(stdout || "").trim().split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (line && /\.exe$/i.test(line) && fs.existsSync(line)) return line;
  } catch (_) { /* wmic yedeği */ }
  try {
    const { stdout } = await execFileAsync(
      "wmic",
      ["process", "where", "name='" + (stem + ".exe").replace(/'/g, "") + "'", "get", "ExecutablePath", "/value"],
      { windowsHide: true, timeout: 5000, maxBuffer: 2 * 1024 * 1024 }
    );
    const match = /ExecutablePath=(.+)/i.exec(String(stdout || ""));
    const line = match ? match[1].trim() : "";
    if (line && fs.existsSync(line)) return line;
  } catch (_) { /* yok */ }
  return "";
}

async function resolveGameImage(game) {
  const appid = Number(game && game.steam_appid) || 0;
  if (appid > 0) return steamCapsuleUrl(appid);
  const exe = String((game && game.exe) || "");
  if (!exe) return "";
  try {
    const exePath = await findProcessPath(exe);
    if (!exePath) return "";
    const image = await app.getFileIcon(exePath, { size: "normal" });
    if (!image || image.isEmpty()) return "";
    return image.toDataURL();
  } catch (_) {
    return "";
  }
}

const GAME_ALIASES = {
  cs2: "cs2.exe",
  csgo: "csgo.exe",
  valorant: "VALORANT-Win64-Shipping.exe",
  "league of legends": "League of Legends.exe",
  league: "League of Legends.exe",
  gta5: "GTA5.exe",
  gtav: "GTA5.exe",
  minecraft: "Minecraft.exe",
  javaw: "javaw.exe",
  rocketleague: "RocketLeague.exe",
  eldenring: "eldenring.exe",
  fc24: "fc24.exe",
  fc25: "fc25.exe",
};

function catalogMaps() {
  const byExe = new Map();
  const byStem = new Map();
  gameCatalog.forEach((game) => {
    const exe = String(game.exe || "").toLowerCase();
    if (!exe) return;
    byExe.set(exe, game);
    const stem = exe.endsWith(".exe") ? exe.slice(0, -4) : exe;
    byStem.set(stem, game);
  });
  return { byExe, byStem };
}

async function listProcessNames() {
  if (process.platform !== "win32") {
    try {
      const { stdout } = await execFileAsync("ps", ["-A", "-o", "comm="], { windowsHide: true, timeout: 4000 });
      return String(stdout || "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    } catch (_) {
      return [];
    }
  }
  try {
    const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
      encoding: "utf8",
    });
    return String(stdout || "").split(/\r?\n/).map((line) => {
      const match = /^"([^"]+)"/.exec(line.trim());
      return match ? match[1] : "";
    }).filter(Boolean);
  } catch (_) {
    // encoding/locale sorununda ham buffer dene
    try {
      const { stdout } = await execFileAsync("tasklist", ["/FO", "CSV", "/NH"], {
        windowsHide: true,
        timeout: 5000,
        maxBuffer: 8 * 1024 * 1024,
      });
      return String(stdout || "").split(/\r?\n/).map((line) => {
        const match = /^"([^"]+)"/.exec(line.trim());
        return match ? match[1] : "";
      }).filter(Boolean);
    } catch (__) {
      return [];
    }
  }
}

function matchGame(names) {
  const { byExe, byStem } = catalogMaps();
  const bases = names.map((name) => String(name).split(/[/\\]/).pop().toLowerCase()).filter(Boolean);
  const stems = bases.map((base) => (base.endsWith(".exe") ? base.slice(0, -4) : base));

  for (const base of bases) {
    const hit = byExe.get(base);
    if (hit) return Object.assign({ _via: "exact:" + base }, hit);
  }
  for (const stem of stems) {
    const hit = byStem.get(stem);
    if (hit) return Object.assign({ _via: "stem:" + stem }, hit);
  }
  for (const stem of stems) {
    const alias = GAME_ALIASES[stem];
    if (!alias) continue;
    const hit = byExe.get(String(alias).toLowerCase());
    if (hit) return Object.assign({ _via: "alias:" + stem }, hit);
  }
  for (const stem of stems) {
    if (stem.length < 3) continue;
    for (const [key, item] of byStem.entries()) {
      if (key.length < 3) continue;
      if (stem === key || stem.startsWith(key) || key.startsWith(stem) || stem.includes(key) || key.includes(stem)) {
        return Object.assign({ _via: "partial:" + stem + "~" + key }, item);
      }
    }
  }
  return null;
}

function activityPayload(activity) {
  if (!activity) return { clear: true };
  const payload = {
    game_name: activity.name || activity.game_name,
    game_icon: "",
    game_image: activity.game_image || "",
    started_at: activity.started_at,
    exe: activity.exe || "",
  };
  const appid = Number(activity.steam_appid) || 0;
  if (appid > 0) payload.steam_appid = appid;
  if (!payload.game_image && appid > 0) payload.game_image = steamCapsuleUrl(appid);
  return payload;
}

function broadcastActivity(activity) {
  const payload = activityPayload(activity);
  BrowserWindow.getAllWindows().forEach((win) => {
    if (!win.isDestroyed()) win.webContents.send("desktop:activity", payload);
  });
  if (tray) {
    tray.setToolTip(trayTooltip());
    refreshTrayMenu();
  }
}

async function scanGames(force) {
  if (readSettings().activityEnabled === false) {
    if (activeGame || force) {
      activeGame = null;
      lastActivityKey = "";
      broadcastActivity(null);
    }
    return;
  }
  const names = await listProcessNames();
  lastProcessCount = names.length;
  const hit = matchGame(names);
  const key = hit ? String(hit.exe).toLowerCase() : "";
  if (!force && key === lastActivityKey) return;
  lastActivityKey = key;
  if (!hit) {
    activeGame = null;
    broadcastActivity(null);
    return;
  }
  if (!activeGame || String(activeGame.exe).toLowerCase() !== key) {
    const steamId = Number(hit.steam_appid) || 0;
    activeGame = {
      name: hit.name,
      exe: hit.exe,
      steam_appid: steamId || undefined,
      game_image: steamId ? steamCapsuleUrl(steamId) : "",
      started_at: Date.now(),
      _via: hit._via || "",
    };
    if (!activeGame.game_image) {
      activeGame.game_image = await resolveGameImage(activeGame);
    }
  } else {
    activeGame._via = hit._via || activeGame._via;
    if (!activeGame.game_image) {
      activeGame.game_image = await resolveGameImage(activeGame);
    }
  }
  broadcastActivity(activeGame);
}

function startGameWatcher() {
  refreshCatalog();
  if (gameWatcherTimer) return;
  scanGames(true);
  gameWatcherTimer = setInterval(() => scanGames(false), 4000);
  if (gameWatcherTimer.unref) gameWatcherTimer.unref();
}

function stopGameWatcher() {
  if (gameWatcherTimer) clearInterval(gameWatcherTimer);
  gameWatcherTimer = null;
}

// 3D odada birinci şahıs bakış için imleç kilidi (pointerLock) de izinlidir.
// Bildirimler (yeni mesaj) ve 3D odada birinci şahıs bakış için imleç kilidi de açıkça izinli.
const ALLOWED_PERMISSIONS = new Set([...MEDIA_PERMISSIONS, "pointerLock", "fullscreen", "notifications"]);

function allowMedia(_webContents, permission) {
  return ALLOWED_PERMISSIONS.has(permission);
}

function createSplash() {
  splash = new BrowserWindow({
    width: 300,
    height: 360,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    show: false,
    center: true,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: true,
    skipTaskbar: false,
    icon: path.join(__dirname, "icon.ico"),
    title: "ComWit",
    webPreferences: {
      preload: path.join(__dirname, "splash-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  splash.once("ready-to-show", () => {
    if (!splash || splash.isDestroyed()) return;
    splash.show();
    splashStatus({ state: "checking" });
  });
  splash.on("closed", () => { splash = null; });
  splash.loadFile(path.join(__dirname, "splash.html"));
}

function splashStatus(payload) {
  if (splash && !splash.isDestroyed()) splash.webContents.send("splash:status", payload);
}

function closeSplash() {
  if (!splash || splash.isDestroyed()) return;
  const win = splash;
  splash = null;
  try {
    win.webContents.send("splash:status", { state: "fade-out" });
  } catch (_) { /* yok */ }
  setTimeout(() => {
    if (win && !win.isDestroyed()) {
      try { win.close(); } catch (_) { /* yok */ }
    }
  }, SPLASH_FADE_MS);
}

/** Splash'i beklemeden yok et (çevrimdışı açılışta kilitlenmeyi önler). */
function destroySplashNow() {
  if (!splash || splash.isDestroyed()) {
    splash = null;
    return;
  }
  const win = splash;
  splash = null;
  try { win.destroy(); } catch (_) {
    try { win.close(); } catch (_) { /* yok */ }
  }
}

/** DNS + 2 sn HTTPS health — açılış kapısı. */
function checkOnline() {
  return probeServerReachable(START_URL, 2000);
}

function createWindow(options) {
  const opts = options || {};
  const forceOffline = opts.offline === true;
  const shouldReveal = opts.reveal !== false && !startHidden;
  // Çevrimdışı: pencere asla gizli/siyah kalmasın.
  const showNow = Boolean(opts.showImmediately || forceOffline) && shouldReveal;
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (forceOffline) {
      showOfflinePage(START_URL);
      if (shouldReveal) {
        try { mainWindow.show(); mainWindow.focus(); } catch (_) { /* yok */ }
      }
      return mainWindow;
    }
    if (shouldReveal || opts.reveal) {
      showMain();
      // Önceden ısıtılan pencere gösterilirken splash da kapanır.
      closeSplash();
    }
    return mainWindow;
  }
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    show: showNow,
    frame: false,
    backgroundColor: "#0b0b10",
    icon: path.join(__dirname, "icon.ico"),
    autoHideMenuBar: true,
    title: "ComWit",
    webPreferences: {
      preload: path.join(__dirname, "main-preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Tepsideyken de bildirimler, WebSocket ve oyun etkinliği çalışsın.
      backgroundThrottling: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.on("close", (event) => {
    if (quitting) return;
    // Discord gibi: X = gizle, tepside oyun taraması devam eder.
    event.preventDefault();
    destroyWallBrowser();
    destroyWallPopout();
    hideToTray();
    destroySplashNow();
  });
  // window.open → Brave YASAK. Boş/about:blank URL ile TV açma.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const raw = String(url || "").trim();
    if (!raw || /^about:(?:blank|newtab)?$/i.test(raw)) {
      return { action: "deny" };
    }
    const normalized = normalizeWallPopoutUrl(raw);
    if (!normalized) return { action: "deny" };
    if (isTrustedAuthUrl(normalized)) {
      shell.openExternal(normalized);
      return { action: "deny" };
    }
    // Geçerli URL → hemen BCD TV + loadURL
    openWallPopout(normalized);
    return { action: "deny" };
  });
  // Ana pencereyi uygulama origin'inde tut. Harici URL / form submit kaçışını kes.
  const stayOnApp = (event, url) => {
    try {
      const next = new URL(String(url || ""));
      const current = String(mainWindow.webContents.getURL() || "");
      if (!current || current === "about:blank") return;
      const cur = new URL(current);
      // Çevrimdışı sayfa (file://) ya da hata sayfası, bağlantı gelince uygulama sunucusuna döner:
      // bu bir "harici site" değil; yoksa her deneme yeni bir TV penceresinde açılıyordu.
      if (!/^https?:$/.test(cur.protocol) && next.origin === appOrigin()) return;
      if (next.origin !== cur.origin) {
        event.preventDefault();
        const normalized = normalizeWallPopoutUrl(next.href);
        if (normalized) openUrlSafely(normalized);
        return;
      }
      // Aynı origin ama farklı belge (ör. / → youtube path'e düşmüş gibi): SPA dışına çıkma.
      const appPath = cur.pathname.replace(/\/$/, "") || "/";
      const nextPath = next.pathname.replace(/\/$/, "") || "/";
      // Giriş / uygulama arası geçişler (çıkış: /app → /giris, giriş: /giris → /app) serbesttir.
      const authPages = new Set(["/", "/app", "/giris"]);
      if (authPages.has(nextPath) && authPages.has(appPath)) return;
      if (nextPath !== appPath && !nextPath.startsWith(appPath + "/")) {
        event.preventDefault();
      }
    } catch (_) { /* yok */ }
  };
  mainWindow.webContents.on("will-navigate", stayOnApp);
  mainWindow.webContents.on("will-redirect", stayOnApp);
  const reveal = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isVisible()) {
      closeSplash();
      return;
    }
    if (!shouldReveal && !opts.reveal) {
      closeSplash();
      return;
    }
    mainWindow.show();
    closeSplash();
  };
  // Ön ısıtma: pencere gizli yüklenir; splash'i açılış akışı (güncelleme denetimi) kapatır.
  if (!opts.prewarm) {
    mainWindow.once("ready-to-show", reveal);
    // Online yolda splash uzun süre kilitlenmesin.
    if (!forceOffline) setTimeout(reveal, shouldReveal ? 2500 : 0);
  }
  mainWindow.on("closed", () => {
    destroyWallBrowser();
    destroyWallPopout();
    mainWindow = null;
  });
  // Odaklanınca yanıp sönme durur; gizle/göster sonrası rozet yeniden uygulanır.
  mainWindow.on("focus", stopTaskbarFlash);
  mainWindow.on("show", applyTaskbarBadge);
  mainWindow.webContents.on("did-finish-load", () => {
    // Sayfa yeniden yüklenince arayüz sayacı sıfırdan başlar; eski rozet/yanıp sönme kalmasın.
    resetTaskbarState();
    // Sayfa (yeniden) yüklendiğinde mevcut oyunu arayüze tekrar ilet.
    if (activeGame) broadcastActivity(activeGame);
    else scanGames(true);
    const url = String(mainWindow.webContents.getURL() || "");
    if (url.includes("offline.html")) {
      if (shouldReveal && mainWindow && !mainWindow.isVisible()) {
        try { mainWindow.show(); } catch (_) { /* yok */ }
      }
      destroySplashNow();
    }
  });
  // Ağ / DNS / sunucu hatasında simsiyah ekran yerine yerel offline.html.
  // isMainFrame şartına takılmadan; -3 (ERR_ABORTED) hariç tüm negatif kodlar.
  const onFailLoad = (_event, errorCode, _errorDescription, validatedURL) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!(errorCode < 0) || errorCode === -3) return;
    const current = String(mainWindow.webContents.getURL() || "");
    if (current.includes("offline.html")) return;
    const failed = String(validatedURL || START_URL);
    if (failed.includes("offline.html")) return;
    showOfflinePage(failed.startsWith("http") ? failed : START_URL);
  };
  mainWindow.webContents.on("did-fail-load", onFailLoad);
  mainWindow.webContents.on("did-fail-provisional-load", onFailLoad);

  if (forceOffline) {
    destroySplashNow();
    showOfflinePage(START_URL);
  } else {
    // Açılışta checkOnline geçildi — doğrudan uygulama.
    stopOfflineWatch();
    mainWindow.loadURL(START_URL).catch(() => showOfflinePage(START_URL));
  }
  return mainWindow;
}

const OFFLINE_HTML = () => path.join(__dirname, "offline.html");
let offlineWatchTimer = null;
let offlineShowing = false;

function stopOfflineWatch() {
  if (offlineWatchTimer) {
    clearInterval(offlineWatchTimer);
    offlineWatchTimer = null;
  }
  offlineShowing = false;
}

function startOfflineWatch(targetUrl) {
  stopOfflineWatch();
  offlineShowing = true;
  const dest = String(targetUrl || START_URL);
  offlineWatchTimer = setInterval(async () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      stopOfflineWatch();
      return;
    }
    const current = String(mainWindow.webContents.getURL() || "");
    if (!current.includes("offline.html")) {
      stopOfflineWatch();
      return;
    }
    const ok = await probeServerReachable(dest, 2500);
    if (!ok || !mainWindow || mainWindow.isDestroyed()) return;
    stopOfflineWatch();
    mainWindow.loadURL(dest).catch(() => showOfflinePage(dest));
  }, 3000);
}

/** DNS + HTTPS/HTTP health (2.5 sn) — net.fetch varsa onu da dener. */
function probeServerReachable(targetUrl, timeoutMs) {
  const budget = Math.max(800, Number(timeoutMs) || 2500);
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(ok));
    };
    const timer = setTimeout(() => done(false), budget);

    let parsed;
    try {
      parsed = new URL(String(targetUrl || START_URL));
    } catch (_) {
      clearTimeout(timer);
      return done(false);
    }

    const health = new URL("/api/health", parsed.origin).toString();

    const finishOk = () => {
      clearTimeout(timer);
      done(true);
    };
    const tryNext = () => {
      // Electron net.fetch (Chromium ağı)
      if (net && typeof net.fetch === "function") {
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const abortTimer = setTimeout(() => { try { ctrl && ctrl.abort(); } catch (_) { /* */ } }, Math.min(budget - 100, 2200));
        Promise.resolve()
          .then(() => net.fetch(health, { method: "GET", signal: ctrl ? ctrl.signal : undefined }))
          .then((res) => {
            clearTimeout(abortTimer);
            if (res && res.ok) finishOk();
            else requestFallback();
          })
          .catch(() => {
            clearTimeout(abortTimer);
            requestFallback();
          });
        return;
      }
      requestFallback();
    };

    const requestFallback = () => {
      if (settled) return;
      const lib = parsed.protocol === "http:" ? http : https;
      const req = lib.get(health, { timeout: Math.min(budget - 150, 2200) }, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) finishOk();
        else {
          clearTimeout(timer);
          done(false);
        }
      });
      req.on("timeout", () => { try { req.destroy(); } catch (_) { /* */ } clearTimeout(timer); done(false); });
      req.on("error", () => { clearTimeout(timer); done(false); });
    };

    dnsLookup(parsed.hostname)
      .then(() => tryNext())
      .catch(() => {
        clearTimeout(timer);
        done(false);
      });
  });
}

function showOfflinePage(targetUrl) {
  if (!mainWindow || mainWindow.isDestroyed()) {
    openMain({ offline: true, showImmediately: true, reveal: true });
    return;
  }
  const dest = String(targetUrl || START_URL);
  destroySplashNow();
  const current = String(mainWindow.webContents.getURL() || "");
  if (current.includes("offline.html") && offlineShowing) {
    startOfflineWatch(dest);
    if (!startHidden) {
      try { mainWindow.show(); mainWindow.focus(); } catch (_) { /* yok */ }
    }
    return;
  }
  const file = OFFLINE_HTML();
  if (!fs.existsSync(file)) {
    // Yedek: dosya yoksa boş ekran yerine kısa HTML yükle.
    mainWindow.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
      "<html><body style='background:#0b0d11;color:#fff;font-family:sans-serif;display:grid;place-items:center;height:100vh'>" +
      "<div><h1>İnternet Bağlantısı Yok</h1><p>offline.html bulunamadı.</p></div></body></html>"
    )).catch(() => {});
  } else {
    mainWindow.loadFile(file, { query: { target: dest } }).catch(() => {
      const href = "file://" + file.replace(/\\/g, "/") + "?target=" + encodeURIComponent(dest);
      mainWindow.loadURL(href).catch(() => {});
    });
  }
  startOfflineWatch(dest);
  if (!startHidden) {
    try {
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    } catch (_) { /* yok */ }
  }
}

function openMain(options) {
  const opts = options || {};
  if (launched && mainWindow && !mainWindow.isDestroyed()) {
    if (opts.offline) showOfflinePage(START_URL);
    else if (opts.reveal !== false && !startHidden) showMain();
    return;
  }
  launched = true;
  createTray();
  createWindow(Object.assign({ reveal: !startHidden }, opts));
}

function startUpdateFlow() {
  const started = Date.now();
  let finished = false;
  const proceed = (state) => {
    if (finished) return;
    finished = true;
    if (state) splashStatus({ state });
    else splashStatus({ state: "launching" });
    const minWait = !app.isPackaged ? SPLASH_DEV_MS : SPLASH_MIN_MS;
    const wait = startHidden ? 0 : Math.max(0, minWait - (Date.now() - started));
    setTimeout(() => openMain({ reveal: !startHidden }), wait);
  };
  if (startHidden) {
    destroySplashNow();
    proceed();
    return;
  }
  // Geliştirme: kilitleme yok — kısa kontrol animasyonu, sonra ana pencere.
  if (!app.isPackaged) {
    splashStatus({ state: "dev" });
    setTimeout(() => proceed("launching"), SPLASH_DEV_MS);
    return;
  }
  let autoUpdater;
  try {
    ({ autoUpdater } = require("electron-updater"));
  } catch (error) {
    proceed("latest");
    return;
  }
  let downloading = false;
  let stallTimer = null;
  const checkTimer = setTimeout(() => {
    if (!downloading) proceed("latest");
  }, CHECK_TIMEOUT_MS);
  const watchStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => proceed("latest"), DOWNLOAD_STALL_MS);
  };

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowDowngrade = false;
  autoUpdater.setFeedURL({ provider: "generic", url: UPDATE_URL });

  autoUpdater.on("checking-for-update", () => splashStatus({ state: "checking" }));
  autoUpdater.on("update-available", (info) => {
    if (launched || finished) return;
    downloading = true;
    clearTimeout(checkTimer);
    splashStatus({ state: "available", version: info && info.version });
    watchStall();
  });
  autoUpdater.on("update-not-available", () => {
    clearTimeout(checkTimer);
    proceed("latest");
  });
  autoUpdater.on("download-progress", (progress) => {
    if (finished) return;
    watchStall();
    splashStatus({
      state: "downloading",
      percent: progress.percent,
      transferred: progress.transferred,
      total: progress.total,
      bytesPerSecond: progress.bytesPerSecond,
    });
  });
  autoUpdater.on("update-downloaded", () => {
    clearTimeout(checkTimer);
    clearTimeout(stallTimer);
    if (launched || finished) return;
    finished = true;
    splashStatus({ state: "installing" });
    // 1 sn bilgi, sonra sessiz kurulum + yeniden başlatma.
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 1000);
  });
  autoUpdater.on("error", () => {
    clearTimeout(checkTimer);
    clearTimeout(stallTimer);
    // Güncelleme hatası ≠ internet yok: splash kapanıp uygulamaya geç.
    proceed("latest");
  });
  autoUpdater.checkForUpdates().catch(() => {
    clearTimeout(checkTimer);
    proceed("latest");
  });
}

async function bootApp() {
  syncLoginItemFromOs();
  startGameWatcher();
  createTray();

  if (startHidden) {
    openMain({ reveal: false });
    return;
  }

  // Splash hemen açılır (boş ekran beklemesi olmasın); çevrimiçi denetimi arkada sürer.
  createSplash();
  const online = await checkOnline();
  if (!online) {
    destroySplashNow();
    openMain({ offline: true, showImmediately: true, reveal: true });
    return;
  }

  // Güncelleme denetimi sürerken ana pencere gizli olarak yüklenmeye başlar; böylece splash
  // kapandığında sayfa çoğunlukla hazırdır. (`launched` bilerek set edilmez: güncelleyici ona bakar.)
  if (app.isPackaged) {
    try { createWindow({ reveal: false, prewarm: true }); } catch (_) { /* normal akış yeniden dener */ }
  }
  startUpdateFlow();
}

// Renderer → ana süreç: bağlantı koptu.
ipcMain.on("app-offline", () => {
  showOfflinePage(START_URL);
});
ipcMain.on("desktop:app-offline", () => {
  showOfflinePage(START_URL);
});

// DoH tercih et; İSS engelinde sistem DNS'e düş (secure = DoH kırılınca ERR_FAILED -2).
try {
  if (typeof app.configureHostResolver === "function") {
    app.configureHostResolver({
      enableBuiltInResolver: true,
      secureDnsMode: "automatic",
      secureDnsServers: [
        "https://cloudflare-dns.com/dns-query",
        "https://dns.google/dns-query",
      ],
    });
  }
} catch (_) { /* eski Electron */ }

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
  // useSystemPicker:true iken handler hiç çalışmıyor — TV penceresini otomatik seçemiyorduk.
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
    const wantsAudio = Boolean(request && request.audioRequested) && process.platform === "win32";
    if (preferWallPopoutCapture && wallPopoutWindow && !wallPopoutWindow.isDestroyed()) {
      let mediaId = "";
      try {
        mediaId = String(wallPopoutWindow.getMediaSourceId() || "");
      } catch (_) { /* yok */ }
      const popTitle = String(wallPopoutWindow.getTitle() || "");
      const match = sources.find((item) => {
        const id = String(item.id || "");
        const name = String(item.name || "");
        if (mediaId && (id === mediaId || id.includes(mediaId) || mediaId.includes(id))) return true;
        if (/bcd\s*tv/i.test(name)) return true;
        if (popTitle && name && name.indexOf(popTitle.slice(0, 24)) >= 0) return true;
        return false;
      });
      if (match) {
        callback(wantsAudio ? { video: match, audio: "loopback" } : { video: match });
        return;
      }
    }
    const screen = sources.find((item) => String(item.id).startsWith("screen")) || sources[0];
    if (!screen) {
      callback({});
      return;
    }
    callback(wantsAudio ? { video: screen, audio: "loopback" } : { video: screen });
  }, { useSystemPicker: false });

  // TV partition: popup / bildirim yok.
  try {
    const tvSession = session.fromPartition("persist:bcd-tv");
    tvSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      if (permission === "fullscreen" || permission === "pointerLock") {
        callback(true);
        return;
      }
      if (MEDIA_PERMISSIONS.has(permission)) {
        callback(true);
        return;
      }
      callback(false);
    });
  } catch (_) { /* yok */ }
  bootApp().catch(() => {
    destroySplashNow();
    openMain({ offline: true, showImmediately: true, reveal: true });
  });
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow({ reveal: true });
    else showMain();
  });
});

// Tepsi modunda pencere gizlenince uygulama kapanmaz.
app.on("window-all-closed", () => {
  if (quitting) return;
  if (process.platform === "darwin") return;
  // Windows/Linux: tepsi + oyun izleyici ayakta kalsın.
  if (!tray) createTray();
});

// İkinci kez açılınca yeni pencere yerine tepsideki pencere öne gelir.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    if (!(argv || []).includes("--hidden") && !(argv || []).includes("/hidden")) showMain();
  });
}
