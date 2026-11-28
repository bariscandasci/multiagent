const { contextBridge, ipcRenderer } = require("electron");

// Ana pencereye yalnız masaüstü kabuğu ayarları, pencereyi öne getirme ve oyun etkinliği açılır.
contextBridge.exposeInMainWorld("bcdDesktop", {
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
  setCustomGames(games) {
    ipcRenderer.send("desktop:set-custom-games", Array.isArray(games) ? games : []);
  },
  onActivity(callback) {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("desktop:activity", handler);
    return () => ipcRenderer.removeListener("desktop:activity", handler);
  },
});
