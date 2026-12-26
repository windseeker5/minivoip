// Checks the owner's app (/app) without the Go server: renders it with sample
// calls (pages/app_test.go, TestAppPreview), serves those files and the real
// assets, and clicks through it in headless Chromium with a fake call socket
// (tabs, Available switch, voicemail playback, ringing, answer, decline,
// offline, phone and computer layouts). The real calls are in site.mjs.
// Run from the repo root: node tests/e2e/app.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, extname } from "node:path";
import { homedir, tmpdir } from "node:os";

const REPO = process.cwd();
const SHOTS = "tests/e2e/shots";
mkdirSync(SHOTS, { recursive: true });
const PRE = mkdtempSync(join(tmpdir(), "minivoip-app-"));
execFileSync("go", ["test", "./pages", "-run", "TestAppPreview", "-count=1"], { env: { ...process.env, MINIVOIP_PREVIEW: PRE }, stdio: "inherit" });
const npx = join(homedir(), ".npm/_npx");
const pw = readdirSync(npx).map((d) => join(npx, d, "node_modules/playwright-core")).find(existsSync);
const { chromium } = createRequire(import.meta.url)(pw);
const cache = join(homedir(), ".cache/ms-playwright");
const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();

// A one-second tone as the voicemail audio.
function wav() {
  const rate = 8000, n = rate * 3, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(3000 * Math.sin(i / 8)), 44 + i * 2);
  return b;
}
const types = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
const hits = [];
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  hits.push(req.method + " " + u.pathname);
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (code, type, data) => { res.writeHead(code, { "Content-Type": type }); res.end(data); };
    const pre = (f) => send(200, "text/html", readFileSync(join(PRE, f)));
    if (u.pathname === "/app") return pre(u.searchParams.has("empty") ? "app-empty.html" : u.searchParams.has("basic") ? "app-basic.html" : "app.html");
    if (u.pathname === "/app/calls") return pre("calls.html");
    if (u.pathname === "/login") return pre("login.html");
    if (/^\/voicemail\/\d+\/(delete|restore)$/.test(u.pathname)) { res.writeHead(303, { Location: "/app/calls" }); return res.end(); }
    if (u.pathname === "/app/account") {
      const f = new URLSearchParams(body.includes("Content-Disposition") ? "" : body);
      if (body.includes('name="business"\r\n\r\n\r\n')) return send(422, "text/plain", "Write your business name.");
      res.writeHead(204); return res.end();
    }
    if (u.pathname === "/dashboard/logo") return send(200, "application/json", '{"logo":"/assets/brand/app-icon-192.png"}');
    if (u.pathname === "/app/available") return pre("avail-" + new URLSearchParams(body).get("mode") + ".html");
    if (/^\/voicemail\/\d+\/audio$/.test(u.pathname)) return send(200, "audio/wav", wav());
    if (/^\/voicemail\/\d+\/listened$/.test(u.pathname)) { res.writeHead(204); return res.end(); }
    if (u.pathname === "/api/ice") return send(200, "application/json", '{"iceServers":[]}');
    if (u.pathname === "/sw.js") return send(200, "text/javascript", readFileSync(join(REPO, "assets/js/sw.js")));
    if (u.pathname === "/manifest.webmanifest") return send(200, "application/manifest+json", readFileSync(join(REPO, "assets/brand/manifest.webmanifest")));
    if (u.pathname.startsWith("/assets/")) {
      const f = join(REPO, u.pathname);
      if (existsSync(f)) return send(200, types[extname(f)] || "application/octet-stream", readFileSync(f));
    }
    send(404, "text/plain", "not found");
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({
  executablePath: join(cache, shell, "chrome-headless-shell-linux64/chrome-headless-shell"),
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});
const failures = [];
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failures.push(what); };
const errors = [];

