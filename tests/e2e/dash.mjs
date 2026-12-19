// Checks the dashboard (Home, Calls, a note, Share, its clean page) without the Go
// server: renders it with a made-up week (pages/notes_test.go, TestDashPreview), serves
// those files and the real assets, and works every control in headless Chromium, on a
// computer and a phone, in light and dark: search and chips, playing a message, tabs,
// ticks, transcript search, email, private link, copy, PDF, delete and Undo. Measures
// widths, contrast and touch sizes on every page. Screenshots: tests/e2e/shots/dash-*.
// Run from the repo root: node tests/e2e/dash.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, extname } from "node:path";
import { homedir, tmpdir } from "node:os";

const REPO = process.cwd();
const SHOTS = "tests/e2e/shots";
mkdirSync(SHOTS, { recursive: true });
const PRE = mkdtempSync(join(tmpdir(), "minivoip-dash-"));
execFileSync("go", ["test", "./pages", "-run", "TestDashPreview", "-count=1"], { env: { ...process.env, MINIVOIP_PREVIEW: PRE }, stdio: "inherit" });
const npx = join(homedir(), ".npm/_npx");
const pw = readdirSync(npx).map((d) => join(npx, d, "node_modules/playwright-core")).find(existsSync);
const { chromium } = createRequire(import.meta.url)(pw);
const cache = join(homedir(), ".cache/ms-playwright");
const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();

const types = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const posts = [];
let status = 204;
const page$ = (name) => readFileSync(join(PRE, name));
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const send = (code, type, data) => { res.writeHead(code, { "Content-Type": type }); res.end(data); };
    if (req.method === "POST") {
      posts.push({ path: u.pathname, form: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString())) });
      if (u.pathname.endsWith("/share")) return send(200, "application/json", JSON.stringify({ url: "https://voip.example.com/n/abcdefghijklmnopqrstuv", until: "Jan 18" }));
      if (/\/(delete|restore|switch|rewrite)$/.test(u.pathname)) { res.writeHead(303, { Location: u.pathname.endsWith("/delete") ? "/dashboard/calls?deleted=note&id=4" : "/dashboard/calls" }); return res.end(); }
      res.writeHead(status);
      return res.end();
    }
    if (u.pathname === "/dashboard") return send(200, "text/html", page$("home.html"));
    if (u.pathname === "/dashboard/menu") return send(200, "text/html", page$("menu.html"));
    if (u.pathname === "/dashboard/business") return send(200, "text/html", page$("business.html"));
    if (u.pathname === "/dashboard/calls") {
      const q = u.searchParams.get("q"), show = u.searchParams.get("show");
      const name = u.searchParams.get("deleted") ? "calls-undo" : q ? `calls-${q === "commission" ? q : "zzz"}` : show ? `calls-${show}` : "calls";
      return send(200, "text/html", page$(name + ".html"));
    }
    if (u.pathname === "/dashboard/notes/4/paper") return send(200, "text/html", page$("paper.html"));
    if (/^\/dashboard\/notes\/\d+$/.test(u.pathname)) return send(200, "text/html", page$(u.searchParams.get("q") ? "note-find.html" : u.searchParams.get("view") ? "note-words.html" : "note.html"));
    if (u.pathname.startsWith("/preview/")) return send(200, "text/html", page$(u.pathname.slice(9)));
    if (u.pathname.startsWith("/voicemail/")) return send(200, "audio/webm", Buffer.alloc(10));
    if (u.pathname.startsWith("/assets/")) {
      const f = join(REPO, decodeURIComponent(u.pathname));
      if (existsSync(f)) return send(200, types[extname(f)] || "application/octet-stream", readFileSync(f));
    }
    send(404, "text/plain", "not found");
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: join(cache, shell, "chrome-headless-shell-linux64/chrome-headless-shell") });
const failures = [], errors = [];
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failures.push(what); };

async function open(path, opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, deviceScaleFactor: opts.phone ? 2 : 1,
    hasTouch: !!opts.phone, colorScheme: opts.dark ? "dark" : "light", permissions: ["clipboard-read", "clipboard-write"] });
  await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${path}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/voicemail\/|Failed to load resource/.test(m.text() + m.location().url)) errors.push(`${path}: ${m.text()}`); });
  await page.goto(BASE + path);
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const shot = (page, name, fullPage = true) => page.screenshot({ path: join(SHOTS, `dash-${name}.png`), fullPage });

