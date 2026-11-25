const fs = require("fs");
const path = require("path");

const builder = path.join(__dirname, "node_modules", "app-builder-bin", "win", "x64", "app-builder.exe");
if (fs.existsSync(builder)) {
  const data = fs.readFileSync(builder);
  const from = Buffer.from("-snld");
  const to = Buffer.from("-snl-");
  const at = data.indexOf(from);
  if (at >= 0) {
    data.write(to, at);
    fs.writeFileSync(builder, data);
  }
}

const nsisTarget = path.join(__dirname, "node_modules", "app-builder-lib", "out", "targets", "nsis", "NsisTarget.js");
if (fs.existsSync(nsisTarget)) {
  const source = fs.readFileSync(nsisTarget, "utf8");
  const spawn = 'await (0, wine_1.execWine)(installerPath, null, [], { env: { __COMPAT_LAYER: "RunAsInvoker" } });';
  const extract = "await nsisUtil_1.UninstallerReader.exec(installerPath, uninstallerPath);";
  if (source.includes(spawn)) {
    fs.writeFileSync(nsisTarget, source.replace(spawn, extract));
  }
}
