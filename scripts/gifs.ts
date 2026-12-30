// Feature GIFs for the README, recorded from the seeded fake UI in the house theme (Midnight, light).
// Needs a sandboxed dev server (never the real ~/.tandem), plus ffmpeg on PATH:
//   TANDEM_DATA_DIR=$(mktemp -d) TANDEM_PORT=7431 TANDEM_TOKEN=dev bun src/server/main.ts & bunx vite --port 5183 --strictPort &
// then: bun scripts/gifs.ts [outDir] [scene…]   (default: assets/gifs, every scene; "tour" plays them all in one GIF)
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";

const out = process.argv[2] ?? "assets/gifs";
const only = process.argv.slice(3);
const PORT = Number(process.env.GIF_PORT ?? 7431);
const UI = process.env.GIF_UI ?? "http://localhost:5183";
mkdirSync(out, { recursive: true });
const cache = join(homedir(), "Library/Caches/ms-playwright");
const dir = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1) : undefined;
const executablePath = dir && join(cache, dir, "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing");

const go = (p: Page, hash: string) => p.evaluate((h) => { location.hash = `#/${h}`; }, hash);
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);
const key = async (p: Page, k: string, gap = 450) => { await p.keyboard.press(k); await wait(p, gap); };
/** Glide the drawn cursor to the element, then click: headless frames show no real pointer. */
async function click(p: Page, l: Locator, gap = 900) {
  await l.first().scrollIntoViewIfNeeded();
  const box = await l.first().boundingBox();
  if (!box) throw new Error(`not visible: ${l}`);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 16 });
  await wait(p, 200);
  await p.mouse.down(); await p.mouse.up();
  await wait(p, gap);
}
async function hover(p: Page, l: Locator, gap = 900) {
  const box = await l.first().boundingBox();
  if (box) await p.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 16 });
  await wait(p, gap);
}
/** A caption chip, so a GIF without sound still says what it shows. */
const caption = (p: Page, text: string) => p.evaluate((t) => { document.querySelector(".g-cap")!.textContent = t; }, text);

