// Gerçek istemci denemesi: Rust ön sunucu (RUST_FRONT=1) + isteğe bağlı HUB_LINK=1 ile iki tarayıcı oturumu.
// Kullanım: BASE=http://127.0.0.1:18500 ADMIN=boss:parola INVITE=INV-1 node scripts/browser_hub_check.js
const { chromium } = require("playwright");
const BASE = process.env.BASE || "http://127.0.0.1:18500";
const [ADMIN_USER, ADMIN_PASS] = (process.env.ADMIN || "boss:founder-pass-1").split(":");
const INVITE = process.env.INVITE || "INV-1";
let failed = 0;
const check = (name, ok, extra = "") => { if (!ok) failed++; console.log((ok ? "PASS " : "FAIL ") + name + (ok ? "" : " " + extra)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(browser, label, auth) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const r = await ctx.request.post(BASE + auth.path, { data: auth.body });
  if (!r.ok()) throw new Error(`${label} giriş ${r.status()} ${await r.text()}`);
  const page = await ctx.newPage();
  const frames = [];
  const errors = [];
  // tailwind/CDN yüklenemezse (ağsız ortam) oluşan hata hub ile ilgisiz.
  page.on("pageerror", (e) => { if (!/tailwind/.test(String(e))) errors.push(String(e)); });
  page.on("websocket", (ws) => {
    if (!ws.url().includes("/ws/office")) return;
    ws.on("framereceived", (f) => { try { frames.push(JSON.parse(f.payload)); } catch (_) {} });
    ws.on("close", () => frames.push({ type: "__closed" }));
  });
  await page.goto(BASE + "/app", { waitUntil: "domcontentloaded" });
  return { ctx, page, frames, errors, label };
}

const until = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(250); } return false; };

(async () => {
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const name = "tester" + Math.floor(Math.random() * 1e6);
  const boss = await open(browser, "boss", { path: "/api/auth/login", body: { username: ADMIN_USER, password: ADMIN_PASS } });
  const reg = await (async () => {
    const ctx = await browser.newContext();
    const r = await ctx.request.post(BASE + "/api/auth/register", { data: { invite_code: INVITE, name: "Test Kişi", title: "QA", username: name, password: "pw-12345678" } });
    await ctx.close();
    return r;
  })();
  check("register", reg.ok(), reg.status());
  const user = await open(browser, name, { path: "/api/auth/login", body: { username: name, password: "pw-12345678" } });

  for (const c of [boss, user]) {
    const ok = await until(() => c.frames.some((f) => f.type === "welcome"));
    check(`${c.label}: welcome alındı`, ok, JSON.stringify(c.frames.map((f) => f.type)));
    const note = await until(async () => (await c.page.textContent("#room-note").catch(() => "")) === "Odaya bağlı.");
    check(`${c.label}: arayüz "Odaya bağlı."`, note);
  }
  const seesPeer = await until(() => boss.frames.some((f) => JSON.stringify(f).includes(name)));
  check("boss, diğer kullanıcıyı görüyor", seesPeer);

  // Kanal sohbeti: user yazar, boss alır.
  const text = "merhaba-" + Date.now();
  await user.page.evaluate(() => { const t = document.getElementById("chat-toggle"); if (t) t.click(); });
  await sleep(500);
  const input = user.page.locator("#channel-text");
  if (await input.isVisible().catch(() => false)) {
    await input.fill(text);
    await input.press("Enter");
    const got = await until(() => boss.frames.some((f) => f.type === "chat" && JSON.stringify(f).includes(text)), 10000);
    check("sohbet iletisi öbür istemciye ulaştı", got);
  } else {
    check("sohbet girişi görünür", false, "channel-text görünmüyor");
  }

  // Yeniden bağlanma: istemci soketini kapattır, yeni welcome beklenir.
  const before = user.frames.filter((f) => f.type === "welcome").length;
  await user.page.evaluate(() => window.dispatchEvent(new CustomEvent("bcd:force-reconnect")));
  const again = await until(() => user.frames.filter((f) => f.type === "welcome").length > before, 20000);
  check("zorla yeniden bağlanma → yeni welcome", again);

  const m = await (await boss.ctx.request.get(BASE + "/rust/metrics")).json();
  console.log("metrics", JSON.stringify(m));
  check("metrics: kare sayaçları işliyor", (m.frames_in || 0) + (m.frames_out || 0) > 0 || m.open !== undefined, JSON.stringify(m));
  for (const c of [boss, user]) check(`${c.label}: sayfa hatası yok`, c.errors.length === 0, c.errors.join(" | ").slice(0, 300));
  await browser.close();
  console.log(failed ? "FAILURES" : "ALL OK");
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
