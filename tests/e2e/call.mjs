// Checks the visitor's call window (/call/<line>) without the Go server:
// renders it with sample lines (pages/call_test.go, TestCallPreview), serves
// those files and the real assets, and clicks through every step in headless
// Chromium with a fake call socket: the menu as a call screen with its words
// written out, a "play" answer, a page to open, ringing, "Leave a message now",
// recording, Hang up sends it, a failed send and its retry, no answer, microphone blocked, phone, computer
// and a phone zoomed to 200%. The card on a business's website (w.js on a
// fake site at another address): one click, the menu starts by itself, the
// card shrinks to a bar while ringing, opens again, closes. Lines taking notes: told in writing, never out loud,
// on every path, before anything is recorded, in the account's language. Nothing reaches a real phone. The real calls
// are in site.mjs.
// Run from the repo root: node tests/e2e/call.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, extname } from "node:path";
import { homedir, tmpdir } from "node:os";

const REPO = process.cwd();
const SHOTS = "tests/e2e/shots";
mkdirSync(SHOTS, { recursive: true });
const PRE = mkdtempSync(join(tmpdir(), "minivoip-call-"));
execFileSync("go", ["test", "./pages", "-run", "TestCallPreview", "-count=1"], { env: { ...process.env, MINIVOIP_PREVIEW: PRE }, stdio: "inherit" });
const npx = join(homedir(), ".npm/_npx");
const pw = readdirSync(npx).map((d) => join(npx, d, "node_modules/playwright-core")).find(existsSync);
const { chromium } = createRequire(import.meta.url)(pw);
const cache = join(homedir(), ".cache/ms-playwright");
const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();

const types = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
const pages = { "/call/auberge": "call.html", "/call/omt": "call-one.html", "/call/many": "call-many.html",
  "/call/notes": "call-notes.html", "/call/notes-en": "call-notes-en.html", "/call/notes-rec": "call-notes-rec.html", "/call/notes-none": "call-notes-none.html" };
const uploads = [];
let vmStatus = 204;
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const send = (code, type, data) => { res.writeHead(code, { "Content-Type": type }); res.end(data); };
    if (pages[u.pathname]) return send(200, "text/html", readFileSync(join(PRE, pages[u.pathname])));
    if (u.pathname === "/w.js") return send(200, "text/javascript", readFileSync(join(REPO, "assets/js/w.js")));
    if (u.pathname === "/api/status/auberge") res.setHeader("Access-Control-Allow-Origin", "*");
    if (u.pathname === "/api/status/auberge") return send(200, "application/json", JSON.stringify({ here: true, business: "Auberge des Pins", owner: "Marie", initials: "AP", call: "/call/auberge" }));
    if (u.pathname === "/api/voicemail") {
      uploads.push({ status: vmStatus, bytes: Buffer.concat(chunks).length });
      res.writeHead(vmStatus);
      return res.end();
    }
    if (u.pathname === "/api/ice") return send(200, "application/json", '{"iceServers":[]}');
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
  // plain-site.test is the fake site under a name that isn't this machine's, so plain http there isn't secure.
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--host-resolver-rules=MAP plain-site.test 127.0.0.1"],
});
const failures = [];
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failures.push(what); };
const errors = [];

