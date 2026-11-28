const { contextBridge, ipcRenderer } = require("electron");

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
  show() {
    ipcRenderer.send("desktop:show");
  },
  setCloseToTray(enabled) {
    ipcRenderer.send("desktop:close-to-tray", Boolean(enabled));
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
  onActivity: onGameActivity,
  onGameActivity,
};

// Ana pencere: masaüstü kabuğu + Rich Presence oyun etkinliği.
contextBridge.exposeInMainWorld("bcdDesktop", desktopApi);
contextBridge.exposeInMainWorld("electronAPI", {
  onGameActivity,
  getGameActivity: () => ipcRenderer.invoke("desktop:get-activity"),
  requestGameActivity: () => ipcRenderer.send("desktop:request-activity"),
});