async function open(w, h, path = "/app") {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, permissions: ["microphone"] });
  const sock = { sent: [], ws: null, refuse: false };
  await ctx.routeWebSocket(/\/ws/, (ws) => {
    if (sock.refuse) return ws.close();
    sock.ws = ws;
    ws.onMessage((m) => {
      const msg = JSON.parse(m);
      sock.sent.push(msg);
      if (msg.type === "hello") ws.send(JSON.stringify({ type: "ready" }));
    });
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE + path);
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.online === "true");
  return { page, sock };
}
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// --- phone ---------------------------------------------------------------
{
  const { page, sock } = await open(390, 844);
  check(await overflow(page) <= 0, "phone: no sideways scroll");
  check(await page.isVisible("text=Missed while you were away") && await page.isVisible("text=Yesterday"), "phone: calls grouped by day, in plain words");
  check((await page.textContent('[data-tab="calls"] [data-vm-count]')).trim() === "1" && (await page.textContent("[data-vm-chip]")).trim() === "1", "phone: the Calls tab and the Messages chip count 1 new message");
  check(await page.locator('.ap-tabs [role="tab"]').count() === 4 && /Greeting/.test(await page.innerText(".ap-tabs")) && /Account/.test(await page.innerText(".ap-tabs")), "phone: four tabs, Calls, Greeting, Room, Account");
  check(await page.isVisible(".ap-top .ap-avatar") && (await page.textContent(".ap-top .ap-avatar")).trim() === "JB", "phone: the business's initials sit top right (no logo yet)");
  // Headless Chromium can't get notifications: the band is honest about it.
  check((await page.evaluate(() => document.querySelector("[data-phone]").dataset.pushed)) === "false" && /Rings only while the app is open/.test(await page.innerText("[data-avail-state]")), "phone: no notifications here, so the band says it rings only while open");
  await page.screenshot({ path: `${SHOTS}/app-phone-band-amber.png` });
  await page.evaluate(() => { document.querySelector("[data-phone]").dataset.pushed = "true"; });
  check(/This phone rings/.test(await page.innerText("[data-avail-state]")) && await page.isVisible("[data-avail-btn]") && await page.isHidden("[data-avail-seg]"), "phone: with ringing on, the green band says this phone rings, with Change");
  await page.screenshot({ path: `${SHOTS}/app-phone-calls.png` });

  // Touch sizes: every button on the Calls screen is at least 44 px.
  const small = await page.evaluate(() => [...document.querySelectorAll('[data-panel="calls"] button, .ap-tabs button, .ap-top button')]
    .filter((b) => b.offsetParent).map((b) => [b.textContent.trim().slice(0, 20) || b.className, b.getBoundingClientRect()])
    .filter(([, r]) => r.height < 44 || r.width < 44).map(([n, r]) => `${n} ${Math.round(r.width)}x${Math.round(r.height)}`));
  check(small.length === 0, `phone: buttons are 44 px or more (${small.join(", ") || "all"})`);

  // Play the new voicemail from the call list.
  await page.click('[data-panel="calls"] [data-voicemail="3"] [data-play]');
  await page.waitForSelector('[data-panel="calls"] [data-voicemail="3"] .ap-play.is-playing');
  check(true, "phone: a voicemail plays in place");
  await page.waitForTimeout(400);
  check(hits.includes("POST /voicemail/3/listened"), "phone: playing marks it listened");
  check(await page.locator('[data-voicemail="3"] [data-new]').count() === 0 && await page.isHidden("[data-vm-count]"), "phone: “New message” and the tab's count clear");
  await page.click('[data-panel="calls"] [data-voicemail="3"] [data-play]');

  // The chips: Messages, Missed, All.
  await page.click('[data-filter="voicemail"]');
  check(await page.locator('[data-calls-box] .ap-row:visible').count() === 3 && await page.locator('[data-calls-box] .ap-row[data-kind="voicemail"]:visible').count() === 3, "phone: Messages shows the 3 messages only");
  await page.screenshot({ path: `${SHOTS}/app-phone-messages.png` });
  await page.click('[data-filter="missed"]');
  check(await page.locator('[data-calls-box] .ap-row:visible').count() === 2, "phone: Missed shows the missed calls");
  await page.click('[data-filter="all"]');
  check(await page.locator('[data-calls-box] .ap-row:visible').count() === 6, "phone: All shows everything again");

  // Every row opens: a call, then a message in a sheet; Back closes it.
  await page.click('[data-calls-box] .ap-row[data-kind="answered"] [data-open]');
  await page.waitForSelector("[data-detail-call]:visible");
  check(/You talked/.test(await page.textContent("[data-call-what]")) && /Book a room/.test(await page.textContent("[data-call-option]")), "phone: a call opens its details in a sheet");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/app-phone-call-sheet.png` });
  await page.goBack();
  await page.waitForSelector("[data-detail]", { state: "hidden" });
  check(true, "phone: Back closes the sheet");
  await page.click('[data-calls-box] [data-voicemail="2"] [data-open]');
  await page.waitForSelector("[data-detail-vm]:visible");
  check(/Message · 0:19/.test(await page.textContent("[data-vm-title]")) && await page.isVisible("[data-vm-play]"), "phone: a message opens with a big player");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/app-phone-message-sheet.png` });

  // Delete, then Undo.
  await page.click('[data-vm-delete] button[type="submit"]');
  await page.waitForSelector("[data-toast]:visible");
  check(hits.includes("POST /voicemail/2/delete") && /Message deleted/.test(await page.textContent("[data-toast]")) && await page.isHidden("[data-detail]"), "phone: Delete closes the sheet and offers Undo");
  await page.screenshot({ path: `${SHOTS}/app-phone-deleted.png` });
  await page.click("[data-undo]");
  await page.waitForFunction(() => /Message back/.test(document.querySelector("[data-toast]").textContent));
  check(hits.includes("POST /voicemail/2/restore"), "phone: Undo puts the message back");

  for (const tab of ["menu", "room", "me"]) {
    await page.click(`[role="tab"][data-tab="${tab}"]`);
    check(await page.isVisible(`[data-panel="${tab}"]`) && (await page.evaluate(() => location.hash)) === "#" + tab, `phone: ${tab} tab opens`);
    await page.screenshot({ path: `${SHOTS}/app-phone-${tab}.png`, fullPage: true });
  }
  check(await page.isHidden(".ap-top"), "phone: the corner logo is only on Calls");
  check(await page.isVisible("text=Log out") && await page.isVisible('[data-logo-pick] .ap-avatar.is-big'), "phone: the account has the big logo and Log out");
  check(await page.getAttribute('[data-panel="room"] [data-room-open]', "href") === "https://voip.example.com/room/joesbnb", "phone: the Room tab opens the meeting room");

  // Account: save the names; a new logo replaces the initials everywhere.
  await page.fill("#me-owner", "Joe");
  await page.click('[data-app-account] [type="submit"]');
  await page.waitForFunction(() => document.querySelector("[data-account-note]").textContent === "Saved.");
  check(hits.includes("POST /app/account"), "phone: the account saves without leaving");
  await page.fill("#me-business", "");
  await page.evaluate(() => document.querySelector("#me-business").removeAttribute("required"));
  await page.click('[data-app-account] [type="submit"]');
  await page.waitForFunction(() => /business name/.test(document.querySelector("[data-account-note]").textContent));
  check(true, "phone: an empty business name is refused in plain words");
  await page.fill("#me-business", "Joe's B&B");
  const png = readFileSync(join(REPO, "assets/brand/app-icon-192.png"));
  await page.setInputFiles("#app-logo", { name: "logo.png", mimeType: "image/png", buffer: png });
  await page.waitForSelector("[data-logo-crop][open]");
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/app-phone-logo-crop.png` });
  await page.click('[data-crop="use"]');
  await page.waitForFunction(() => document.querySelectorAll(".ap-avatar.has-logo img").length >= 3);
  check(hits.includes("POST /dashboard/logo") && await page.locator(".ap-tabs .ap-avatar.has-logo img").count() === 1, "phone: a new logo goes up and shows in the tab and the account");
  await page.screenshot({ path: `${SHOTS}/app-phone-me-logo.png`, fullPage: true });

  // Someone waits in the meeting room: an alert with Join, on every tab.
  check(await page.isHidden("[data-room-alert]"), "phone: no meeting room alert while nobody waits");
  sock.ws.send(JSON.stringify({ type: "room", names: ["Ana Roy"] }));
  await page.waitForSelector("[data-room-alert]:visible");
  check(/Ana Roy is waiting in your meeting room/.test(await page.textContent("[data-room-alert]")), "phone: the app says who waits in the meeting room");
  check(await overflow(page) <= 0, "phone: the meeting room alert fits");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/app-phone-room-waiting.png` });
  sock.ws.send(JSON.stringify({ type: "room" }));
  await page.waitForSelector("[data-room-alert]", { state: "hidden" });
  check(true, "phone: the alert goes away when nobody waits");
  check(!/Checking/.test(await page.textContent("[data-push-state]")), "phone: notification state is shown");
  await page.reload();
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.online === "true");
  check(await page.isVisible('[data-panel="me"]'), "phone: the tab survives a reload (#me)");
  await page.goto(BASE + "/app?old#messages");
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.online === "true");
  check(await page.isVisible('[data-panel="calls"]') && (await page.getAttribute('[data-filter="voicemail"]', "aria-pressed")) === "true", "phone: old #messages links open the calls showing messages");
  await page.click('[data-filter="all"]');

  // Honest band: amber when this phone won't ring with the app closed.
  await page.evaluate(() => { document.querySelector("[data-phone]").dataset.pushed = "false"; });
  check(/Rings only while the app is open/.test(await page.innerText("[data-avail-state]")) && await page.isVisible('[data-avail-state] [data-tab="me"]'), "phone: the band turns amber when ringing is off, with a way to fix it");
  await page.click('[data-avail-state] [data-tab="me"]');
  check(await page.isVisible('[data-panel="me"]'), "phone: “Turn on ringing” opens the account");
  await page.click('[role="tab"][data-tab="calls"]');
  await page.evaluate(() => { document.querySelector("[data-phone]").dataset.pushed = "true"; });

  // Available switch.
  await page.click("[data-avail-btn]");
  await page.screenshot({ path: `${SHOTS}/app-phone-available-menu.png` });
  await page.click('[data-avail-menu] [data-mode="pause"]');
  await page.waitForSelector('[data-avail-state][data-mode="pause"]');
  check(/Paused until/.test(await page.innerText("[data-avail-state]")), "phone: Pause for 1 hour shows until when");
  check(await overflow(page) <= 0, "phone: paused label fits");
  await page.screenshot({ path: `${SHOTS}/app-phone-paused.png` });
  await page.click("[data-avail-btn]");
  await page.click('[data-avail-menu] [data-mode="on"]');
  await page.waitForSelector('[data-avail-state][data-mode="on"]');

  // Incoming call, declined.
  sock.ws.send(JSON.stringify({ type: "incoming", id: "c1", option: "Book a room" }));
  await page.waitForSelector('[data-action="accept"]:visible');
  await page.waitForTimeout(1200);
  check(/Someone wants to talk to you/.test(await page.textContent("[data-call-title]")) && /They chose\s*Book a room/.test(await page.textContent("[data-call-sub]")), "phone: ringing says what the caller chose");
  const cd = await page.textContent("[data-countdown]");
  check(/Goes to voicemail in 0:2\d/.test(cd), `phone: countdown to voicemail (${cd})`);
  await page.screenshot({ path: `${SHOTS}/app-phone-ringing.png` });
  await page.click('[data-action="decline"]');
  await page.waitForTimeout(200);
  check(sock.sent.some((m) => m.type === "decline" && m.id === "c1") && await page.isHidden("[data-call-screen]"), "phone: Decline tells the server and closes");

  // Incoming call with no choice, answered, then the caller hangs up.
  sock.ws.send(JSON.stringify({ type: "incoming", id: "c2" }));
  await page.waitForSelector('[data-action="accept"]:visible');
  check(/A visitor on your website is calling/.test(await page.textContent("[data-call-sub]")), "phone: ringing without a choice");
  await page.click('[data-action="accept"]');
  await page.waitForFunction(() => document.querySelector('[data-action="hangup"]').offsetParent !== null);
  check(sock.sent.some((m) => m.type === "accept" && m.id === "c2"), "phone: Answer tells the server");
  await page.screenshot({ path: `${SHOTS}/app-phone-connecting.png` });
  await page.click('[data-action="mute"]');
  check((await page.getAttribute('[data-action="mute"]', "aria-pressed")) === "true", "phone: mute toggles");
  sock.ws.send(JSON.stringify({ type: "hangup", id: "c2" }));
  await page.waitForSelector("[data-call-screen]", { state: "hidden" });
  check(true, "phone: the caller hanging up closes the call screen");

  // The socket drops: the band goes grey after a moment.
  sock.refuse = true;
  await sock.ws.close();
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.offline === "true", null, { timeout: 6000 });
  check(/Offline/.test(await page.innerText("[data-avail-state]")) && await page.isHidden("[data-avail-btn]"), "phone: the band says offline when the connection drops");
  await page.screenshot({ path: `${SHOTS}/app-phone-offline.png` });
  sock.refuse = false;
  await page.waitForFunction(() => document.querySelector("[data-phone]").dataset.online === "true", null, { timeout: 8000 });
  check(!/Offline/.test(await page.innerText("[data-avail-state]")), "phone: reconnects and the band is back");
  await page.context().close();
}