// open loads a call window with a fake call socket: "call" gets "ringing",
// "voicemail" gets a voicemail pass; the test sends the rest.
async function open(w, h, path, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: opts.scale || 1, permissions: opts.noMic ? [] : ["microphone"] });
  // A fake browser voice, 30 ms a letter with word boundaries, so the timing
  // is the same on every machine.
  await ctx.addInitScript(() => {
    let cur = null;
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
      speak(u) {
        cur = u;
        (window.__said = window.__said || []).push({ text: u.text, lang: u.lang });
        if (u.onstart) u.onstart({});
        for (const m of u.text.matchAll(/\S+/g)) setTimeout(() => { if (cur === u && u.onboundary) u.onboundary({ charIndex: m.index }); }, m.index * 30);
        setTimeout(() => { if (cur === u) { cur = null; if (u.onend) u.onend({}); } }, u.text.length * 30 + 100);
      },
      cancel() { if (cur) { const u = cur; cur = null; if (u.onerror) u.onerror({}); } },
    } });
  });
  if (opts.noMic) await ctx.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError")); });
  const sock = { sent: [], ws: null };
  await ctx.routeWebSocket(/\/ws/, (ws) => {
    sock.ws = ws;
    ws.onMessage((m) => {
      const msg = JSON.parse(m);
      sock.sent.push(msg);
      if (msg.type === "call") ws.send(JSON.stringify({ type: "ringing", id: "c1" }));
      if (msg.type === "voicemail") ws.send(JSON.stringify({ type: "voicemail", token: "t1" }));
    });
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource|fonts/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE + path, { referer: opts.referer });
  return { page, sock, ctx };
}
const settle = (p) => p.waitForTimeout(600); // the view fades in
const until = async (ok, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (ok()) return true; return ok(); };
const state = (p) => p.evaluate(() => document.querySelector("[data-call]").dataset.state);
const waitState = (p, s, timeout = 20000) => p.waitForFunction((s) => document.querySelector("[data-call]").dataset.state === s, s, { timeout });
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const visibleMute = (p) => p.locator('.cw-round[data-action="mute"]').isVisible();
// The bounding boxes of the visible buttons that stick out of the window.
const clipped = (p) => p.evaluate(() => [...document.querySelectorAll("button, a")].filter((b) => b.offsetParent).filter((b) => {
  const r = b.getBoundingClientRect();
  return r.left < -1 || r.right > window.innerWidth + 1;
}).map((b) => b.textContent.trim() || b.getAttribute("aria-label")));

