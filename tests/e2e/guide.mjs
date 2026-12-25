// The testers' setup guide (/install) and the admin page's invites, checked without the server.
// Renders them with `go test ./pages -run 'TestGuidePreview|TestAppPreview'`, serves them with the
// assets, then, headless:
// - takes the guide's pictures of our own screens (assets/guide/*.png: sign up, the app on a
//   computer and on a phone);
// - checks the guide in English and French at phone and computer width (no sideways scroll,
//   every picture loads, the QR code is the real site's), screenshots in shots/guide-*.png;
// - checks the admin page: the "Invite a tester" steps, and that "Copy in French/English" and a
//   row's "Invite FR/EN" put the right invite on the clipboard;
// - prints the guide to PDF in both languages: docs/tester-guide/minivoip-setup-{en,fr}.pdf.
// The QR code is fetched from https://voip.dresdell.com, so the PDF's code opens the real download.
// Run from the repo root: node tests/e2e/guide.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, extname } from "node:path";
import { homedir, tmpdir } from "node:os";

const REPO = process.cwd();
const SITE = "https://voip.dresdell.com";
const SHOTS = "tests/e2e/shots";
const PICS = "assets/guide";
const PDFS = "docs/tester-guide";
for (const d of [SHOTS, PDFS]) mkdirSync(d, { recursive: true });
const PRE = mkdtempSync(join(tmpdir(), "minivoip-guide-"));
execFileSync("go", ["test", "./pages", "-run", "TestGuidePreview|TestAppPreview", "-count=1"], { env: { ...process.env, MINIVOIP_PREVIEW: PRE, MINIVOIP_GUIDE_BASE: SITE }, stdio: "inherit" });
mkdirSync(PICS, { recursive: true }); // after the Go build: an empty folder can't be embedded
const npx = join(homedir(), ".npm/_npx");
const pw = readdirSync(npx).map((d) => join(npx, d, "node_modules/playwright-core")).find(existsSync);
const { chromium } = createRequire(import.meta.url)(pw);
const cache = join(homedir(), ".cache/ms-playwright");
const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();

const qr = await (await fetch(SITE + "/qr/android.svg")).text();
const types = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, type, data) => { res.writeHead(code, { "Content-Type": type }); res.end(data); };
  const pre = (f) => send(200, "text/html; charset=utf-8", readFileSync(join(PRE, f)));
  if (u.pathname === "/install") return pre(u.searchParams.get("lang") === "fr" ? "guide-fr.html" : "guide-en.html");
  if (u.pathname === "/admin/promo") return pre("admin.html");
  if (u.pathname === "/signup") return pre("signup.html");
  if (u.pathname === "/app") return pre("app.html");
  if (u.pathname === "/app/calls") return pre("calls.html");
  if (u.pathname === "/app/voicemails") return pre("voicemails.html");
  if (u.pathname === "/qr/android.svg") return send(200, "image/svg+xml", qr);
  if (u.pathname === "/api/ice") return send(200, "application/json", '{"iceServers":[]}');
  if (u.pathname === "/sw.js") return send(200, "text/javascript", readFileSync(join(REPO, "assets/js/sw.js")));
  if (u.pathname === "/manifest.webmanifest") return send(200, "application/manifest+json", readFileSync(join(REPO, "assets/brand/manifest.webmanifest")));
  if (u.pathname.startsWith("/assets/")) {
    const f = join(REPO, u.pathname);
    if (existsSync(f)) return send(200, types[extname(f)] || "application/octet-stream", readFileSync(f));
  }
  send(404, "text/plain", "not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: join(cache, shell, "chrome-headless-shell-linux64/chrome-headless-shell") });
const failures = [];
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failures.push(what); };
const errors = [];
async function open(w, h, path, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, ...opts });
  await ctx.routeWebSocket(/\/ws/, (ws) => ws.onMessage((m) => { if (JSON.parse(m).type === "hello") ws.send(JSON.stringify({ type: "ready" })); }));
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(path + ": " + e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(path + ": " + m.text()); });
  await page.goto(BASE + path);
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page };
}
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// --- the guide's pictures: our own screens -------------------------------
{
  const { ctx, page } = await open(1200, 800, "/signup", { deviceScaleFactor: 2 });
  check(await page.inputValue("#promo") === "JOE2026", "sign up: the invite's code is filled in");
  // Just the sign up card, so it reads at the guide's size.
  const box = await page.locator("main > div").first().boundingBox();
  const pad = 24;
  await page.screenshot({ path: `${PICS}/signup.png`, clip: { x: box.x - pad, y: Math.max(0, box.y - pad), width: box.width + 2 * pad, height: Math.min(800, box.height + 2 * pad) } });
  await ctx.close();
}
{
  const { ctx, page } = await open(1200, 800, "/app", { deviceScaleFactor: 2 });
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.online === "true");
  await page.screenshot({ path: `${PICS}/computer.png` });
  await ctx.close();
}
{
  const { ctx, page } = await open(390, 844, "/app", { deviceScaleFactor: 2 });
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.online === "true");
  await page.screenshot({ path: `${PICS}/phone.png` });
  await ctx.close();
}

