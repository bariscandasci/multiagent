const { contextBridge, ipcRenderer, webFrame } = require("electron");

function onGameActivity(callback) {
  if (typeof callback !== "function") return () => {};
  const handler = (_event, payload) => callback(payload);
  ipcRenderer.on("desktop:activity", handler);
  // Sayfa yüklenince mevcut oyunu hemen iste (WS bağlanmadan önce algılanmış olabilir).
  try { ipcRenderer.send("desktop:request-activity"); } catch (_) { /* yok */ }
  return () => ipcRenderer.removeListener("desktop:activity", handler);
}

const desktopApi = {
  isDesktop: true,
  minimize() {
    ipcRenderer.send("desktop:minimize");
  },
  maximize() {
    ipcRenderer.send("desktop:maximize");
  },
  close() {
    ipcRenderer.send("desktop:close");
  },
  openExternal(url) {
    ipcRenderer.send("desktop:open-external", String(url || ""));
  },
  openSteamAuth(url) {
    return ipcRenderer.invoke("desktop:open-steam-auth", String(url || ""));
  },
  openOAuthAuth(url) {
    return ipcRenderer.invoke("desktop:open-steam-auth", String(url || ""));
  },
  onSteamConnected(callback) {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload || {});
    ipcRenderer.on("desktop:steam-connected", handler);
    return () => ipcRenderer.removeListener("desktop:steam-connected", handler);
  },
  onOAuthConnected(callback) {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload || {});
    ipcRenderer.on("desktop:steam-connected", handler);
    return () => ipcRenderer.removeListener("desktop:steam-connected", handler);
  },
  show() {
    ipcRenderer.send("desktop:show");
  },
  /** Sağ üst, odak çalmayan, her zaman üstte bildirim pop-up'ı (popup.html). */
  showPopup(payload) {
    ipcRenderer.send("desktop:popup-show", payload && typeof payload === "object" ? payload : {});
  },
  onPopupClick(callback) {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, id) => callback(String(id || ""));
    ipcRenderer.on("desktop:popup-click", handler);
    return () => ipcRenderer.removeListener("desktop:popup-click", handler);
  },
  /** Görev çubuğu: okunmamış sayısı + rozet resmi (PNG data URL), bildirimde yanıp sönme, tercihler. */
  setUnread(count, icon) {
    ipcRenderer.send("desktop:set-unread", { count: Number(count) || 0, icon: typeof icon === "string" ? icon : "" });
  },
  flashTaskbar() {
    ipcRenderer.send("desktop:flash");
  },
  getTaskbarPrefs() {
    return ipcRenderer.invoke("desktop:get-taskbar-prefs");
  },
  setTaskbarPref(name, value) {
    ipcRenderer.send("desktop:set-taskbar-pref", String(name || ""), Boolean(value));
  },
  setCloseToTray(enabled) {
    ipcRenderer.send("desktop:close-to-tray", Boolean(enabled));
  },
  getHardwareAcceleration() {
    return ipcRenderer.invoke("desktop:get-hw-accel");
  },
  setHardwareAcceleration(enabled) {
    ipcRenderer.send("desktop:set-hw-accel", Boolean(enabled));
  },
  relaunchApp() {
    ipcRenderer.send("desktop:relaunch");
  },
  getCloseToTray() {
    return ipcRenderer.invoke("desktop:get-close-to-tray");
  },
  getActivityEnabled() {
    return ipcRenderer.invoke("desktop:get-activity-enabled");
  },
  setActivityEnabled(enabled) {
    ipcRenderer.send("desktop:set-activity-enabled", Boolean(enabled));
  },
  getOpenAtLogin() {
    return ipcRenderer.invoke("desktop:get-open-at-login");
  },
  setOpenAtLogin(enabled) {
    ipcRenderer.send("desktop:set-open-at-login", Boolean(enabled));
  },
  setCustomGames(games) {
    ipcRenderer.send("desktop:set-custom-games", Array.isArray(games) ? games : []);
  },
  getActivity() {
    return ipcRenderer.invoke("desktop:get-activity");
  },
  scanNow() {
    return ipcRenderer.invoke("desktop:scan-now");
  },
  requestActivity() {
    ipcRenderer.send("desktop:request-activity");
  },
  /** Bağlantı koptuğunda ana süreci offline.html'e geçir. */
  reportOffline() {
    ipcRenderer.send("app-offline");
  },
  onActivity: onGameActivity,
  onGameActivity,
  // Uygulama yakınlaştırması: Chromium'un yerel sayfa yakınlaştırması (CSS zoom değil). 100vh/100vw,
  // fare koordinatları ve 3D sahne doğru kalır.
  setZoomFactor(factor) {
    const value = Number(factor);
    if (Number.isFinite(value) && value >= 0.5 && value <= 2) webFrame.setZoomFactor(value);
  },
  getZoomFactor() {
    return webFrame.getZoomFactor();
  },
  /** 3D duvar: harici sayfayı ana pencereye hizalı BrowserView ile göster. */
  wallBrowserOpen(url, bounds) {
    return ipcRenderer.invoke("desktop:wall-browser-open", {
      url: String(url || ""),
      bounds: bounds && typeof bounds === "object" ? bounds : {},
    });
  },
  wallBrowserSetBounds(bounds) {
    return ipcRenderer.invoke("desktop:wall-browser-bounds", bounds && typeof bounds === "object" ? bounds : {});
  },
  wallBrowserClose() {
    return ipcRenderer.invoke("desktop:wall-browser-close");
  },
  /** Ayrı BCD TV penceresi aç → getDisplayMedia / sourceId ile duvara yansıt. */
  wallPopoutOpen(url) {
    return ipcRenderer.invoke("desktop:wall-popout-open", String(url || ""));
  },
  /**
   * TV'de paylaş birincil API: URL'yi hemen main'e gönder (send) + yüklemeyi bekle (invoke).
   * Boş pencere / loadURL kaçırmasını önler.
   */
  openTvWindow(url) {
    const href = String(url || "").trim();
    try { ipcRenderer.send("open-tv-window", href); } catch (_) { /* yok */ }
    return ipcRenderer.invoke("open-tv-window", href);
  },
  wallPopoutClose() {
    return ipcRenderer.invoke("desktop:wall-popout-close");
  },
  wallPopoutSource() {
    return ipcRenderer.invoke("desktop:wall-popout-source");
  },
  onWallPopoutClosed(callback) {
    const handler = () => {
      try { if (typeof callback === "function") callback(); } catch (_) { /* yok */ }
    };
    ipcRenderer.on("desktop:wall-popout-closed", handler);
    return () => ipcRenderer.removeListener("desktop:wall-popout-closed", handler);
  },
};

// Ana pencere: masaüstü kabuğu + Rich Presence oyun etkinliği.
contextBridge.exposeInMainWorld("bcdDesktop", desktopApi);
contextBridge.exposeInMainWorld("electronAPI", {
  onGameActivity,
  getGameActivity: () => ipcRenderer.invoke("desktop:get-activity"),
  requestGameActivity: () => ipcRenderer.send("desktop:request-activity"),
  wallBrowserOpen: (url, bounds) => desktopApi.wallBrowserOpen(url, bounds),
  wallBrowserSetBounds: (bounds) => desktopApi.wallBrowserSetBounds(bounds),
  wallBrowserClose: () => desktopApi.wallBrowserClose(),
  openTvWindow: (url) => desktopApi.openTvWindow(url),
  wallPopoutOpen: (url) => desktopApi.wallPopoutOpen(url),
  wallPopoutClose: () => desktopApi.wallPopoutClose(),
  wallPopoutSource: () => desktopApi.wallPopoutSource(),
  onWallPopoutClosed: (cb) => desktopApi.onWallPopoutClosed(cb),
  isElectron: true,
});
