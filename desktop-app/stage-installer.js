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
