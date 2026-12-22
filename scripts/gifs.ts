// Feature GIFs for the README, recorded from the seeded fake UI in the light theme.
// Needs the same sandboxed dev server as scripts/shots.ts, plus ffmpeg on PATH.
// then: bun scripts/gifs.ts [outDir] [scene…]   (default: assets/gifs, every scene)
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";

const out = process.argv[2] ?? "assets/gifs";
const only = process.argv.slice(3);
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
  focus: async (p) => {
    await go(p, "focus"); await wait(p, 600);
    const tip = p.getByRole("button", { name: "Got it" });
    if (await tip.isVisible()) await tip.click(); // the first-run keys tip would cover the panes
    await wait(p, 4000);
  },
  diff: async (p) => {
    await go(p, "canvas"); await wait(p, 1000);
    await p.locator(".card", { hasText: "Refund webhook retries" }).click(); await wait(p, 1500);
    await p.locator(".turn-diff").first().click(); await wait(p, 2500);
    const files = p.locator(".changed-file");
    for (const i of [2, 1, 0]) { await files.nth(i).click(); await wait(p, 1800); }
  },
  history: async (p) => {
    await go(p, "history"); await wait(p, 1000);
    await p.getByLabel("Search history").pressSequentially("invoice", { delay: 120 }); await wait(p, 2500);
  },
  apps: async (p) => { await go(p, "apps"); await wait(p, 3000); },
  repos: async (p) => { await go(p, "repos"); await wait(p, 1500); await p.mouse.wheel(0, 500); await wait(p, 2000); },
};

const browser = await chromium.launch(executablePath && existsSync(executablePath) ? { executablePath } : {});
for (const [name, play] of Object.entries(scenes).filter(([n]) => !only.length || only.includes(n))) {
  const frameDir = join(tmpdir(), `tandem-gif-${name}`);
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => localStorage.setItem("tandem.settings", JSON.stringify({ theme: "light" })));
  await page.goto("http://localhost:5173/?fake=1");
  await wait(page, 1500);
  // lossless PNG frames from the screencast: Playwright's own video is a blurry low-bitrate webm
  const cdp = await page.context().newCDPSession(page);
  const frames: { file: string; t: number }[] = [];
  const writes: Promise<number>[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(frameDir, `${String(frames.length).padStart(5, "0")}.png`);
    frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 });
    writes.push(Bun.write(file, Buffer.from(data, "base64")));
    void cdp.send("Page.screencastFrameAck", { sessionId });
  });
  await cdp.send("Page.startScreencast", { format: "png", maxWidth: 1440, maxHeight: 900 });
  await play(page);
  await cdp.send("Page.stopScreencast");
  await Promise.all(writes);
  await page.close();
  if (!frames.length) throw new Error(`${name}: no frames captured`);
  // the screencast only sends a frame when the screen changes, so each frame lasts until the next one
  const end = frames.at(-1)!.t + 1;
  const list = frames.map((f, i) => `file '${f.file}'\nduration ${((frames[i + 1]?.t ?? end) - f.t).toFixed(3)}`).join("\n") + `\nfile '${frames.at(-1)!.file}'\n`;
  await Bun.write(join(frameDir, "list.txt"), list);
  const vf = "fps=15,scale=1280:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle";
  const ff = Bun.spawnSync(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(frameDir, "list.txt"), "-vf", vf, join(out, `${name}.gif`)]);
  if (ff.exitCode !== 0) throw new Error(`ffmpeg ${name}: ${ff.stderr}`);
  console.log(`${name}.gif (${frames.length} frames)`);
}
await browser.close();
