const { contextBridge, ipcRenderer } = require("electron");

// Splash penceresi yalnız güncelleme durumunu dinler; başka bir yetki açılmaz.
contextBridge.exposeInMainWorld("bcdSplash", {
  onStatus(callback) {
    ipcRenderer.on("splash:status", (_event, payload) => callback(payload || {}));
  },
});