// measure finds what a person would trip on: sideways scrolling, faint words, small targets.
const measure = (page, phone) => page.evaluate((phone) => {
  const rgb = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m.length > 3 ? m : [...m, 1]; };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const shown = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== "hidden" && s.opacity !== "0" && !e.closest("[hidden], dialog:not([open]), [popover]:not(:popover-open), .sr-only"); };
  const behind = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor; if (!/^rgb/.test(c)) continue; const v = rgb(c); if (v[3] > 0.95) return v; } return [255, 255, 255, 1]; };
  const faint = [], small = [];
  for (const e of document.querySelectorAll("body *")) {
    if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const s = getComputedStyle(e);
    if (!/^rgb/.test(s.color)) continue;
    const a = lum(rgb(s.color)), b = lum(behind(e)), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && s.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5)) faint.push(`${ratio.toFixed(1)} ${e.textContent.trim().slice(0, 30)}`);
  }
  if (phone) for (const e of document.querySelectorAll("a, button, input:not([type=hidden]), select, summary")) {
    if (!shown(e)) continue;
    const t = e.closest("label") || e, r = t.getBoundingClientRect();
    const after = getComputedStyle(e, "::after"), reach = after.position === "absolute" && after.content !== "none" ? Math.max(r.height + 4, e.closest(".dh-row-title") ? 44 : 0) : r.height;
    if (reach < 43.5 && !e.closest("p, footer, code")) small.push(`${Math.round(r.height)} ${(e.textContent.trim() || e.getAttribute("aria-label") || e.name || "").slice(0, 30)}`);
  }
  return { wide: document.documentElement.scrollWidth - innerWidth, faint: [...new Set(faint)], small: [...new Set(small)], screens: +(document.documentElement.scrollHeight / innerHeight).toFixed(1) };
}, phone);

// Every page, on a computer and a phone, light and dark.
const all = { home: "/dashboard", "home-empty": "/preview/home-empty.html", calls: "/dashboard/calls", "calls-empty": "/preview/calls-empty.html", "calls-basic": "/preview/calls-basic.html",
  note: "/dashboard/notes/4", "note-words": "/dashboard/notes/4?view=transcript", "note-old": "/preview/note-old.html", "note-busy": "/preview/note-busy.html", "note-message": "/preview/note-message.html",
  menu: "/dashboard/menu", business: "/dashboard/business", shared: "/preview/shared.html", over: "/preview/over.html" };
for (const [name, path] of Object.entries(all)) {
  for (const phone of [false, true]) {
    const page = await open(path, { phone });
    const m = await measure(page, phone), where = `${name}, ${phone ? "phone" : "computer"}`;
    check(m.wide <= 0, `${where}: nothing runs off the side (${m.screens} screens)`);
    check(!m.faint.length, `${where}: every word is easy to read${m.faint.length ? ": " + m.faint.join(" | ") : ""}`);
    if (phone) check(!m.small.length, `${where}: everything to tap is 44px${m.small.length ? ": " + m.small.join(" | ") : ""}`);
    await shot(page, `${name}${phone ? "-phone" : ""}`, !/words|shared/.test(name));
    await page.context().close();
  }
  const dark = await open(path, { dark: true });
  const m = await measure(dark, false);
  check(!m.faint.length, `${name}, dark: every word is easy to read${m.faint.length ? ": " + m.faint.join(" | ") : ""}`);
  if (/^(home|calls|note|note-words)$/.test(name)) await shot(dark, `${name}-dark`, false);
  await dark.context().close();
}
for (const name of ["note", "note-words"]) {
  const p = await open(all[name], { phone: true });
  const screens = (await measure(p, true)).screens;
  check(name === "note" ? screens <= 3 : screens <= 12, `${name}: an hour-long call takes ${screens} screens on a phone`);
  await p.context().close();
}