// --- small phone, empty -------------------------------------------------
{
  const { page } = await open(360, 740, "/app?empty");
  check(await overflow(page) <= 0, "small phone: no sideways scroll");
  check(await page.isVisible("text=No calls yet"), "empty: friendly empty call list");
  await page.screenshot({ path: `${SHOTS}/app-phone-empty.png` });
  await page.context().close();
}

// --- log in ----------------------------------------------------------------
for (const [w, h, name] of [[390, 844, "phone"], [1280, 800, "desk"]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "/login");
  check(await page.isVisible("[data-app-login]") && await overflow(page) <= 0, `${name}: app log in fits`);
  await page.screenshot({ path: `${SHOTS}/app-${name}-login.png` });
  await ctx.close();
}

// --- computer --------------------------------------------------------------
{
  const { page, sock } = await open(1280, 800);
  check(await overflow(page) <= 0, "computer: no sideways scroll");
  check(await page.isVisible("text=Calls ring here"), "computer: the right side explains ringing");
  check(await page.isVisible("[data-avail-seg]") && await page.isHidden("[data-avail-btn]"), "computer: the band has Available, Pause 1 hour and Off");
  await page.screenshot({ path: `${SHOTS}/app-desk-calls.png` });
  await page.click('[data-avail-seg] [data-mode="pause"]');
  await page.waitForSelector('[data-avail-state][data-mode="pause"]');
  check(/Paused until/.test(await page.innerText("[data-avail-state]")) && (await page.getAttribute('[data-avail-seg] [data-mode="pause"]', "aria-pressed")) === "true", "computer: Pause 1 hour turns the band amber and says until when");
  await page.screenshot({ path: `${SHOTS}/app-desk-paused.png` });
  await page.click('[data-avail-seg] [data-mode="on"]');
  await page.waitForSelector('[data-avail-state][data-mode="on"]');
  await page.click('[data-panel="calls"] [data-voicemail="3"] [data-open]');
  check(await page.isVisible("[data-detail-vm]") && /New message · 0:42/.test(await page.textContent("[data-vm-title]")), "computer: a message opens on the right");
  check(/The caller chose\s*Book a room/.test(await page.textContent("[data-vm-option]")), "computer: it says what the caller chose");
  await page.click("[data-vm-play]");
  await page.waitForTimeout(1300);
  check(await page.evaluate(() => parseFloat(document.querySelector("[data-vm-bar]").style.width) > 0), "computer: the big player plays and shows progress");
  check(await page.evaluate(() => document.querySelectorAll("[data-vm-wave] i").length > 20 && document.querySelectorAll("[data-vm-wave] i.is-played").length > 0), "computer: the wave lights up as it plays");
  check(/^Message · 0:42/.test(await page.textContent("[data-vm-title]")), "computer: once played, it's no longer new");
  await page.screenshot({ path: `${SHOTS}/app-desk-voicemail.png` });
  await page.click("[data-vm-play]");
  sock.ws.send(JSON.stringify({ type: "incoming", id: "c3", option: "Book a room" }));
  await page.waitForSelector('[data-action="accept"]:visible');
  await page.waitForTimeout(500); // the screen slides in
  const box = await page.locator("[data-call-screen]").boundingBox();
  check(box && box.width === 1280 && box.height === 800, `computer: the call covers the whole window (${JSON.stringify(box)})`);
  await page.screenshot({ path: `${SHOTS}/app-desk-ringing.png` });
  await page.click('[data-action="decline"]');
  await page.evaluate(() => { document.hasFocus = () => false; });
  sock.ws.send(JSON.stringify({ type: "incoming", id: "c4", option: "Book a room" }));
  await page.waitForSelector('[data-action="accept"]:visible');
  await page.waitForFunction(() => /Incoming call/.test(document.title), null, { timeout: 3000 });
  check(true, "computer: behind other windows, the tab title flashes Incoming call");
  await page.click('[data-action="accept"]');
  await page.waitForFunction(() => document.querySelector('[data-action="hangup"]').offsetParent !== null);
  await page.screenshot({ path: `${SHOTS}/app-desk-talking.png` });
  await page.click('[data-action="hangup"]');
  check(sock.sent.some((m) => m.type === "hangup"), "computer: Hang up tells the server");
  await page.click('[data-filter="voicemail"]');
  check(await page.locator('[data-calls-box] .ap-row:visible').count() === 3 && await page.isVisible(".ap-detail"), "computer: Messages keeps the detail on the right");
  await page.screenshot({ path: `${SHOTS}/app-desk-messages.png` });
  await page.click('[role="tab"][data-tab="menu"]');
  check(await page.isHidden(".ap-detail"), "computer: what callers hear takes the page");
  check(await page.isVisible('[name="voicemail_audio"] ~ .hr-head [data-rec-start]') && await page.isVisible('[data-choice] summary'), "computer: the app can change what callers hear");
  await page.screenshot({ path: `${SHOTS}/app-desk-menu.png` });
  check(await page.isHidden(".ap-tab-me") && await page.isHidden(".ap-top"), "computer: the account stays at the bottom of the menu, not in the tabs");
  await page.click(".ap-acct");
  check(await page.isVisible('[data-panel="me"]') && await page.isVisible("text=Log out"), "computer: the account opens from the bottom of the menu");
  await page.screenshot({ path: `${SHOTS}/app-desk-me.png` });
  await page.context().close();
}