// --- the guide, both languages, phone and computer -----------------------
for (const [lang, path] of [["en", "/install"], ["fr", "/install?lang=fr"]]) {
  for (const [w, h, name] of [[1280, 900, "desk"], [390, 844, "phone"]]) {
    const { ctx, page } = await open(w, h, path);
    check(await overflow(page) <= 0, `guide ${lang} ${name}: no sideways scroll`);
    const broken = await page.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.src));
    check(broken.length === 0, `guide ${lang} ${name}: every picture loads ${broken.join(" ")}`);
    check(await page.locator("[data-guide-step]").count() === 4, `guide ${lang} ${name}: four steps`);
    check((await page.innerText("main")).includes(SITE + "/download/minivoip.apk"), `guide ${lang} ${name}: the Android address is the real site's`);
    const small = await page.evaluate(() => [...document.querySelectorAll("main p, main li, main code")].filter((e) => parseFloat(getComputedStyle(e).fontSize) < 13).length);
    check(small === 0, `guide ${lang} ${name}: no text under 13px`);
    await page.screenshot({ path: `${SHOTS}/guide-${lang}-${name}.png`, fullPage: true });
    if (name === "desk") {
      await page.emulateMedia({ media: "print" });
      await page.pdf({ path: `${PDFS}/minivoip-setup-${lang}.pdf`, format: "Letter", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "16mm", right: "16mm" } });
      check(true, `guide ${lang}: printed to ${PDFS}/minivoip-setup-${lang}.pdf`);
    }
    await ctx.close();
  }
}
{
  const { ctx, page } = await open(1280, 900, "/install");
  await page.click("text=Français");
  check(page.url().endsWith("/install?lang=fr") && await page.isVisible("text=Installer minivoip, étape par étape"), "guide: Français opens the French guide");
  await ctx.close();
}

// --- the admin page's invites --------------------------------------------
for (const [w, h, name] of [[1280, 900, "desk"], [390, 844, "phone"]]) {
  const { ctx, page } = await open(w, h, "/admin/promo", { permissions: ["clipboard-read", "clipboard-write"] });
  check(await overflow(page) <= 0, `admin ${name}: no sideways scroll`);
  check(await page.isVisible("#invite >> text=Invite a tester") && await page.isVisible("#invite >> text=Google Play Console"), `admin ${name}: the "Invite a tester" steps, with Google Play's testers`);
  const want = (code, fr) => page.getAttribute(`#invite-${fr ? "fr" : "en"}-${code}`, "data-value");
  await page.click('[data-fresh-invite] [data-copy="invite-fr-JOE2026"]');
  check(await page.evaluate(() => navigator.clipboard.readText()) === await want("JOE2026", true), `admin ${name}: "Copy in French" copies the new code's invite`);
  check(await page.isVisible('[data-fresh-invite] [data-copy="invite-fr-JOE2026"] >> text=Copied'), `admin ${name}: the button says Copied`);
  await page.click('[data-promo="FAMILLE"] [data-copy="invite-en-FAMILLE"]');
  const en = await page.evaluate(() => navigator.clipboard.readText());
  check(en === await want("FAMILLE", false) && en.includes(SITE + "/signup?code=FAMILLE") && en.includes(SITE + "/install"), `admin ${name}: a row's EN copies its invite, with the sign up link and the guide`);
  check(await page.locator('[data-promo="OLD"] [data-copy]').count() === 0, `admin ${name}: a revoked code has no invite`);
  await page.screenshot({ path: `${SHOTS}/admin-invite-${name}.png`, fullPage: true });
  await ctx.close();
}

check(errors.length === 0, "no script errors " + errors.join(" | "));
await browser.close();
server.close();
rmSync(PRE, { recursive: true, force: true });
console.log(failures.length ? `\n${failures.length} failed` : "\nall passed");
process.exit(failures.length ? 1 : 0);