const scenes: Record<string, (p: Page) => Promise<void>> = {
  canvas: async (p) => {
    await caption(p, "Canvas: every conversation is a card");
    await go(p, "canvas"); await wait(p, 1200);
    const cards = p.locator(".card");
    for (let i = 0; i < Math.min(3, await cards.count()); i++) await hover(p, cards.nth(i));
    await click(p, p.locator(".head-btn", { hasText: "Tidy" }), 1400);
    await click(p, cards.first(), 2200);
    await key(p, "Escape", 600);
  },
  focus: async (p) => {
    await caption(p, "Focus: drive every agent with the arrow keys");
    await go(p, "focus"); await wait(p, 900);
    for (const k of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"]) await key(p, k, 550);
    await key(p, "f", 900);
    for (let i = 0; i < 3; i++) await key(p, "ArrowDown", 400);
    await key(p, "f", 700);
    await key(p, "Enter", 400);
    await p.keyboard.type("Add the same check to the dispute webhook.", { delay: 35 });
    await key(p, "Enter", 900);
    await key(p, "Escape", 800);
  },
  needs: async (p) => {
    await caption(p, "Needs you: one queue for every agent waiting on you");
    await go(p, "history"); await wait(p, 900);
    await click(p, p.locator(".topbar .needs-you"), 1600);
    await click(p, p.getByRole("button", { name: "Allow", exact: true }), 1800);
    await key(p, "Escape", 500);
  },
  tasks: async (p) => {
    await caption(p, "Tasks: Jira, ClickUp and more, one click to a conversation");
    await go(p, "tasks"); await wait(p, 1200);
    await click(p, p.locator(".tk-acct", { hasText: "ClickUp" }), 1000);
    await click(p, p.locator(".tk-row").first(), 1400);
    await click(p, p.getByRole("button", { name: /Work on this/ }), 2200);
    await key(p, "Escape", 500);
  },
  diff: async (p) => {
    await caption(p, "Diff: every turn's changes in a VS Code editor");
    await go(p, "canvas"); await wait(p, 1000);
    await click(p, p.locator(".card", { hasText: "Refund webhook retries" }), 1500);
    await click(p, p.locator(".turn-diff").first(), 2500);
    const files = p.locator(".changed-file");
    for (const i of [2, 1, 0]) await click(p, files.nth(i), 1500);
  },
  repos: async (p) => {
    await caption(p, "Repos: GitHub, GitLab, Bitbucket, Azure, Gitea, CodeCommit");
    await go(p, "repos"); await wait(p, 1500);
    for (const row of ["check", "threads", "deploy"]) await hover(p, p.locator(`.gh-inbox li[data-kind="${row}"]`), 700);
    await caption(p, "Every deploy: commit, branch or tag, and the conversation behind it");
    await p.locator(".gh-lanes").scrollIntoViewIfNeeded(); await wait(p, 600);
    await hover(p, p.locator(".gh-lane", { hasText: "production" }), 1600);
    await p.mouse.wheel(0, -2000); await wait(p, 600);
    await caption(p, "Review bot comments: an agent fixes them, you push and reply");
    await click(p, p.locator(".gh-inbox li[data-kind=threads] a", { hasText: "Review threads" }), 1600);
    const boxes = p.locator(".gh-thread input[type=checkbox]");
    await click(p, boxes.nth(0), 500);
    await click(p, boxes.nth(1), 700);
    await click(p, p.locator(".threads-actions .with-icon"), 2200);
    await p.locator(".fix-live").scrollIntoViewIfNeeded(); await wait(p, 800);
    await click(p, p.getByRole("button", { name: "Push and reply" }), 2200);
    await caption(p, "One bell: Needs you, and Git news by repo");
    await click(p, p.locator(".topbar .needs-you"), 600);
    await click(p, p.getByRole("tab", { name: /^Git/ }), 2200);
    await key(p, "Escape", 500);
  },
  arrows: async (p) => {
    await caption(p, "Drive all of tandem with the arrow keys");
    await go(p, "focus"); await wait(p, 1200);
    await key(p, "Escape", 300);
    for (const k of ["ArrowRight", "ArrowRight", "ArrowLeft", "ArrowUp", "ArrowUp", "ArrowLeft"]) await key(p, k, 520);
    for (let i = 0; i < 7; i++) await key(p, "ArrowDown", 330);
    for (const k of ["ArrowRight", "ArrowUp", "ArrowUp", "ArrowRight"]) await key(p, k, 600);
    await key(p, "Enter", 1300);
    for (let i = 0; i < 4; i++) await key(p, "ArrowDown", 650);
    await wait(p, 1200);
  },
  timeline: async (p) => {
    await caption(p, "Timeline: what each conversation did, on a git graph");
    await go(p, "timeline"); await wait(p, 1500);
    const cards = p.locator(".tl-card");
    for (let i = 0; i < Math.min(2, await cards.count()); i++) await hover(p, cards.nth(i), 800);
    await click(p, cards.first(), 2400);
    await key(p, "Escape", 600);
  },
  // the seeded UI has no groups: run this one on the ad sandbox (AIDEMarketing/video/focus-ads/setup.sh), whose cast has them
  channels: async (p) => {
    await caption(p, "Channels: one switch turns the canvas into channels");
    await go(p, "canvas"); await wait(p, 1200);
    await click(p, p.locator(".channels-switch"), 1300);
    await caption(p, "Groups are channels, conversations are messages");
    const channel = (name: string) => p.locator(".channel-list .side-item", { hasText: name });
    await click(p, channel("refunds"), 1100);
    await click(p, channel("checkout"), 1100);
    await caption(p, "Type in the channel: the agent answers in a thread");
    await click(p, p.locator(".channel-box textarea"), 300);
    await p.keyboard.type("Add Google Pay next to Apple Pay.", { delay: 40 });
    await key(p, "Enter", 1600);
    await click(p, p.locator(".msg", { hasText: "Add Google Pay" }), 3200);
    await caption(p, "Catch up: every agent that needs you, from every panel");
    await click(p, channel("Catch up"), 1300);
    await click(p, p.getByRole("button", { name: "Allow", exact: true }), 2200);
  },
  apps: async (p) => {
    await caption(p, "Apps: the internal tools your agents built");
    await go(p, "apps"); await wait(p, 800);
    await hover(p, p.locator("main").getByText("Payouts admin"), 2200);
  },
  history: async (p) => {
    await caption(p, "History: search every conversation, open or closed");
    await go(p, "history"); await wait(p, 1000);
    await p.getByLabel("Search every conversation").pressSequentially("invoice", { delay: 120 }); await wait(p, 2500);
  },
};
const TOUR = ["canvas", "focus", "needs", "tasks", "diff", "repos", "apps", "history"];
scenes.tour = async (p) => { for (const n of TOUR) await scenes[n]!(p); };

// drawn on every page: a cursor, the last keys pressed, and the caption
const OVERLAY = () => addEventListener("DOMContentLoaded", () => {
  document.head.append(Object.assign(document.createElement("style"), { textContent: `
    .g-cur{position:fixed;left:-40px;top:-40px;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;background:rgba(40,60,120,.25);border:2px solid #1b2a4a;z-index:99999;pointer-events:none;transition:transform .08s}
    .g-cur.down{transform:scale(.7);background:rgba(70,120,255,.55)}
    :is(.shell,.content)::before,:is(.shell,.content)::after{animation-play-state:paused!important} /* the drifting glow repaints every frame: a 10x bigger GIF */
    .g-keys{position:fixed;right:24px;bottom:78px;display:flex;gap:6px;z-index:99999;pointer-events:none}
    .g-keys b{font:600 20px -apple-system,system-ui;color:#fff;background:rgba(20,24,34,.88);border-radius:9px;padding:6px 14px}
    .g-cap{position:fixed;right:24px;bottom:24px;z-index:99998;pointer-events:none;font:600 19px -apple-system,system-ui;color:#fff;background:rgba(20,24,34,.86);padding:9px 20px;border-radius:12px;white-space:nowrap}
    .g-cap:empty{display:none}` }));
  const cur = Object.assign(document.createElement("div"), { className: "g-cur" });
  const keys = Object.assign(document.createElement("div"), { className: "g-keys" });
  document.body.append(cur, keys, Object.assign(document.createElement("div"), { className: "g-cap" }));
  addEventListener("mousemove", (e) => { cur.style.left = `${e.clientX}px`; cur.style.top = `${e.clientY}px`; }, true);
  addEventListener("mousedown", () => cur.classList.add("down"), true);
  addEventListener("mouseup", () => setTimeout(() => cur.classList.remove("down"), 120), true);
  const NAMES: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc", Enter: "Enter", " ": "Space" };
  let timer = 0;
  addEventListener("keydown", (e) => {
    const typing = (e.target as HTMLElement).closest?.("input:not([type=checkbox]),textarea,[contenteditable=true]") && e.key.length === 1;
    if (typing || ["Meta", "Control", "Shift", "Alt"].includes(e.key)) return;
    keys.append(Object.assign(document.createElement("b"), { textContent: NAMES[e.key] ?? e.key.toUpperCase() }));
    while (keys.children.length > 5) keys.firstChild!.remove();
    clearTimeout(timer); timer = window.setTimeout(() => { keys.innerHTML = ""; }, 1500);
  }, true);
});

const browser = await chromium.launch(executablePath && existsSync(executablePath) ? { executablePath } : { channel: "chrome" }); // no Playwright browser downloaded: the installed Chrome
for (const [name, play] of Object.entries(scenes).filter(([n]) => !only.length || only.includes(n))) {
  const frameDir = join(tmpdir(), `tandem-gif-${name}`);
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir);
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
  page.setDefaultTimeout(8000);
  await page.addInitScript((port) => {
    (window as any).__TANDEM__ = { port, token: "dev" };
    localStorage.setItem("tandem.settings", JSON.stringify({ theme: "light", style: "midnight", look: 2 }));
    localStorage.setItem("tandem.onboarded", "1"); // else the first-run guide covers every page
  }, PORT);
  await page.addInitScript(OVERLAY);
  await page.goto(`${UI}/?fake=1&ghfake=1`);
  await page.waitForSelector(".sidebar");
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
  const vf = `fps=12,scale=${name === "tour" ? 1000 : 1280}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle`; // the tour is smaller, so the README stays light
  const ff = Bun.spawnSync(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(frameDir, "list.txt"), "-vf", vf, join(out, `${name}.gif`)]);
  if (ff.exitCode !== 0) throw new Error(`ffmpeg ${name}: ${ff.stderr}`);
  console.log(`${name}.gif (${frames.length} frames)`);
}
await browser.close();