for (const e of errors) failures.push("browser error: " + e);
// --- The Android app: its version, and Update when a newer one is ready ---
for (const [mine, want, update] of [["0.3", "", false], ["", "Version 0.3 is ready", true]]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((v) => {
    window.MinivoipAndroid = { start() {}, settings() {}, clearRing() {} };
    if (v) window.MinivoipAndroid.version = () => v;
  }, mine);
  await ctx.routeWebSocket(/\/ws/, () => {});
  const page = await ctx.newPage();
  await page.goto(BASE + "/app#me");
  if (update) {
    const text = await page.textContent("[data-install-text]");
    check(text.includes(want) && await page.isVisible("[data-android-update]"), `android ${mine || "0.2"}: the account says “${text.trim()}” with Update to 0.3`);
    await page.screenshot({ path: `${SHOTS}/app-phone-update.png` });
  } else {
    check(await page.isHidden("[data-install-box]") && /minivoip for Android 0\.3/.test(await page.textContent("[data-app-version]")), "android 0.3, the latest: no Install card, the version at the foot");
    await page.screenshot({ path: `${SHOTS}/app-android-me.png`, fullPage: true });
  }
  await ctx.close();
}

// --- Answering from the Android app's ring screen -------------------------
// A browser never answers from the address: such a link could come from anyone,
// and would turn on the microphone without a tap. The app hands the call over
// once (takeAnswer; 0.3 only has the address).
for (const [kind, bridge, url, answered] of [
  ["browser", "", "/app?answer=c9", false],
  ["android 0.3", "old", "/app?answer=c9", true],
  ["android 0.4", "new", "/app", true],
  ["android 0.4, a link", "new-none", "/app?answer=c9", false],
]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  await ctx.addInitScript((bridge) => {
    if (!bridge) return;
    let pending = bridge === "new" ? "c9" : null;
    window.__ended = 0;
    window.MinivoipAndroid = { start() {}, settings() {}, clearRing() {}, callEnded() { window.__ended++; } };
    if (bridge !== "old") window.MinivoipAndroid.takeAnswer = () => { const p = pending; pending = null; return p; };
  }, bridge);
  const sent = [];
  let sock;
  await ctx.routeWebSocket(/\/ws/, (ws) => { sock = ws; ws.onMessage((m) => sent.push(JSON.parse(m).type)); ws.send(JSON.stringify({ type: "ready" })); });
  const page = await ctx.newPage();
  await page.goto(BASE + url);
  await page.waitForFunction(() => !location.search.includes("answer"));
  await page.waitForTimeout(300);
  sock.send(JSON.stringify({ type: "incoming", id: "c9" }));
  await page.waitForTimeout(800);
  check(sent.includes("accept") === answered, `${kind}: ${answered ? "answers the call" : "only rings, it doesn't answer"}`);
  await ctx.close();
}

