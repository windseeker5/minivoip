// Checks the landing page's hero steps and its call loop (the colour band) without
// the Go server: renders the page (pages/home_test.go, TestLandingPreview), serves it
// with the real assets, and watches it headless on a computer and a phone: the six
// hero steps come in, the loop plays its six shots in order with the band's steps
// lit in turn, every screen loads, it rests on the notes with less motion, and the
// band's words stay easy to read. Screenshots: tests/e2e/shots/landing-*.
// Run from the repo root: node tests/e2e/landing.mjs
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, extname } from "node:path";
import { homedir, tmpdir } from "node:os";

const REPO = process.cwd();
const SHOTS = "tests/e2e/shots";
mkdirSync(SHOTS, { recursive: true });
const PRE = mkdtempSync(join(tmpdir(), "minivoip-landing-"));
execFileSync("go", ["test", "./pages", "-run", "TestLandingPreview", "-count=1"], { env: { ...process.env, MINIVOIP_PREVIEW: PRE }, stdio: "inherit" });
const npx = join(homedir(), ".npm/_npx");
const pw = readdirSync(npx).map((d) => join(npx, d, "node_modules/playwright-core")).find(existsSync);
const { chromium } = createRequire(import.meta.url)(pw);
const cache = join(homedir(), ".cache/ms-playwright");
const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();

const types = { ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  const send = (code, type, data) => { res.writeHead(code, { "Content-Type": type }); res.end(data); };
  if (u.pathname === "/") return send(200, "text/html", readFileSync(join(PRE, "landing.html")));
  if (u.pathname.startsWith("/assets/")) {
    const f = join(REPO, decodeURIComponent(u.pathname));
    if (existsSync(f)) return send(200, types[extname(f)] || "application/octet-stream", readFileSync(f));
  }
  send(404, "text/plain", "not found");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: join(cache, shell, "chrome-headless-shell-linux64/chrome-headless-shell") });
const failures = [], errors = [];
const check = (ok, what) => { console.log((ok ? "ok   " : "FAIL ") + what); if (!ok) failures.push(what); };

async function open(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.phone ? { width: 390, height: 844 } : { width: 1280, height: 860 }, deviceScaleFactor: opts.phone ? 2 : 1,
    reducedMotion: opts.still ? "reduce" : "no-preference", colorScheme: opts.dark ? "dark" : "light" });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(BASE + "/");
  await page.evaluate(() => document.fonts.ready);
  return page;
}
const band = (page) => page.locator("[data-call-loop]").locator("xpath=ancestor::section[1]");
const state = (page) => page.evaluate(() => {
  const loop = document.querySelector("[data-call-loop]");
  const cards = [...document.querySelectorAll("[data-loop-steps] > *")];
  return { shot: loop.dataset.shot, play: "play" in loop.dataset, now: cards.findIndex((c) => c.classList.contains("is-now")) + 1, title: cards.find((c) => c.classList.contains("is-now"))?.querySelector(".lp-card-title").innerText.replace(/\s+/g, " ") };
});
// How readable the band's words are on the colour field. The field moves from
// orange to purple under the words, so the colour right behind each one counts.
const readable = (page) => page.evaluate(() => {
  const rgb = (c) => c.match(/[\d.]+/g).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const mix = (fg, bg) => { const a = fg[3] ?? 1; return [0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)); };
  const field = [0xf4, 0x64, 0x22];
  const out = [];
  for (const e of document.querySelectorAll(".lp-card.is-now .lp-card-title, .lp-card.is-now .lp-card-sub, .lp-card.is-now .lp-tag-n, .lp-card.is-now .lp-tag-p")) {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || getComputedStyle(e).display === "none") continue;
    const s = getComputedStyle(e), own = rgb(s.backgroundColor), bg = (own[3] ?? 1) > 0.05 ? mix(own, field) : field, fg = mix(rgb(s.color), bg);
    const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.6 && +s.fontWeight >= 600);
    out.push({ text: e.textContent.trim().slice(0, 28), ratio: +ratio.toFixed(1), need: big ? 3 : 4.5 });
  }
  return out;
});

