const { contextBridge, ipcRenderer } = require("electron");

// Ana pencereye yalnız masaüstü kabuğu ayarları ve pencereyi öne getirme açılır.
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
});