// Over the lock screen: only the call shows, and the lock comes back when the
// call never arrives (the caller hung up as the owner tapped Answer).
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  await ctx.addInitScript(() => {
    let pending = "gone";
    window.__ended = 0;
    window.MinivoipAndroid = { start() {}, settings() {}, clearRing() {}, callEnded() { window.__ended++; }, takeAnswer() { const p = pending; pending = null; return p; } };
  });
  await ctx.routeWebSocket(/\/ws/, (ws) => { ws.send(JSON.stringify({ type: "ready" })); });
  const page = await ctx.newPage();
  await page.goto(BASE + "/app");
  await page.waitForTimeout(300);
  check(await page.locator(".ap.is-answering").count() === 1 && !(await page.isVisible(".ap-tabs")) && !(await page.isVisible('[data-tab="me"]')), "over the lock screen, the app's tabs and account are hidden");
  await page.screenshot({ path: `${SHOTS}/app-over-lock.png` });
  await page.waitForFunction(() => window.__ended > 0, null, { timeout: 10000 });
  check(true, "a call that never arrives gives the phone back to its lock screen");
  await ctx.close();
}

// --- Basic plan: no video tools, no Room tab ------------------------------
{
  const { page } = await open(390, 844, "/app?basic");
  check(await page.locator('[data-tab="room"]').count() === 0 && await page.locator('.ap-tabs [role="tab"]').count() === 3, "basic: three tabs, no Room");
  await page.goto(BASE + "/app?basic#room");
  check(await page.isVisible('[data-panel="calls"]'), "basic: a #room link opens the calls");
  check(await page.locator('[data-call-screen] [data-action="camera"], [data-call-screen] [data-action="board"]').count() === 0, "basic: calls have no Camera or Whiteboard");
  check(await overflow(page) <= 0, "basic: no sideways scroll");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/app-phone-room-basic.png` });
  await page.context().close();
}

console.log(failures.length ? `\n${failures.length} problem(s):\n- ${failures.join("\n- ")}` : "\nAll good.");
await browser.close();
server.close();
rmSync(PRE, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
