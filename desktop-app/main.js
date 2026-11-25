const { app, BrowserWindow, Menu, session, desktopCapturer, shell } = require("electron");
const path = require("path");

const START_URL = process.env.BCD_OFFICE_URL || "https://bariscandasci.tail18e31a.ts.net/giris";
const MEDIA_PERMISSIONS = new Set(["media", "display-capture", "audioCapture", "videoCapture", "mediaKeySystem"]);

Menu.setApplicationMenu(null);

function allowMedia(_webContents, permission) {
  return MEDIA_PERMISSIONS.has(permission);
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#121316",
    icon: path.join(__dirname, "icon.ico"),
    autoHideMenuBar: true,
    title: "BCD Ofis",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
  window.loadURL(START_URL);
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionCheckHandler(allowMedia);
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(allowMedia(null, permission));
  });
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    const sources = await desktopCapturer.getSources({ types: ["screen", "window"] });
    const screen = sources.find((item) => String(item.id).startsWith("screen")) || sources[0];
    callback(screen ? { video: screen } : {});
  }, { useSystemPicker: true });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
