const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("bcdPopup", {
  onAdd(callback) {
    if (typeof callback !== "function") return;
    ipcRenderer.on("popup:add", (_event, payload) => callback(payload || {}));
  },
  click(id) {
    ipcRenderer.send("popup:click", String(id || ""));
  },
  resize(height) {
    ipcRenderer.send("popup:resize", Math.max(0, Math.ceil(Number(height) || 0)));
  },
});