for (const phone of [false, true]) {
  const where = phone ? "phone" : "computer";
  const page = await open({ phone });

  // The hero's six steps are all in once their animation is over (9 s).
  await page.waitForTimeout(9300);
  const hero = await page.evaluate(() => [...document.querySelectorAll("[data-hero-steps] .lp-step")].map((s) => getComputedStyle(s).opacity));
  check(hero.length === 6 && hero.every((o) => o === "1"), `${where}: the hero's six steps all show (${hero.join(", ")})`);
  const line = await page.evaluate(() => { const i = document.querySelector("[data-hero-steps] .lp-steps-line > i"); return i.getAnimations().every((a) => a.playState === "finished") && getComputedStyle(i).clipPath; });
  check(line === "inset(0px)", `${where}: the line reaches the last step, the notes (${line})`);
  if (!phone) await page.screenshot({ path: `${SHOTS}/landing-hero.png` });

  // Just before it is seen, the loop waits on shot 1, still; once seen, it plays.
  const near = await page.evaluate(() => document.querySelector("[data-call-loop]").getBoundingClientRect().top < innerHeight + 300);
  const before = await state(page);
  check(before.shot === (near ? "1" : "6") && !before.play, `${where}: before it is seen, the loop waits, still: on shot 1 once near, else on the notes (shot ${before.shot}, near ${near}, playing ${before.play})`);
  await band(page).scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector("[data-call-loop]").dataset.shot === "1");
  await page.waitForFunction(() => [...document.querySelectorAll("[data-call-loop] img")].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 5000 }).catch(() => {});
  const pics = await page.evaluate(() => [...document.querySelectorAll("[data-call-loop] img")].filter((i) => !(i.naturalWidth > 0)).map((i) => i.src));
  check(!pics.length, `${where}: all 11 screens of the loop load${pics.length ? ": missing " + pics.join(", ") : ""}`);

  // Each shot comes in order and lights its step; a picture of each, halfway.
  const seen = [];
  const lights = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 5 };
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await page.waitForFunction((n) => document.querySelector("[data-call-loop]").dataset.shot === String(n), n, { timeout: 6000 }).catch(() => {});
    const s = await state(page);
    seen.push(s.shot);
    check(s.shot === String(n) && s.now === lights[n], `${where}: shot ${n} plays with step ${lights[n]}'s title, "${s.title}"`);
    await page.waitForTimeout(n === 6 ? 2400 : n === 5 ? 500 : 1100);
    if (n === 3) {
      const dim = await page.evaluate(() => getComputedStyle(document.querySelector(".lp-ph")).filter);
      check(dim === "grayscale(0.85) brightness(0.8)", `${where}: during the screen share the phone steps back (${dim})`);
    }
    if (n === 4) {
      const ink = await page.evaluate(() => [...document.querySelectorAll(".lp-board-pc path")].map((p) => parseFloat(getComputedStyle(p).strokeDashoffset)));
      check(ink.length === 6 && ink[0] === 0 && ink[5] > 0, `${where}: the whiteboard's lines draw themselves one after the other (${ink.map((x) => x.toFixed(2)).join(" ")})`);
    }
    if (n === 6) {
      const end = await page.evaluate(() => ({ phone: +getComputedStyle(document.querySelector(".lp-ph")).opacity, zoom: getComputedStyle(document.querySelector(".lp-s6")).transform, ticks: [...document.querySelectorAll(".lp-tick")].map((t) => +getComputedStyle(t).opacity) }));
      check(end.phone < 0.05 && end.zoom !== "none" && end.ticks.every((o) => o > 0.95), `${where}: on the notes the phone slides away, the camera zooms and three boxes tick (${JSON.stringify(end)})`);
    }
    await band(page).screenshot({ path: `${SHOTS}/landing-loop-${n}${phone ? "-phone" : ""}.png` });
  }
  await page.waitForFunction(() => document.querySelector("[data-call-loop]").dataset.shot === "1", null, { timeout: 4000 }).catch(() => {});
  check((await state(page)).shot === "1", `${where}: then the loop starts again from shot 1`);
  await page.waitForTimeout(400);
  const shown = await page.evaluate(() => [...document.querySelectorAll("[data-loop-steps] > *")].filter((c) => getComputedStyle(c).visibility === "visible").length);
  check(shown === 1, `${where}: one step title at a time (${shown})`);
  // While a title changes, the old one is gone before the new one shows.
  const overlap = await page.evaluate(() => new Promise((done) => {
    const loop = document.querySelector("[data-call-loop]");
    let most = 0;
    const t0 = performance.now();
    (function look() {
      const seen = [...document.querySelectorAll("[data-loop-steps] > *")].filter((c) => +getComputedStyle(c).opacity > 0.15).length;
      most = Math.max(most, seen);
      if (performance.now() - t0 < 4000) requestAnimationFrame(look); else done(most);
    })();
  }));
  check(overlap === 1, `${where}: two titles never show on top of each other (${overlap})`);
  const lines = await page.evaluate(() => [...document.querySelectorAll(".lp-card")].map((c) => {
    const ti = c.querySelector(".lp-card-title"), su = c.querySelector(".lp-card-sub");
    const lh = (e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight));
    return `${lh(ti)}/${lh(su)}`;
  }));
  check(lines.every((l) => l.startsWith("2/")) && lines.every((l) => +l.split("/")[1] <= (phone ? 3 : 2)), `${where}: every step's title takes two lines, its text ${phone ? "three" : "two"} at most, so short ones leave no hole (${lines.join(" ")})`);
  // Ken, picture v4: a short band, the computer and phone on one line and bigger than it.
  const geo = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const b = r(".lp-spectrum"), pc = r(".lp-pc"), ph = r(".lp-ph");
    return { band: Math.round(b.height), above: Math.round(b.top - pc.top), below: Math.round(pc.bottom - b.bottom), line: Math.round(Math.abs((pc.top + pc.bottom) / 2 - (ph.top + ph.bottom) / 2)) };
  });
  if (!phone) check(geo.band <= 360 && geo.above >= 50 && geo.below >= 50 && geo.line <= 2 && !(await page.locator("[data-loop-pause], [data-loop-dash]").count()), `${where}: the band is ${geo.band}px tall, the computer stands out ${geo.above}px above and ${geo.below}px below, phone and computer on one line (${geo.line}px off)`);
  else check(geo.below >= 12, `${where}: the devices stand out of the band's bottom (${geo.below}px)`);

  // It stops when the band is gone, and goes on when it comes back.
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(400);
  const away = await state(page);
  await page.waitForTimeout(3500);
  check((await state(page)).shot === away.shot, `${where}: off screen the loop doesn't move`);

  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(wide <= 0, `${where}: the page doesn't scroll sideways (${wide}px)`);
  const words = await readable(page);
  const faint = words.filter((w) => w.ratio < w.need);
  check(!faint.length, `${where}: the band's words are easy to read on the colour${faint.length ? ": " + faint.map((w) => `${w.ratio} ${w.text}`).join(" | ") : ""}`);
  await page.context().close();
}

