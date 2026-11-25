const { app, BrowserWindow, Menu, session, desktopCapturer, shell, dialog } = require("electron");
const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");

const START_URL = process.env.BCD_OFFICE_URL || "https://bariscandasci.tail18e31a.ts.net/giris";
const MEDIA_PERMISSIONS = new Set(["media", "display-capture", "audioCapture", "videoCapture", "mediaKeySystem"]);

Menu.setApplicationMenu(null);

function allowMedia(_webContents, permission) {
  return MEDIA_PERMISSIONS.has(permission);
}

function versionParts(value) {
  return String(value || "0").split(".").map((part) => parseInt(part, 10) || 0);
}

function versionIsNewer(remote, local) {
  const left = versionParts(remote);
  const right = versionParts(local);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const ahead = (left[index] || 0) - (right[index] || 0);
    if (ahead > 0) return true;
    if (ahead < 0) return false;
  }
  return false;
}

function officeOrigin() {
  return new URL(START_URL).origin;
}

function downloadInstaller(url) {
  const library = url.startsWith("https:") ? https : http;
  const file = path.join(app.getPath("temp"), "BCD-Ofis-Setup.exe");
  const request = library.get(url, (response) => {
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.resume();
      downloadInstaller(new URL(response.headers.location, url).toString());
      return;
    }
    if (response.statusCode !== 200) {
      response.resume();
      return;
    }
    const output = fs.createWriteStream(file);
    response.pipe(output);
    output.on("finish", () => {
      output.close(() => {
        shell.openPath(file);
      });
    });
  });
  request.on("error", () => {});
}

function checkDesktopUpdate() {
  const target = officeOrigin() + "/api/desktop/version";
  const library = target.startsWith("https:") ? https : http;
  const request = library.get(target, (response) => {
    if (response.statusCode !== 200) {
      response.resume();
      return;
    }
    const chunks = [];
    response.on("data", (chunk) => chunks.push(chunk));
    response.on("end", () => {
      try {
        const info = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!versionIsNewer(info.version, app.getVersion())) return;
        dialog.showMessageBox({
          type: "info",
          title: "BCD Ofis",
          message: "Yeni Güncelleme Mevcut — İndir ve Kur",
          detail: String(info.release_notes || ""),
          buttons: ["İndir ve Kur", "Daha sonra"],
          defaultId: 0,
          cancelId: 1,
        }).then((choice) => {
          if (choice.response !== 0) return;
          downloadInstaller(new URL(info.download_url || "/download/windows", officeOrigin()).toString());
        }).catch(() => {});
      } catch (error) {
        /* sürüm bilgisi okunamadı */
      }
    });
  });
  request.on("error", () => {});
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
  checkDesktopUpdate();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