for (const [name, w, h] of [["phone", 390, 844], ["desk", 1280, 860]]) {
  const { page, sock, ctx } = await open(w, h, "/call/auberge", { referer: "https://auberge.example/rooms" });
  check(await overflow(page) <= 0, `${name}: no sideways scroll`);
  check(await page.getAttribute('[data-show="idle"] [data-back]', "href") === "https://auberge.example/rooms", `${name}: "Back to the website" goes to the page the visitor came from`);
  check(await page.isVisible("text=your browser will ask to use your microphone"), `${name}: the start says the microphone will be asked for`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-1-start.png` });

  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.waitForTimeout(1500);
  // Like a phone's call screen: who, and the call's time; no words lighting up.
  check(await page.isVisible('[data-show="menu"] .cw-call-name') && /^0:0[12]$/.test(await page.textContent('[data-show="menu"] [data-call-time]')), `${name}: the menu reads as a call: the name and the call's time (${await page.textContent('[data-show="menu"] [data-call-time]')})`);
  check(await page.isVisible("[data-words]") && /reached Auberge/.test(await page.textContent("[data-words]")) && !(await page.locator("[data-words] span[class]").count()) && !(await page.locator("[data-wave]").count()), `${name}: the welcome is written out, still: no word lights up, no wave`);
  check(await page.isVisible('[data-show="menu"] [data-action="hangup"]'), `${name}: a round red Hang up from the start`);
  check(!(await visibleMute(page)), `${name}: no Mute before the call`);
  check(!(await page.isVisible("text=Connected")), `${name}: the menu doesn't claim someone answered`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-2-menu.png` });

  // A "play" choice: its answer is written out, then the menu stays.
  await page.click('[data-key="2"]');
  check(/Hours and directions/.test(await page.textContent("[data-menu-status]")), `${name}: the chosen answer's name shows`);
  await page.waitForFunction(() => /Anything else/.test(document.querySelector("[data-menu-status]").textContent), null, { timeout: 15000 });
  check(await state(page) === "menu", `${name}: after an answer, the menu stays for another choice`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-3-answer.png` });

  // Ring: hold message, then ringing with the countdown.
  await page.click('[data-key="1"]');
  await waitState(page, "ringing");
  check(await until(() => sock.sent.some((m) => m.type === "call" && m.option === "Book a room")), `${name}: the call is placed with the choice`);
  check(/^0:(30|29|28)$/.test(await page.textContent("[data-ring-count]")), `${name}: the countdown to voicemail shows (${await page.textContent("[data-ring-count]")})`);
  check(/You chose: Book a room/.test(await page.textContent("[data-ring-choice]")), `${name}: ringing says what was chosen`);
  check(!(await visibleMute(page)), `${name}: no Mute while ringing`);
  await page.waitForTimeout(600);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-4-ringing.png` });

  // Leave a message now: hang up the ringing, get a voicemail pass.
  await page.click('[data-action="leave-message"]');
  await waitState(page, "voicemail");
  const after = sock.sent.slice(-2).map((m) => m.type).join(",");
  check(after === "hangup,voicemail", `${name}: "Leave a message now" stops the ringing and asks for voicemail (${after})`);
  check(/name and phone number/.test(await page.textContent(".cw-rec-tip")) && await page.isVisible("[data-vm-words]") && !(await page.locator("[data-vm-words] span[class]").count()), `${name}: the voicemail greeting is written out, still`);
  check(await page.isVisible("[data-vm-hangup]") && !(await page.locator('[data-action="send-message"], [data-action="restart-message"]').count()), `${name}: the message has Hang up, no Send or Start over`);
  await waitState(page, "recording", 15000);
  await page.waitForTimeout(2200);
  check(/^0:0[12] of 2:00$/.test(await page.textContent("[data-rec-time]")), `${name}: the recording shows its time and the 2 minute limit (${await page.textContent("[data-rec-time]")})`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-5-recording.png` });
  await page.click("[data-vm-hangup]");
  await waitState(page, "ended", 10000);
  check(/Message sent to Marie/.test(await page.textContent("[data-end-title]")), `${name}: hanging up sends the message, like a phone`);
  check(uploads.length > 0 && uploads[uploads.length - 1].status === 204, `${name}: the message was uploaded`);
  check(await page.isVisible('[data-show="ended"] [data-back]'), `${name}: the end offers "Back to the website"`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-6-sent.png` });

  // A page to open: it opens at once, from the press itself, and the call goes on.
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  const [opened] = await Promise.all([ctx.waitForEvent("page", { timeout: 5000 }), page.click('[data-key="3"]')]);
  check(opened.url().startsWith("https://example.com/rooms") || (await opened.evaluate(() => location.href).catch(() => "")).includes("example.com"), `${name}: a link choice opens the page at once (${opened.url()})`);
  await opened.close();
  await page.waitForFunction(() => /Anything else/.test(document.querySelector("[data-menu-status]").textContent), null, { timeout: 15000 });
  check(await state(page) === "menu" && !(await page.isVisible("[data-open-link]")), `${name}: and the call goes on, no extra button`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-7-link.png` });
  await page.click('[data-show="menu"] [data-action="hangup"]');
  await waitState(page, "ended");

  // No answer: straight to voicemail; a failed send keeps the message.
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await waitState(page, "ringing");
  sock.ws.send(JSON.stringify({ type: "no-answer", id: "c1", token: "t2" }));
  await waitState(page, "voicemail");
  check(/can't answer right now/.test(await page.textContent("[data-vm-words]")), `${name}: no answer plays the voicemail words`);
  await waitState(page, "recording", 15000);
  await page.waitForTimeout(1200);
  vmStatus = 500;
  await page.click("[data-vm-hangup]");
  await waitState(page, "ended", 10000);
  check(await page.isVisible('[data-action="retry-send"]') && /wasn't sent/.test(await page.textContent("[data-end-title]")), `${name}: a failed send says so and offers to try again`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-8-unsent.png` });
  vmStatus = 204;
  await page.click('[data-action="retry-send"]');
  await page.waitForFunction(() => /Message sent/.test(document.querySelector("[data-end-title]").textContent), null, { timeout: 10000 });
  check(true, `${name}: "Try sending again" sends the same message`);

  // Limits (web/limits.go): enough messages for now.
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await waitState(page, "ringing");
  sock.ws.send(JSON.stringify({ type: "limited", id: "c1" }));
  await waitState(page, "ended");
  check(/try again later/.test(await page.textContent("[data-end-title]")), `${name}: past the limit, no voicemail: "Please try again later"`);
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await waitState(page, "ringing");
  sock.ws.send(JSON.stringify({ type: "no-answer", id: "c1", token: "t3" }));
  await waitState(page, "recording", 15000);
  await page.waitForTimeout(1200);
  vmStatus = 429;
  await page.click("[data-vm-hangup]");
  await waitState(page, "ended", 10000);
  check(/try again later/.test(await page.textContent("[data-end-title]")) && !(await page.isVisible('[data-action="retry-send"]')),
    `${name}: a message refused by the limit says to try later, without "Try sending again"`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-8-limited.png` });
  vmStatus = 204;

  // On another call: straight to the message, saying so first, like a phone.
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await waitState(page, "ringing");
  sock.ws.send(JSON.stringify({ type: "busy", id: "c9", token: "t4" }));
  await waitState(page, "voicemail");
  check(/^Marie is on another call\. .*can't answer right now/.test(await page.textContent("[data-vm-words]")), `${name}: a busy line offers a message, saying so first`);
  await waitState(page, "recording", 15000);
  await page.waitForTimeout(1200);
  await page.click("[data-vm-hangup]");
  await waitState(page, "ended", 10000);
  check(/Message sent/.test(await page.textContent("[data-end-title]")), `${name}: and the message is sent`);

  // Answered: connecting, then the talking view with Mute.
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await waitState(page, "ringing");
  sock.ws.send(JSON.stringify({ type: "accepted", id: "c1" }));
  await waitState(page, "connecting");
  check(/Connecting/.test(await page.textContent("[data-ring-title]")) && !(await page.isVisible("[data-ring-box]")), `${name}: answering shows "Connecting…"`);
  // The fake socket can't carry a real connection: show the talking view as call.js does.
  await page.evaluate(() => {
    const r = document.querySelector("[data-call]");
    r.dataset.state = "talking";
    r.querySelectorAll("[data-show]").forEach((e) => (e.hidden = e.dataset.show.split(" ").indexOf("talking") === -1));
    r.querySelector("[data-timer]").textContent = "2:14";
  });
  check(await visibleMute(page), `${name}: Mute shows during the call`);
  await page.waitForTimeout(500);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-9-talking.png` });
  await page.keyboard.press("Escape");
  await waitState(page, "ended");
  check(sock.sent[sock.sent.length - 1].type === "hangup", `${name}: Escape hangs up`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-10-ended.png` });

  // Ctrl+2 is the browser's (switch tab), not a choice.
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.keyboard.press("Control+2");
  await page.waitForTimeout(200);
  check(!/Hours/.test(await page.textContent("[data-menu-status]")), `${name}: Ctrl+2 doesn't pick a choice`);
  await page.keyboard.press("2");
  check(/Hours and directions/.test(await page.textContent("[data-menu-status]")), `${name}: the 2 key picks choice 2`);
  check(await overflow(page) <= 0, `${name}: no sideways scroll on the menu`);
  await ctx.close();
}

