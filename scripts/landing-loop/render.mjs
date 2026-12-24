// Renders the screens of the landing page's call loop (screens.html) into
// assets/landing/*.webp, headless. Needs the e2e previews' screenshots first:
// node tests/e2e/app.mjs && node tests/e2e/dash.mjs. Run from the repo root:
// node scripts/landing-loop/render.mjs
import { createRequire } from "node:module";
import { readdirSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const npx = join(homedir(), ".npm/_npx");
const pw = readdirSync(npx).map((d) => join(npx, d, "node_modules/playwright-core")).find(existsSync);
const { chromium } = createRequire(import.meta.url)(pw);
const cache = join(homedir(), ".cache/ms-playwright");
const shell = readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().pop();
const exe = join(cache, shell, "chrome-headless-shell-linux64/chrome-headless-shell");

const OUT = "assets/landing";
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: exe, args: ["--allow-file-access-from-files"] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.goto("file://" + join(process.cwd(), "scripts/landing-loop/screens.html"));
await page.evaluate(() => document.fonts.ready);
await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));

const ids = await page.$$eval(".pc, .ph", (els) => els.map((e) => e.id));
for (const id of ids) {
  const png = await page.locator("#" + id).screenshot();
  // The browser itself turns the picture into WebP: no extra tool needed.
  const webp = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0);
    return c.toDataURL("image/webp", 0.86).split(",")[1];
  }, png.toString("base64"));
  writeFileSync(join(OUT, id + ".webp"), Buffer.from(webp, "base64"));
  console.log(id, Math.round(Buffer.from(webp, "base64").length / 1024) + " KB");
}
await browser.close();
