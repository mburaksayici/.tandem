// Screenshots of every page, both themes, for design review (AIDEMarketing/design/DESIGN.md §7 P0).
// Needs a sandboxed dev server first (never the real ~/.tandem):
//   TANDEM_DATA_DIR=$(mktemp -d) TANDEM_PORT=7420 TANDEM_TOKEN=dev bun src/server/main.ts & bunx vite &
// then: bun scripts/shots.ts [outDir] [width,width…] [style] [page,page…]   (defaults: /tmp/tandem-shots, 1440, midnight, all)
// SHOTS_BROWSER=webkit renders as the Mac app does (WKWebView).
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { chromium, webkit, type Page } from "playwright-core";

const out = process.argv[2] ?? "/tmp/tandem-shots";
const widths = (process.argv[3] ?? "1440").split(",").map(Number);
const style = process.argv[4] ?? "midnight";
const only = process.argv[5]?.split(",");
mkdirSync(out, { recursive: true });

const go = (hash: string) => async (page: Page) => { await page.evaluate((h) => { location.hash = h; }, hash); };
const openCard = (n: number) => async (page: Page) => { await go("#/canvas")(page); await page.waitForTimeout(500); await page.locator(".card").nth(n).click({ force: true }); await page.waitForTimeout(400); }; // force: latest cards hop, so they never count as stable
const scenes: Record<string, (page: Page) => Promise<unknown>> = {
  ...Object.fromEntries(["canvas", "focus", "timeline", "history", "diff", "code", "repos", "tasks", "plugins", "apps", "settings"].map((id) => [id, go(`#/${id}`)])),
  chat: openCard(0),
  permission: openCard(1),
  menu: async (page) => { await openCard(0)(page); await page.locator(".sel").first().click(); },
  palette: async (page) => { await go("#/canvas")(page); await page.locator(".topbar-search").click(); },
  needs: async (page) => { await go("#/history")(page); await page.locator(".needs-you").click(); },
  onboarding: go("#/canvas"),
  appearance: async (page) => { await go("#/settings")(page); await page.locator(".set-nav-item").nth(1).click(); },
};

// playwright-core ships no browser; use whichever one the cache already has
const cache = join(homedir(), "Library/Caches/ms-playwright");
const cached = (name: RegExp, bin: string) => {
  const dir = existsSync(cache) ? readdirSync(cache).filter((d) => name.test(d)).sort().at(-1) : undefined;
  const path = dir && join(cache, dir, bin);
  return path && existsSync(path) ? { executablePath: path } : null;
};
const browser = process.env.SHOTS_BROWSER === "webkit"
  ? await webkit.launch(cached(/^webkit-\d+$/, "pw_run.sh") ?? {})
  : await chromium.launch(cached(/^chromium-\d+$/, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing") ?? { channel: "chrome" }); // else the installed Chrome, headless with its own profile
const jobs = widths.flatMap((width) => (["dark", "light"] as const).flatMap((theme) => Object.keys(scenes).filter((id) => !only || only.includes(id)).map((id) => ({ width, theme, id }))));
async function shoot({ width, theme, id }: (typeof jobs)[number]) {
  const page = await browser.newPage({ viewport: { width, height: Math.round(width / 1.6) }, deviceScaleFactor: 2 }); // a fresh page per scene: no menu or open card leaks into the next
  page.setDefaultTimeout(5000);
  await page.addInitScript(([settings, guide]) => {
    localStorage.setItem("tandem.settings", settings!);
    if (!guide) localStorage.setItem("tandem.onboarded", "1"); // else the first-run guide covers every page
  }, [JSON.stringify({ theme, style, look: 2 }), id === "onboarding" ? "1" : ""]);
  await page.goto(`http://localhost:5173/?fake=1${id === "repos" ? "&ghfake=1" : ""}`, { timeout: 20_000 });
  await page.waitForSelector(".sidebar");
  await page.waitForTimeout(700);
  try { await scenes[id]!(page); } catch (err) { console.error(`${theme} ${id}: ${(err as Error).message.split("\n")[0]}`); }
  await page.waitForTimeout(id === "diff" ? 1800 : 700); // Monaco loads on first use
  await page.screenshot({ path: join(out, `${width}-${theme}-${id}.png`), scale: "css" });
  await page.close();
}
await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift()); ) await shoot(job); }));
await browser.close();
console.log(`wrote ${out}`);