// Microphone blocked: how to allow it, and Try again.
{
  const { page, ctx } = await open(390, 844, "/call/auberge", { noMic: true });
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await page.waitForSelector("[data-mic-help]:visible", { timeout: 5000 });
  check(await state(page) === "menu" && await page.isVisible('[data-action="retry-mic"]'), "phone: a blocked microphone says how to allow it, with Try again");
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-phone-mic-blocked.png` });
  await ctx.close();
}

// Without a referrer (QR code, typed link): no Back button.
{
  const { page, ctx } = await open(390, 844, "/call/omt");
  check(!(await page.isVisible("[data-back]")), "phone: no Back button when nothing sent the visitor here");
  check(await page.isVisible("text=Live call") === false, "phone: the start doesn't show choices");
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.waitForTimeout(800);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-phone-one-choice.png` });
  await ctx.close();
}

// A long name and seven choices; a phone zoomed to 200% (195 px wide).
for (const [name, w, h, scale] of [["many", 390, 844, 1], ["zoom", 195, 422, 2]]) {
  const { page, ctx } = await open(w, h, name === "zoom" ? "/call/auberge" : "/call/many", { scale });
  check(await overflow(page) <= 0 && !(await clipped(page)).length, `${name}: start fits (${await clipped(page)})`);
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.waitForTimeout(600);
  check(await overflow(page) <= 0 && !(await clipped(page)).length, `${name}: menu fits, nothing cut off (${await clipped(page)})`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-menu.png`, fullPage: true });
  await page.evaluate(() => {
    const r = document.querySelector("[data-call]");
    r.dataset.state = "talking";
    r.querySelectorAll("[data-show]").forEach((e) => (e.hidden = e.dataset.show.split(" ").indexOf("talking") === -1));
  });
  check(!(await clipped(page)).length, `${name}: Mute and Hang up fit (${await clipped(page)})`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-${name}-talking.png`, fullPage: true });
  await ctx.close();
}