// Home
{
  const p = await open("/dashboard");
  check((await p.locator("[data-today-row]").evaluateAll((l) => l.map((e) => e.dataset.todayRow))).join(" ") === "message todo todo setup", "Home: a message, things to do, then the next setup step");
  check((await p.locator("aside nav a").allTextContents()).map((t) => t.replace(/\d+new/, "").trim()).join("|") === "Home|Calls|What callers hear|Business", "the menu has four tabs");
  check(await p.locator("main :is(a, button):is(.bg-primary, .is-ink):visible").count() === 1, "Home has one black button");
  await p.click('[data-open="dlg-website"]');
  check(await p.isVisible("#button-code"), "“On your website” opens its window");
  await p.keyboard.press("Escape");
  await p.click('[data-today-row="message"] a');
  await p.waitForURL(/show=messages#m-7$/);
  await p.waitForSelector("#play-7:not([hidden])");
  check(true, "“Listen” opens the message, ready to play");
  await p.context().close();
}

// Calls
{
  const p = await open("/dashboard/calls");
  check(await p.locator("[data-row]").count() === 5, "Calls: one row for each call, message and meeting");
  check(/Voice message|Sophie/.test(await p.textContent("#m-7")) && await p.isVisible("#m-7 [data-new]"), "a new message has its dot");
  await p.click("#m-7 [data-play]");
  check(await p.isVisible("#play-7") && await p.getAttribute("#m-7 [data-play]", "aria-expanded") === "true", "a message plays in its row");
  await p.evaluate(() => document.querySelector("#play-7 audio").dispatchEvent(new Event("play")));
  await p.waitForFunction(() => !document.querySelector("#m-7 [data-new]"));
  check(posts.some((x) => x.path === "/voicemail/7/listened") && !(await p.locator('[data-tab-count], [data-chip="messages"] b').count()), "once played it isn't new any more, and the counts go");
  await shot(p, "calls-playing");
  await p.click("#m-7 [data-play]");
  check(await p.isHidden("#play-7"), "and the player closes again");
  await p.fill('input[name="q"]', "commission");
  await p.waitForFunction(() => document.querySelectorAll("[data-row]").length === 1);
  check(/sans commission/.test(await p.textContent("[data-row]")) && p.url().includes("q=commission"), "typing searches, down to the words said");
  check(await p.evaluate(() => document.activeElement.name) === "q", "and the cursor stays in the search");
  await shot(p, "calls-search", false);
  check(await p.textContent("[data-said]") === "1 call", "a screen reader hears how many");
  await p.click("[data-row] a");
  await p.waitForSelector("mark.is-here");
  check(/commission/.test(await p.inputValue("[data-find]")), "opening it goes straight to the word");
  await p.click("[data-back]");
  await p.waitForSelector("[data-calls]");
  check(await p.inputValue('input[name="q"]') === "commission" && await p.locator("[data-row]").count() === 1, "and Calls comes back with the search");
  await p.fill('input[name="q"]', "zzz");
  await p.waitForSelector("[data-empty]");
  check(/Nothing found for “zzz”/.test(await p.textContent("[data-empty]")), "a search with no answer says so");
  await p.fill('input[name="q"]', "");
  await p.waitForFunction(() => document.querySelectorAll("[data-row]").length === 5);
  for (const [chip, n] of [["todo", 2], ["missed", 1], ["messages", 1], ["", 5]]) {
    await p.click(`[data-chip="${chip}"]`);
    await p.waitForFunction(([c, n]) => document.querySelector(`[data-chip="${c}"]`).hasAttribute("aria-current") && document.querySelectorAll("[data-row]").length === n, [chip, n]);
    check(true, `the “${chip || "all"}” chip shows ${n}`);
  }
  await p.click("[data-notes-button]");
  check(await p.isVisible("[data-notes-used]") && /1\.5 hours/.test(await p.textContent("[data-notes-used]")), "“Notes on” opens the switch, the hours and the language");
  await p.waitForTimeout(150);
  await shot(p, "calls-settings", false);
  await p.click("#take-notes", { force: true });
  await p.waitForLoadState();
  check(posts.some((x) => x.path === "/dashboard/notes/switch"), "the switch saves itself");
  await p.goto(BASE + "/dashboard/calls?deleted=note&id=4");
  check(await p.isVisible("[data-undo]") && !p.url().includes("deleted"), "after a delete, Undo shows");
  await shot(p, "calls-undo", false);
  await p.click("[data-undo]");
  await p.waitForLoadState();
  check(posts.some((x) => x.path === "/dashboard/notes/4/restore"), "and Undo brings it back");
  await p.context().close();
}

// A note
{
  const p = await open("/dashboard/notes/4");
  check(await p.locator("[data-todo]:visible").count() === 6 && /1 of 13 done/.test(await p.textContent("[data-done]")), "a note: six next actions first, and how many are done");
  check(/Envoyer tous/.test(await p.textContent("[data-todo] >> nth=0")), "the one due first is on top");
  await p.click("[data-todo='6'] input");
  await p.waitForFunction(() => !document.querySelector("[data-todo='6'] input").disabled);
  const tick = posts.find((x) => x.path === "/dashboard/notes/4/actions");
  check(tick?.form.action === "6" && tick.form.done === "1" && /Envoyer tous/.test(tick.form.text) && /2 of 13/.test(await p.textContent("[data-done]")), "a tick saves itself");
  status = 500;
  await p.click("[data-todo='12'] input");
  await p.waitForFunction(() => /Not saved/.test(document.querySelector("[data-todo='12']").textContent));
  check(!(await p.isChecked("[data-todo='12'] input")), "a tick that couldn't be saved goes back, and says so");
  status = 204;
  await p.click("[data-more]");
  check(await p.locator("[data-todo]:visible").count() === 13, "“Show 7 more” shows them all");

  await p.click('[data-topic="2"]');
  check(await p.isVisible("#talk-2 .dh-said") && await p.isHidden("#summary") && (await p.evaluate(() => { const t = document.querySelector("#talk-2").getBoundingClientRect().top; return t; })) < 130, "a topic jumps to where it was said");
  await p.goBack();
  check(await p.isVisible("#summary") && /\/dashboard\/notes\/4$/.test(p.url()), "Back returns to the summary");
  await p.click("#tab-transcript");
  await p.fill("[data-find]", "RESERVATION");
  await p.waitForFunction(() => /found/.test(document.querySelector("[data-found]").textContent));
  check(await p.locator("[data-note-transcript] mark").first().textContent() === "réservation", "searching the transcript finds words without their accents");
  check(await p.locator("[data-note-transcript] mark").count() === parseInt(await p.textContent("[data-found]")), "and counts them");
  await p.press("[data-find]", "Enter");
  check(/^1 of /.test(await p.textContent("[data-found]")) && await p.locator("mark.is-here").count() === 1, "Enter goes to the first one");
  await p.click('[data-step="1"]');
  check(/^2 of /.test(await p.textContent("[data-found]")) && await p.evaluate(() => { const r = document.querySelector("mark.is-here").getBoundingClientRect(); return r.top > 60 && r.bottom < innerHeight; }) && await p.isVisible("[data-find]"), "the arrow goes to the next, in sight, with the search still there");
  await shot(p, "note-search", false);
  await p.press("[data-find]", "Escape");
  check(await p.locator("[data-note-transcript] mark").count() === 0, "Escape clears the search");
  await p.evaluate(() => scrollTo(0, 0));
  await p.focus("#tab-transcript");
  await p.keyboard.press("ArrowLeft");
  check(await p.isVisible("#summary") && await p.evaluate(() => document.activeElement.id) === "tab-summary", "the arrow keys change tabs");

  // Share. Following mailto: would leave the page, so it's caught.
  await p.evaluate(() => addEventListener("click", () => {}, true));
  let mailed = "";
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Page.enable");
  cdp.on("Page.frameRequestedNavigation", (e) => { if (e.url.startsWith("mailto:")) mailed = e.url; });
  await p.click('[data-open="dlg-share"]');
  await p.waitForTimeout(150);
  check(await p.isChecked('[name="summary"]') && await p.isChecked('[name="actions"]') && !(await p.isChecked('[name="transcript"]')), "Share: the words everyone said stay out unless ticked");
  await shot(p, "share", false);
  check(/private link/.test(await p.textContent('[data-way="email"] [data-hint]')), "a long note says its email will have a link");
  await p.click('[data-way="email"]');
  await p.waitForFunction(() => /email is ready/.test(document.querySelector("[data-share-said]").textContent));
  await p.waitForTimeout(100);
  let body = decodeURIComponent(mailed);
  check(body.includes("/n/abcdefgh") && body.includes("Marc a présenté") && body.length < 2000, "a long email has the summary and the link");
  await p.uncheck('[name="actions"]');
  await p.click('[data-way="email"]');
  await p.waitForFunction(() => /Choose who gets it/.test(document.querySelector("[data-share-said]").textContent));
  await p.waitForTimeout(100);
  body = decodeURIComponent(mailed);
  check(body.includes("Ce qui a été décidé") && body.includes("- Lancement\u00a0: Le 12 janvier") && !body.includes("/n/"), "a short one has it all, in the note's language");
  await p.check('[name="actions"]');
  await p.click('[data-way="copy"]');
  await p.waitForFunction(() => /^Copied/.test(document.querySelector("[data-share-said]").textContent));
  const copied = await p.evaluate(async () => { const [i] = await navigator.clipboard.read(); return { text: await (await i.getType("text/plain")).text(), html: await (await i.getType("text/html")).text() }; });
  check(copied.text.startsWith("Nouveau site web avec Marc") && copied.text.includes("- Envoyer tous les textes et toutes les photos à Marc (5 janvier, fait)") && !copied.text.includes("Bonjour Joe"), "“Copy the text” copies what's ticked");
  check(/<h1>/.test(copied.html) && /<li>/.test(copied.html), "with headings and lists for Word");
  await p.click('[data-way="link"]');
  await p.waitForFunction(() => /^Link copied/.test(document.querySelector("[data-share-said]").textContent));
  check((await p.evaluate(() => navigator.clipboard.readText())).includes("/n/abcdefgh") && /Jan 18/.test(await p.textContent("[data-shared]")), "“Copy a private link” copies it and says until when");
  const last = posts.filter((x) => x.path.endsWith("/share")).pop();
  check(last.form.summary === "1" && last.form.actions === "1" && !last.form.transcript, "the link holds only what's ticked");
  await shot(p, "share-link", false);
  await p.click("[data-share-stop]");
  await p.waitForFunction(() => document.querySelector("[data-shared]").hidden);
  check(posts.some((x) => x.path.endsWith("/share/stop")), "“Turn off” turns the links off");
  const [paper] = await Promise.all([p.context().waitForEvent("page"), p.click('[data-way="pdf"]')]);
  await paper.waitForFunction(() => window.__printed === 1);
  check(/summary=1&actions=1$/.test(paper.url()), "“Save as PDF” opens the clean page and the print window, once");
  await paper.pdf({ path: join(SHOTS, "dash-note.pdf"), format: "Letter", preferCSSPageSize: false });
  await paper.emulateMedia({ media: "print" });
  check(await paper.isHidden(".np-bar"), "the printed page has no buttons");
  await paper.emulateMedia({ media: "screen" });
  await shot(paper, "paper");
  await paper.close();
  for (const n of ["summary", "actions"]) await p.uncheck(`[name="${n}"]`);
  check(await p.isDisabled('[data-way="link"]') && /Choose what/.test(await p.textContent("[data-share-said]")), "with nothing ticked there's nothing to share");
  await p.keyboard.press("Escape");
  await p.click("[data-menu-button]");
  await shot(p, "note-menu", false);
  await p.click("[data-note-delete]");
  await p.waitForSelector("[data-undo]");
  check(posts.some((x) => x.path === "/dashboard/notes/4/delete"), "deleting a note offers Undo");
  await p.context().close();

  const old = await open("/preview/note-old.html");
  check(await old.isVisible("[data-rewrite]") && await old.locator("[data-todo]").count() === 3, "an older note still reads, and can be written again");
  await old.context().close();
  const phone = await open("/dashboard/notes/4", { phone: true });
  await phone.click('[data-open="dlg-share"]');
  await phone.waitForTimeout(150);
  await shot(phone, "share-phone", false);
  check((await measure(phone, true)).wide <= 0, "the Share window fits a phone");
  await phone.context().close();
}

check(!errors.length, `no errors in the pages${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
server.close();
rmSync(PRE, { recursive: true });
console.log(failures.length ? `\n${failures.length} FAILED:\n- ${failures.join("\n- ")}` : "\nall good");
process.exit(failures.length ? 1 : 0);
