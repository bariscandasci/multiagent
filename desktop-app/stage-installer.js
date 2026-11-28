const fs = require("fs");
const path = require("path");

// Önce yerel dist/, yoksa eski LOCALAPPDATA çıktısı.
const candidates = [
  path.join(__dirname, "dist", "BCD-Ofis-Setup.exe"),
  path.join(process.env.LOCALAPPDATA || "", "bcd-ofis-build", "BCD-Ofis-Setup.exe"),
];
const source = candidates.find((file) => fs.existsSync(file));
if (!source) {
  console.error("Kurulum dosyası oluşmadı. Beklenen:", candidates.join(" | "));
  process.exit(1);
}

const distDir = path.join(__dirname, "dist");
fs.mkdirSync(distDir, { recursive: true });
const distExe = path.join(distDir, "BCD-Ofis-Setup.exe");
if (path.resolve(source) !== path.resolve(distExe)) {
  fs.copyFileSync(source, distExe);
}

const size = fs.statSync(distExe).size;
if (size < 1000000) {
  console.error("Kurulum dosyası eksik görünüyor:", size);
  process.exit(1);
}
console.log("Wrote", distExe, size);

// Web indirme + otomatik güncelleme dosyaları.
const destinationDir = path.join(__dirname, "..", "static", "downloads");
fs.mkdirSync(destinationDir, { recursive: true });
fs.copyFileSync(distExe, path.join(destinationDir, "BCD-Ofis-Setup.exe"));
console.log("Wrote", path.join(destinationDir, "BCD-Ofis-Setup.exe"), size);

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
  const toDist = path.join(distDir, name);
  if (path.resolve(from) !== path.resolve(toDist)) fs.copyFileSync(from, toDist);
  fs.copyFileSync(from, path.join(destinationDir, name));
  console.log("Wrote", path.join(destinationDir, name));
});