// Notes on ------------------------------------------------------------------
const said = (p) => p.evaluate(() => window.__said || []);
const FR_CALL = "Votre conversation ou votre message sera enregistré";
const FR_MESSAGE = "Votre message sera enregistré";
{
  const { page, ctx } = await open(1280, 860, "/call/auberge");
  check((await page.locator("[data-notice]").count()) === 0, "notes off: no line about them");
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.waitForTimeout(300);
  check(!(await said(page)).some((u) => /enregistr|recorded/.test(u.text)), "notes off: nothing said about them");
  await ctx.close();
}
for (const [name, w, h] of [["phone", 390, 844], ["small", 320, 568], ["desk", 1280, 860]]) {
  const { page, ctx } = await open(w, h, "/call/notes");
  const shown = () => page.locator("[data-notice]:visible");
  check((await shown().textContent()).includes(FR_CALL) && (await shown().getAttribute("lang")) === "fr-CA", `${name}: the start says so, in French, before Call is pressed`);
  check(await overflow(page) <= 0 && !(await clipped(page)).length, `${name}: the start still fits (${await clipped(page)})`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-notes-${name}-1-start.png` });
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.waitForTimeout(400);
  check(!(await said(page)).some((u) => u.text.includes(FR_CALL)), `${name}: no voice says it`);
  check((await shown().textContent()).includes(FR_CALL), `${name}: the menu keeps the line in sight`);
  check(await overflow(page) <= 0 && !(await clipped(page)).length, `${name}: the menu still fits (${await clipped(page)})`);
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-notes-${name}-2-menu.png`, fullPage: true });
  await ctx.close();
}
{
  // Pressing a choice goes straight to the call; the line stays in sight.
  const { page, sock, ctx } = await open(390, 844, "/call/notes");
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="1"]');
  await page.waitForTimeout(200);
  await waitState(page, "ringing");
  check((await page.locator("[data-notice]:visible").textContent()).includes(FR_CALL), "ringing keeps the line in sight");
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-notes-ringing.png` });
  check(sock.sent.some((m) => m.type === "call"), "then it rings");
  await page.evaluate(() => {
    const r = document.querySelector("[data-call]");
    r.dataset.state = "talking";
    r.querySelectorAll("[data-show]").forEach((e) => (e.hidden = e.dataset.show.split(" ").indexOf("talking") === -1));
  });
  check(sock.sent.find((m) => m.type === "call").told === true, "the call tells the server this caller was told");
  check((await page.locator("[data-notice]:visible").textContent()).includes("Cet appel est enregistré"), "on the call, it says the call is being recorded");
  check(!(await clipped(page)).length, "and the buttons still fit");
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-notes-talking.png`, fullPage: true });
  await ctx.close();
}
{
  // The voicemail path: written, not said, and the tone comes after the owner's words.
  const { page, ctx } = await open(390, 844, "/call/notes");
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.click('[data-key="4"]');
  await waitState(page, "voicemail");
  check((await page.locator("[data-notice]:visible").textContent()).includes(FR_MESSAGE), "the voicemail step keeps the line in sight");
  await settle(page);
  await page.screenshot({ path: `${SHOTS}/call-notes-voicemail.png` });
  check(await state(page) === "voicemail", "nothing is recording yet");
  await waitState(page, "recording");
  check(!(await said(page)).some((u) => u.text.includes(FR_MESSAGE)), "no voice says it before the tone");
  check((await page.locator("[data-notice]:visible").textContent()).includes(FR_MESSAGE), "recording keeps the line in sight");
  await ctx.close();
}
{
  // The owner's own recorded welcome comes first, with no voice before it.
  const { page, ctx } = await open(390, 844, "/call/notes-rec");
  const asked = [];
  page.on("request", (r) => { if (r.url().includes("/prompt/")) asked.push(r.url()); });
  await page.click('[data-action="call"]:visible');
  await waitState(page, "menu");
  await page.waitForTimeout(300);
  check(asked.length > 0 && !(await said(page)).some((u) => u.text.includes(FR_CALL)), "a recorded welcome plays right away");
  await ctx.close();
}
{
  const { page, ctx } = await open(390, 844, "/call/notes-en");
  check((await page.locator("[data-notice]:visible").textContent()).includes("Your conversation or message will be recorded") && (await page.locator("[data-notice]:visible").getAttribute("lang")) === "en-US", "an English account says it in English");
  await ctx.close();
}
{
  const { page, ctx } = await open(390, 844, "/call/notes-none");
  check((await page.locator("[data-notice]").count()) === 0, "a menu that records nothing says nothing");
  await ctx.close();
}