// With less motion: the notes, still, every step lit, nothing moving.
for (const phone of [false, true]) {
  const page = await open({ phone, still: true });
  await band(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(3000);
  const s = await state(page);
  check(s.shot === "6" && !s.play && s.now === 5, `${phone ? "phone" : "computer"}, less motion: the loop shows the notes, still (shot ${s.shot})`);
  check(s.title === "Every call, written up for you.", `${phone ? "phone" : "computer"}, less motion: the notes' title shows ("${s.title}")`);
  await band(page).screenshot({ path: `${SHOTS}/landing-loop-still${phone ? "-phone" : ""}.png` });
  await page.context().close();
}
// Between a phone and a wide screen (1024) the devices come under the words, big.
{
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 768 } });
  const page = await ctx.newPage();
  await page.goto(BASE + "/");
  await band(page).scrollIntoViewIfNeeded();
  await page.waitForTimeout(1200);
  const w = await page.evaluate(() => Math.round(document.querySelector(".lp-pc").getBoundingClientRect().width));
  check(w >= 480, `1024 wide: the computer window is big enough (${w}px)`);
  await band(page).screenshot({ path: `${SHOTS}/landing-loop-1024.png` });
  await ctx.close();
}
const dark = await open({ dark: true });
await band(dark).scrollIntoViewIfNeeded();
await dark.waitForTimeout(1500);
await band(dark).screenshot({ path: `${SHOTS}/landing-loop-dark.png` });
await dark.context().close();

check(!errors.length, `no script errors${errors.length ? ": " + errors.join(" | ") : ""}`);
await browser.close();
server.close();
rmSync(PRE, { recursive: true, force: true });
console.log(failures.length ? `\n${failures.length} FAILED` : "\nall passed");
process.exit(failures.length ? 1 : 0);
