// Feature GIFs for the README, recorded from the seeded fake UI.
// Needs the same sandboxed dev server as scripts/shots.ts, plus ffmpeg on PATH.
// then: bun scripts/gifs.ts [outDir]   (default: assets/gifs)
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";

const out = process.argv[2] ?? "assets/gifs";
mkdirSync(out, { recursive: true });
const cache = join(homedir(), "Library/Caches/ms-playwright");
const dir = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1) : undefined;
const executablePath = dir && join(cache, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");

const go = (p: Page, hash: string) => p.evaluate((h) => { location.hash = `#/${h}`; }, hash);
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);

const scenes: Record<string, (p: Page) => Promise<void>> = {
  canvas: async (p) => {
    await go(p, "canvas"); await wait(p, 1200);
    const cards = p.locator(".card");
    for (let i = 0; i < Math.min(3, await cards.count()); i++) { await cards.nth(i).hover(); await wait(p, 900); }
    await cards.first().click(); await wait(p, 2500);
  },
  focus: async (p) => { await go(p, "focus"); await wait(p, 4000); },
  history: async (p) => {
    await go(p, "history"); await wait(p, 1000);
    await p.getByLabel("Search history").pressSequentially("invoice", { delay: 120 }); await wait(p, 2500);
  },
  apps: async (p) => { await go(p, "apps"); await wait(p, 3000); },
  repos: async (p) => { await go(p, "repos"); await wait(p, 1500); await p.mouse.wheel(0, 500); await wait(p, 2000); },
};

const browser = await chromium.launch(executablePath && existsSync(executablePath) ? { executablePath } : {});
for (const [name, play] of Object.entries(scenes)) {
  const videoDir = join(tmpdir(), `tandem-gif-${name}`);
  rmSync(videoDir, { recursive: true, force: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: videoDir, size: { width: 1440, height: 900 } } });
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("tandem.settings", JSON.stringify({ theme: "dark" })));
  await page.goto("http://localhost:5173/?fake=1");
  await wait(page, 1500);
  await play(page);
  const video = await page.video()!.path();
  await ctx.close();
  // skip the first 1.5s of page load; palettegen keeps the dark UI crisp
  const vf = "fps=12,scale=1080:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5";
  const ff = Bun.spawnSync(["ffmpeg", "-y", "-loglevel", "error", "-ss", "1.5", "-i", video, "-vf", vf, join(out, `${name}.gif`)]);
  if (ff.exitCode !== 0) throw new Error(`ffmpeg ${name}: ${ff.stderr}`);
  console.log(`${name}.gif`);
}
await browser.close();
