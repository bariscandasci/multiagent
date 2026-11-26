const fs = require("fs");
const path = require("path");

const source = path.join(process.env.LOCALAPPDATA || "", "bcd-ofis-build", "BCD-Ofis-Setup.exe");
const destinationDir = path.join(__dirname, "..", "static", "downloads");
const destination = path.join(destinationDir, "BCD-Ofis-Setup.exe");
if (!fs.existsSync(source)) {
  console.error("Kurulum dosyası oluşmadı:", source);
  process.exit(1);
}
const size = fs.statSync(source).size;
if (size < 1000000) {
  console.error("Kurulum dosyası eksik görünüyor:", size);
  process.exit(1);
}
fs.mkdirSync(destinationDir, { recursive: true });
fs.copyFileSync(source, destination);
console.log("Wrote", destination, size);

// Otomatik güncelleme: electron-updater önce latest.yml'i, sonra kurulum dosyasını (ve varsa blockmap) okur.
const buildDir = path.dirname(source);
["latest.yml", "BCD-Ofis-Setup.exe.blockmap"].forEach((name) => {
  const from = path.join(buildDir, name);
  if (!fs.existsSync(from)) {
    if (name === "latest.yml") {
      console.error("latest.yml oluşmadı; otomatik güncelleme çalışmaz:", from);
      process.exit(1);
    }
    return;
  }
  fs.copyFileSync(from, path.join(destinationDir, name));
  console.log("Wrote", path.join(destinationDir, name));
});
