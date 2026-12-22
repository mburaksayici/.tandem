// Screenshots of every page, both themes, for design review (AIDEMarketing/design/DESIGN.md §7 P0).
// Needs a sandboxed dev server first (never the real ~/.tandem):
//   TANDEM_DATA_DIR=$(mktemp -d) TANDEM_PORT=7420 TANDEM_TOKEN=dev bun src/server/main.ts & bunx vite &
// then: bun scripts/shots.ts [outDir] [width,width…]   (defaults: /tmp/tandem-shots, 1440)
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const out = process.argv[2] ?? "/tmp/tandem-shots";
const widths = (process.argv[3] ?? "1440").split(",").map(Number);
const pages = ["canvas", "focus", "timeline", "history", "diff", "code", "repos", "tasks", "plugins", "apps", "settings"];
mkdirSync(out, { recursive: true });

// playwright-core ships no browser; use whichever Chromium the cache already has
const cache = join(homedir(), "Library/Caches/ms-playwright");
const dir = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1) : undefined;
const executablePath = dir && join(cache, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");

const browser = await chromium.launch(executablePath && existsSync(executablePath) ? { executablePath } : {});
for (const width of widths) {
  for (const theme of ["dark", "light"] as const) {
    const page = await browser.newPage({ viewport: { width, height: Math.round(width / 1.6) } });
    await page.addInitScript((t) => localStorage.setItem("tandem.settings", JSON.stringify({ theme: t })), theme);
    await page.goto("http://localhost:5173/?fake=1");
    await page.waitForTimeout(1200);
    for (const id of pages) {
      await page.evaluate((h) => { location.hash = `#/${h}`; }, id);
      await page.waitForTimeout(600);
      await page.screenshot({ path: join(out, `${width}-${theme}-${id}.png`) });
    }
    await page.evaluate(() => { location.hash = "#/canvas"; });
    await page.waitForTimeout(500);
    await page.locator(".card").first().click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(out, `${width}-${theme}-chat.png`) });
    await page.close();
  }
}
await browser.close();
console.log(`wrote ${out}`);