// ------------------------------------------------------------ the card on a website
// A business's site at another address, with the button pasted in.
const site = createServer((req, res) => {
  const headers = { "Content-Type": "text/html; charset=utf-8" };
  if (req.url.includes("nomic")) headers["Permissions-Policy"] = "microphone=()";
  res.writeHead(200, headers);
  res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Auberge des Pins</title>
    <style>body{margin:0;font:18px Georgia,serif;background:#1b1311;color:#f3ece6}h1{font-size:64px;margin:120px 7vw 16px}p{margin:0 7vw 1200px;max-width:36ch}</style></head>
    <body><h1>Auberge des Pins</h1><p>Rooms by the lake. Our own fonts and colours must not touch the call.</p>
    <script src="${BASE}/w.js" data-line="auberge" async></script></body></html>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const SITE = `http://127.0.0.1:${site.address().port}/`;
const cardFrame = (p) => p.frames().find((f) => f.url().includes("/call/auberge?card"));
const cardBox = (p) => p.evaluate(() => {
  const r = document.querySelector("[data-minivoip]").shadowRoot;
  const c = r.querySelector(".call"), v = r.querySelector(".veil"), b = c.getBoundingClientRect();
  return { open: !c.hidden, bar: c.classList.contains("bar"), veil: !v.hidden && /blur/.test(getComputedStyle(v).backdropFilter),
    top: b.top, bottom: b.bottom, left: b.left, right: b.right, h: b.height, w: b.width, scroll: document.documentElement.style.overflow };
});
for (const [name, w, h] of [["desk", 1280, 860], ["phone", 390, 844]]) {
  const { page, sock, ctx } = await open(w, h, "/call/auberge");
  await page.goto(SITE);
  await page.waitForSelector("[data-minivoip] .btn", { state: "visible" });
  await page.click("[data-minivoip] .btn");
  const frame = await until(() => cardFrame(page), 5000) && cardFrame(page);
  check(!!frame && ctx.pages().length === 1, `${name} website: one click opens the call on the website itself, no new window`);
  await frame.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "menu", null, { timeout: 5000 });
  check(true, `${name} website: the menu starts by itself, no second click`);
  await page.waitForTimeout(700);
  let box = await cardBox(page);
  check(box.open && box.veil && box.scroll === "hidden" && !box.bar, `${name} website: the site behind is blurred and still (${JSON.stringify(box)})`);
  check(box.top >= 0 && box.bottom <= h && box.left >= 0 && box.right <= w && h - box.bottom <= 30, `${name} website: the card sits at the bottom, inside the window`);
  const inner = await frame.evaluate(() => [document.documentElement.scrollHeight, innerHeight]);
  check(inner[0] <= inner[1] + 1, `${name} website: the card is as tall as what it shows (${inner})`);
  check(await page.evaluate(() => document.documentElement.scrollWidth) <= w, `${name} website: no sideways scroll`);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/card-${name}-1-menu.png` });
  await frame.click('[data-key="1"]');
  await frame.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "ringing", null, { timeout: 8000 });
  await page.waitForTimeout(600);
  box = await cardBox(page);
  check(box.bar && !box.veil && box.h < 90 && box.scroll === "", `${name} website: ringing, the card becomes a slim bar and the site is usable (${Math.round(box.h)}px)`);
  check(await page.evaluate(() => { const r = document.querySelector("h1").getBoundingClientRect(); return document.elementFromPoint(r.left + 20, r.top + r.height / 2) === document.querySelector("h1"); }), `${name} website: the site under it can be clicked`);
  check(await frame.isVisible('text=Ringing Marie…') && await frame.isVisible("text=Book a room"), `${name} website: the bar says who is ringing and the choice`);
  await page.screenshot({ path: `${SHOTS}/card-${name}-2-ringing.png` });
  await frame.click('[data-action="expand"]');
  await page.waitForTimeout(500);
  box = await cardBox(page);
  check(!box.bar && box.veil && await frame.isVisible("text=Leave a message now"), `${name} website: the arrow opens the whole call again`);
  await page.screenshot({ path: `${SHOTS}/card-${name}-3-open.png` });
  await frame.click('[data-action="collapse"]');
  await page.waitForTimeout(400);
  check((await cardBox(page)).bar, `${name} website: and makes it small again`);
  // On the line (shown as the call would show it).
  await frame.evaluate(() => {
    const r = document.querySelector("[data-call]");
    r.dataset.state = "talking";
    r.querySelectorAll("[data-show]").forEach((e) => (e.hidden = e.dataset.show.split(" ").indexOf("talking") === -1));
  });
  check(await frame.isVisible('[data-bar] [data-action="mute"]') && await frame.isVisible("[data-bar] [data-timer]"), `${name} website: on the line, the bar has Mute and the time`);
  await page.screenshot({ path: `${SHOTS}/card-${name}-4-talking.png` });
  await frame.evaluate(() => { document.querySelector("[data-call]").dataset.state = "ringing"; });
  await frame.click('[data-bar] [data-action="hangup"]');
  await frame.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "ended");
  await page.waitForTimeout(400);
  box = await cardBox(page);
  check(box.bar && !box.veil && sock.sent.some((m) => m.type === "hangup") && await frame.isVisible("text=Call ended") && !(await frame.isVisible('[data-bar] [data-action="hangup"]')), `${name} website: Hang up ends it: "Call ended" in the bar, no buttons`);
  await page.screenshot({ path: `${SHOTS}/card-${name}-5-ended.png` });
  const gone = await until(() => !cardFrame(page), 4000);
  await page.waitForTimeout(300);
  const back = { gone, scroll: (await cardBox(page)).scroll, btn: await page.isVisible("[data-minivoip] .btn") };
  check(back.gone && back.scroll === "" && back.btn, `${name} website: 2 seconds later it's gone and the page is back (${JSON.stringify(back)})`);
  // A message: Hang up sends it, "✓ Message sent" in the bar, then gone.
  await page.click("[data-minivoip] .btn");
  await until(() => cardFrame(page), 5000);
  let vm = cardFrame(page);
  await vm.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "menu");
  await vm.click('[data-key="4"]');
  await vm.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "recording", null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  await vm.click("[data-vm-hangup]");
  await vm.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "ended", null, { timeout: 10000 });
  await page.waitForTimeout(400);
  check((await cardBox(page)).bar && /✓ Message sent/.test(await vm.textContent("[data-bar-end]")), `${name} website: a message ends as "✓ Message sent" in the bar`);
  await page.screenshot({ path: `${SHOTS}/card-${name}-6-sent.png` });
  check(await until(() => !cardFrame(page), 4000), `${name} website: then the card goes by itself`);
  // A message that didn't go up: a card with only "Try sending again".
  await page.click("[data-minivoip] .btn");
  await until(() => cardFrame(page), 5000);
  vm = cardFrame(page);
  await vm.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "menu");
  await vm.click('[data-key="4"]');
  await vm.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "recording", null, { timeout: 15000 });
  await page.waitForTimeout(1200);
  vmStatus = 500;
  await vm.click("[data-vm-hangup]");
  await vm.waitForFunction(() => document.querySelector("[data-call]").dataset.endKind === "unsent" || document.querySelector("[data-end-kind]").dataset.endKind === "unsent", null, { timeout: 10000 });
  await page.waitForTimeout(2600);
  const unsent = { card: !(await cardBox(page)).bar && !!cardFrame(page), retry: await vm.isVisible('[data-action="retry-send"]'), again: await vm.isVisible('[data-show="ended"] [data-action="call"]'), close: await vm.isVisible('[data-show="ended"] [data-back]') };
  check(unsent.card && unsent.retry && !unsent.again && !unsent.close, `${name} website: a failed message keeps a card with only "Try sending again" (${JSON.stringify(unsent)})`);
  await page.screenshot({ path: `${SHOTS}/card-${name}-7-unsent.png` });
  vmStatus = 204;
  await vm.click('[data-action="retry-send"]');
  check(await until(() => !cardFrame(page), 6000), `${name} website: sent again, it goes`);
  // A click beside the card closes it while the menu plays (no call on).
  await page.click("[data-minivoip] .btn");
  await until(() => cardFrame(page), 5000);
  await cardFrame(page).waitForFunction(() => document.querySelector("[data-call]").dataset.state === "menu");
  await page.mouse.click(10, 10);
  check(await until(() => !cardFrame(page)), `${name} website: a click on the blurred page closes it before a call`);
  // Hang up from the menu: "Call ended" shows a moment, then the card goes by itself.
  await page.click("[data-minivoip] .btn");
  await until(() => cardFrame(page), 5000);
  await cardFrame(page).waitForFunction(() => document.querySelector("[data-call]").dataset.state === "menu");
  await cardFrame(page).click('[data-show="menu"] [data-action="hangup"]');
  await page.waitForTimeout(1000);
  const stillThere = !!cardFrame(page);
  check(stillThere && await until(() => !cardFrame(page), 4000), `${name} website: after Hang up, "Call ended" shows a moment and the card closes by itself`);
  await ctx.close();
}
{
  // A browser that won't play sound yet (an iPhone): the card keeps its Call us button.
  const { page, ctx } = await open(390, 844, "/call/auberge");
  await ctx.addInitScript(() => {
    addEventListener("pointerdown", () => { window.__tapped = true; }, true);
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      get state() { return this.__ok ? super.state : "suspended"; }
      // Like a real one: sound only after a tap in this page.
      resume() {
        if (!window.__tapped) return Promise.resolve();
        this.__ok = true;
        this.dispatchEvent(new Event("statechange"));
        return super.resume();
      }
    };
  });
  await page.goto(SITE);
  await page.waitForSelector("[data-minivoip] .btn", { state: "visible" });
  await page.click("[data-minivoip] .btn");
  await until(() => cardFrame(page), 5000);
  const frame = cardFrame(page);
  await frame.waitForSelector('[data-action="call"]:visible');
  check(await frame.evaluate(() => document.querySelector("[data-call]").dataset.state) === "idle", "website, no sound allowed yet: the card waits on its Call us button");
  await page.screenshot({ path: `${SHOTS}/card-phone-0-nosound.png` });
  await frame.click('[data-action="call"]:visible');
  await frame.waitForFunction(() => document.querySelector("[data-call]").dataset.state === "menu");
  check(true, "and that button starts the menu");
  await ctx.close();
}
{
  // A site that forbids the microphone in frames: the call opens in its own window.
  const { page, ctx } = await open(1280, 860, "/call/auberge");
  await page.goto(SITE + "?nomic");
  await page.waitForSelector("[data-minivoip] .btn", { state: "visible" });
  const [win] = await Promise.all([ctx.waitForEvent("page", { timeout: 5000 }), page.click("[data-minivoip] .btn")]);
  check(win.url().includes("/call/auberge") && !cardFrame(page), "a site that forbids the microphone gets the call in its own window");
  await win.close();
  // A site on plain http can't give a frame the microphone: its own window too.
  await page.goto(SITE.replace("127.0.0.1", "plain-site.test"));
  await page.waitForSelector("[data-minivoip] .btn", { state: "visible" });
  const secure = await page.evaluate(() => window.isSecureContext);
  const [win2] = await Promise.all([ctx.waitForEvent("page", { timeout: 5000 }), page.click("[data-minivoip] .btn")]);
  check(!secure && win2.url().includes("/call/auberge") && !cardFrame(page), "a site on plain http gets the call in its own window");
  await ctx.close();
}
site.close();

for (const e of errors) failures.push("browser error: " + e);
console.log(failures.length ? `\n${failures.length} problem(s):\n- ${failures.join("\n- ")}` : "\nAll good.");
await browser.close();
server.close();
rmSync(PRE, { recursive: true, force: true });
process.exit(failures.length ? 1 : 0);
