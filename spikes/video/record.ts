// Throwaway: records a draft launch video from the sandboxed fake UI, voiced by macOS `say`.
// Needs: TANDEM_DATA_DIR=<tmp> TANDEM_PORT=7431 TANDEM_TOKEN=dev bun src/server/main.ts, and bunx vite --port 5183.
// Run: bun spikes/video/record.ts [beat,beat…]   → /tmp/tandem-video/out/tandem-draft.mp4
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Locator, type Page } from "playwright-core";

const OUT = "/tmp/tandem-video/out";
const APP = "http://localhost:5183/?fake=1&ghfake=1";
const PAIN = `file://${import.meta.dir}/pain.html`;
const PANEL = process.env.PANEL ?? "13b73422-846c-40c2-a98b-eba1387c8e96";
const VOICE = process.env.VOICE ?? "Samantha";
const FPS = 30;
mkdirSync(OUT, { recursive: true });

type Step = { say?: string; do?: (p: Page) => Promise<unknown>; beep?: "need" | "done"; hold?: number };
type Beat = { name: string; url: string; setup?: (p: Page) => Promise<unknown>; steps: Step[] };

const sleep = (p: Page, ms: number) => p.waitForTimeout(ms);
const go = (p: Page, hash: string) => p.evaluate((h) => { location.hash = `#/${h}`; }, hash);
const key = async (p: Page, k: string, gap = 450) => { await p.keyboard.press(k); await sleep(p, gap); };
/** Glide the visible cursor to the element, then click it. */
async function click(p: Page, l: Locator) {
  await l.first().scrollIntoViewIfNeeded();
  const box = await l.first().boundingBox();
  if (!box) throw new Error(`not visible: ${l}`);
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
  await sleep(p, 250);
  await p.mouse.down(); await p.mouse.up();
}
async function hover(p: Page, l: Locator) {
  await l.first().scrollIntoViewIfNeeded().catch(() => {});
  const box = await l.first().boundingBox();
  if (box) await p.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 18 });
}
const title = (p: Page, text: string, ms = 2600) => p.evaluate(([t, ms]) => {
  const d = Object.assign(document.createElement("div"), { className: "v-title", textContent: t as string });
  document.body.append(d); setTimeout(() => d.remove(), ms as number);
}, [text, ms] as const);
const pain = (fn: string) => (p: Page) => p.evaluate(fn);
const gotIt = async (p: Page) => { const b = p.getByRole("button", { name: "Got it" }); if (await b.isVisible().catch(() => false)) await b.click(); };

// ---- the beats (narration matches what the fake UI shows) ----
const beats: Beat[] = [
  { name: "hook", url: APP, setup: async (p) => { await go(p, "focus"); await sleep(p, 900); await gotIt(p); }, steps: [
    { say: "Five coding agents are working for me right now.", do: async (p) => { await key(p, "ArrowRight", 700); await key(p, "ArrowRight", 700); } },
    { beep: "need", say: "One of them is waiting for my answer. And I know it.", do: (p) => title(p, "Agents scaled. We didn't.", 3400) },
    { hold: 800 },
  ] },
  { name: "problem", url: PAIN, setup: pain(`card("Models have a context limit.<small>So do we.</small>")`), steps: [
    { say: "Models have a context limit. So do we." },
    { say: "Like a lot of you, I run four or five agents at the same time.", do: pain(`scene("p1"); tab(0)`) },
    { say: "With only the CLI, I keep cycling through terminal tabs.", do: async (p) => { for (const n of [1, 3, 0]) { await p.evaluate(`tab(${n})`); await sleep(p, 900); } } },
    { say: "And this one has been waiting for my answer for six minutes. Nothing told me.", do: async (p) => { await p.evaluate("tab(2)"); await sleep(p, 900); await p.evaluate("clockHot()"); } },
    { say: "In an editor-first IDE, the code gets the whole screen. But I read code maybe five percent of the time.", do: pain(`scene("p3")`) },
    { say: "The conversations, where I actually spend my day, get a narrow column on the side. One at a time.", do: async (p) => { for (const n of [1, 2, 0]) { await p.evaluate(`chat(${n})`); await sleep(p, 1000); } } },
    { say: "My tasks live in a browser. So every task starts the same way.", do: pain(`scene("p4")`) },
    { say: "Copy. Switch. Paste.", do: async (p) => { await p.evaluate("copyTicket()"); await sleep(p, 900); await p.evaluate("pasteTicket()"); } },
    { say: "My agents built me internal tools. A month later, I forget how to run them.", do: async (p) => { await p.evaluate(`scene("p5")`); await p.evaluate(`typeLine("t5", '<span class="dim">$</span> cat README.md\\n# admin\\n\\n<span class="dim">$</span> npm run dev\\n<span class="bad">npm error Missing script: "dev"</span>\\n')`); } },
    { say: "And when an agent says it's done, I open yet another tab to see if CI passed.", do: async (p) => { await p.evaluate(`scene("p6")`); await sleep(p, 1200); await p.evaluate("openLog()"); } },
    { say: "Every one of those switches uses up my context. Not the model's. Mine.", do: pain(`card("Every switch costs <i>your</i> context.")`) },
    { say: "So I built tandem. An agent IDE, for people who run many coding agents at once.", do: pain(`card(".tandem<small>An IDE for people who run many coding agents.</small>")`) },
    { hold: 600 },
  ] },
  { name: "panel", url: APP, setup: async (p) => { await go(p, "canvas"); await sleep(p, 1200); }, steps: [
    { say: "Real features are never one repo.", do: (p) => hover(p, p.locator(".card").first()) },
    { say: "This panel connects the payments API, the infrastructure, the web app, and a docs folder that isn't even in git.", do: (p) => click(p, p.locator(".head-btn", { hasText: "folders" })) },
    { say: "Every conversation in the panel can see all of them.", hold: 400 },
    { do: (p) => key(p, "Escape", 600) },
  ] },
  { name: "canvas", url: APP, setup: async (p) => {
      await go(p, "canvas"); await sleep(p, 1200);
      const convs: { id: string; title: string }[] = await p.evaluate((id) => fetch(`http://localhost:7431/api/panels/${id}/conversations`, { headers: { Authorization: "Bearer dev" } }).then((r) => r.json()), PANEL);
      const ids = (...words: string[]) => convs.filter((c) => words.some((w) => c.title.includes(w))).map((c) => c.id);
      const proposals = [
        { name: "Payments", convIds: ids("Refund", "Invoice", "CSV") },
        { name: "Platform", convIds: ids("VPC", "Rate limiter") },
        { name: "Testing", convIds: ids("Flaky") },
      ];
      await p.route("**/features/suggest", (r) => setTimeout(() => r.fulfill({ json: proposals }), 1800)); // stands in for the agent's one call
      // the server lists only groups with real members, and fake conversations aren't in its db
      const made: unknown[] = [];
      await p.route("**/api/features", async (r) => { const res = await r.fetch(); const f = await res.json(); made.push(f); await r.fulfill({ json: f }); });
      await p.route("**/api/panels/*/features", (r) => r.fulfill({ json: made }));
    }, steps: [
    { say: "Every conversation is a card, with a title and a summary.", do: async (p) => { for (const i of [0, 2]) { await hover(p, p.locator(".card").nth(i)); await sleep(p, 900); } } },
    { say: "So I never reread a chat to remember what it was about." , do: (p) => hover(p, p.locator(".card").nth(4)) },
    { say: "When the canvas gets busy, I ask my agent to group the conversations by topic.", do: async (p) => { await click(p, p.locator(".head-btn", { hasText: "Suggest groups" })); await sleep(p, 700); await click(p, p.getByRole("button", { name: "Suggest", exact: true })); } },
    { say: "It proposes the groups. I pick what to apply.", do: async (p) => { await p.getByRole("button", { name: /^Apply/ }).waitFor(); await sleep(p, 600); await click(p, p.getByRole("button", { name: /^Apply/ })); } },
    { say: "Payments. Platform. Testing. And Tidy keeps them lined up.", do: async (p) => { await sleep(p, 1200); await click(p, p.locator(".head-btn", { hasText: "Tidy" })); } },
    { say: "Click a card, and it grows into the full conversation.", do: async (p) => { await sleep(p, 600); await click(p, p.locator(".card", { hasText: "Refund webhook retries" })); } },
    { hold: 1200, do: (p) => key(p, "Escape") },
  ] },
  { name: "focus", url: APP, setup: async (p) => { await go(p, "focus"); await sleep(p, 900); await gotIt(p); await sleep(p, 300); await p.keyboard.press("Escape"); await sleep(p, 300); }, steps: [
    { say: "This is Focus. All my live conversations, side by side." },
    { say: "It's like tmux, except the arrow keys are all you need.", do: async (p) => { for (const k of ["ArrowRight", "ArrowRight", "ArrowRight", "ArrowLeft", "ArrowLeft", "ArrowLeft"]) await key(p, k, 450); } },
    { say: "When an agent writes a long answer, F makes it full size, so I can actually read it.", do: async (p) => { await key(p, "Escape", 500); await key(p, "f", 900); for (let i = 0; i < 4; i++) await key(p, "ArrowDown", 500); } },
    { say: "F again, and it goes back into the grid.", do: (p) => key(p, "f", 700) },
    { say: "Enter puts me in the reply box.", do: async (p) => { await key(p, "Enter", 500); await p.keyboard.type("Nice. Add the same check to the dispute webhook too.", { delay: 38 }); } },
    { say: "Enter sends it. Escape steps out, and the arrows move again.", do: async (p) => { await key(p, "Enter", 900); await key(p, "Escape", 500); await key(p, "ArrowRight", 400); } },
    { say: "Five agents. One screen. My hands never leave the keyboard.", hold: 600 },
  ] },
  { name: "needs", url: APP, setup: async (p) => { await go(p, "canvas"); await sleep(p, 1200); }, steps: [
    { say: "Now I'll go and check something else.", do: (p) => key(p, "Control+7", 600) },
    { beep: "need", say: "That sound means an agent needs me.", hold: 300 },
    { say: "It doesn't matter which page I'm on. The top bar keeps one queue of everything waiting on me.", do: (p) => click(p, p.locator(".topbar .needs-you")) },
    { say: "This one wants to run terraform plan on staging. Allowed, without even opening the conversation.", do: async (p) => { await sleep(p, 1600); await click(p, p.getByRole("button", { name: "Allow", exact: true })); } },
    { beep: "done", say: "And that's a different sound. Work done.", hold: 300 },
    { say: "One sound for come here. One for finished. I've stopped checking tabs.", do: (p) => key(p, "Escape") },
  ] },
  { name: "diff", url: APP, setup: async (p) => { await go(p, "canvas"); await sleep(p, 1200); await p.locator(".card", { hasText: "Refund webhook retries" }).click(); await sleep(p, 1200); }, steps: [
    { say: "We're engineers. Even if it's five percent of the time, we still read the code.", do: (p) => hover(p, p.locator(".turn-diff").first()) },
    { say: "Every turn lists the files it changed. One click opens the diff, with the conversation right beside it.", do: async (p) => { await click(p, p.locator(".turn-diff").first()); await sleep(p, 2200); } },
    { say: "I can walk through every file the agent touched.", do: async (p) => { for (const i of [2, 0]) { await click(p, p.locator(".changed-file").nth(i)); await sleep(p, 1400); } } },
    { say: "And when I only want the code, the chat gets out of the way.", do: async (p) => { await click(p, p.getByRole("button", { name: "Hide chat" })); await sleep(p, 1200); } },
    { hold: 800 },
  ] },
  { name: "tasks", url: APP, setup: async (p) => { await go(p, "tasks"); await sleep(p, 1400); }, steps: [
    { say: "My tickets live here now. Jira, ClickUp, Trello, Asana, monday, and more." },
    { say: "These are the ones assigned to me.", do: (p) => click(p, p.locator(".tk-row", { hasText: "PAY-216" })) },
    { say: "One click, and the ticket becomes the first prompt of a new conversation. No copy, switch, paste.", do: async (p) => { await sleep(p, 1200); await click(p, p.getByRole("button", { name: /Work on this/ })); await sleep(p, 1500); } },
    { hold: 1000 },
  ] },
  { name: "repos", url: APP, setup: async (p) => { await go(p, "repos"); await sleep(p, 1500); }, steps: [
    { say: "An agent finishing isn't the end of the work." },
    { say: "Did CI pass? Did a reviewer push back? Is it deployed?", do: async (p) => { await p.mouse.move(720, 400, { steps: 10 }); await p.mouse.wheel(0, 300); } },
    { say: "Every repo in my panel shows that here. GitHub, GitLab, Bitbucket, Azure DevOps, and more.", do: async (p) => { await p.mouse.wheel(0, 400); } },
    { say: "And the top bar tells me the moment CI starts failing.", do: (p) => hover(p, p.locator(".ci-chip")) },
    { hold: 600 },
  ] },
  { name: "apps", url: APP, setup: async (p) => { await go(p, "canvas"); await sleep(p, 1000); }, steps: [
    { say: "Remember the internal tool I forgot how to run?", do: async (p) => { await key(p, "Meta+k", 600); await p.keyboard.type("apps", { delay: 90 }); await sleep(p, 500); await key(p, "Enter", 600); } },
    { say: "When an agent starts one, tandem saves it here. How to run it, and where it lives.", do: (p) => hover(p, p.locator("main").getByText("Payouts admin")) },
    { say: "One click, and it's running again.", hold: 400 },
  ] },
  { name: "history", url: APP, setup: async (p) => { await go(p, "canvas"); await sleep(p, 1000); }, steps: [
    { say: "Work from months ago is one sentence in your head.", do: async (p) => { await key(p, "Meta+k", 600); await p.keyboard.type("invoice", { delay: 110 }); } },
    { say: "Every conversation, open or closed, is searchable from anywhere.", do: (p) => key(p, "ArrowDown", 700) },
    { say: "I can read it again, or bring it back and keep going.", do: (p) => key(p, "ArrowDown", 700) },
    { hold: 500 },
  ] },
  { name: "close", url: APP, setup: async (p) => { await go(p, "focus"); await sleep(p, 900); await gotIt(p); }, steps: [
    { say: "tandem runs the agents you already use. Claude Code, Codex, Gemini, OpenCode, and any agent that speaks ACP." },
    { say: "It runs on macOS, Windows, and Linux. It's free, and it's open source." },
    { say: "Models have a context limit. So do we. tandem is built for ours.", do: (p) => title(p, ".tandem · github.com/mburaksayici/.tandem", 6000) },
    { hold: 2500 },
  ] },
];

// ---- overlays injected into every page: key chips, a cursor, title cards ----
const OVERLAY = () => {
  const css = `.v-keys{position:fixed;right:28px;bottom:28px;display:flex;gap:8px;z-index:99999;pointer-events:none}
  .v-keys b{font:600 22px -apple-system,system-ui;color:#fff;background:rgba(20,22,28,.88);border:1px solid rgba(255,255,255,.18);border-radius:10px;padding:8px 16px;box-shadow:0 6px 24px rgba(0,0,0,.4)}
  .v-cur{position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(255,255,255,.35);border:2px solid #fff;z-index:99999;pointer-events:none;transition:transform .08s;box-shadow:0 0 0 4px rgba(0,0,0,.15)}
  .v-cur.down{transform:scale(.7);background:rgba(110,170,255,.7)}
  .v-title{position:fixed;left:50%;top:44%;transform:translate(-50%,-50%);z-index:99998;pointer-events:none;font:700 52px -apple-system,system-ui;letter-spacing:-.02em;color:#fff;background:rgba(10,12,16,.82);padding:22px 40px;border-radius:18px;animation:vt .35s ease-out}
  @keyframes vt{from{opacity:0;transform:translate(-50%,-46%)}}`;
  addEventListener("DOMContentLoaded", () => {
    document.head.append(Object.assign(document.createElement("style"), { textContent: css }));
    const keys = Object.assign(document.createElement("div"), { className: "v-keys" });
    const cur = Object.assign(document.createElement("div"), { className: "v-cur" });
    document.body.append(keys, cur);
    addEventListener("mousemove", (e: MouseEvent) => { cur.style.left = `${e.clientX}px`; cur.style.top = `${e.clientY}px`; }, true);
    addEventListener("mousedown", () => cur.classList.add("down"), true);
    addEventListener("mouseup", () => setTimeout(() => cur.classList.remove("down"), 120), true);
    const NAMES: Record<string, string> = { ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc", Enter: "Enter", " ": "Space" };
    let timer = 0;
    addEventListener("keydown", (e: KeyboardEvent) => {
      if (["Meta", "Control", "Shift", "Alt"].includes(e.key)) return;
      const t = e.target as HTMLElement;
      const typing = t.closest?.("input,textarea,[contenteditable=true]") && e.key.length === 1 && !e.metaKey && !e.ctrlKey;
      if (typing) return; // typed prompts stay off the overlay
      const label = (e.ctrlKey ? "⌃" : "") + (e.metaKey ? "⌘" : "") + (e.shiftKey ? "⇧" : "") + (NAMES[e.key] ?? e.key.toUpperCase());
      const b = document.createElement("b"); b.textContent = label; keys.append(b);
      while (keys.children.length > 5) keys.firstChild!.remove();
      clearTimeout(timer); timer = window.setTimeout(() => { keys.innerHTML = ""; }, 1600);
    }, true);
  });
};

// ---- recording ----
const sh = (cmd: string[]) => { const r = Bun.spawnSync(cmd); if (r.exitCode !== 0) throw new Error(`${cmd[0]} failed: ${r.stderr}`); return r.stdout.toString(); };
const duration = (f: string) => Number(sh(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).trim());

// two-note beeps, like tandem's: rising = needs you, falling = done
sh(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=660:d=0.14", "-f", "lavfi", "-i", "sine=f=990:d=0.22", "-filter_complex", "[0][1]concat=n=2:v=0:a=1,volume=0.5,afade=t=out:st=0.3:d=0.06", join(OUT, "need.wav")]);
sh(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=f=880:d=0.14", "-f", "lavfi", "-i", "sine=f=587:d=0.26", "-filter_complex", "[0][1]concat=n=2:v=0:a=1,volume=0.5,afade=t=out:st=0.34:d=0.06", join(OUT, "done.wav")]);

const only = process.argv[2]?.split(",");
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const browser = await chromium.launch({ executablePath: exe });
const srt: string[] = [];

for (const [bi, beat] of beats.entries()) {
  if (only && !only.includes(beat.name)) continue;
  const dir = join(OUT, beat.name);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(join(dir, "f"), { recursive: true });
  // voice first, so each step knows how long it must last
  const lines = await Promise.all(beat.steps.map(async (s, i) => {
    if (!s.say) return null;
    const file = join(dir, `say-${i}.aiff`);
    await Bun.spawn(["say", "-v", VOICE, "-r", "178", "-o", file, s.say]).exited;
    return { file, len: duration(file) };
  }));

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
  await ctx.addInitScript(() => {
    (window as any).__TANDEM__ = { port: 7431, token: "dev" };
    localStorage.setItem("tandem.onboarded", "1");
    localStorage.setItem("tandem.settings", JSON.stringify({ theme: "dark" }));
  });
  await ctx.addInitScript(OVERLAY);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(beat.url);
  if (beat.url === APP) await page.waitForSelector(".sidebar");
  await sleep(page, 1200);
  await beat.setup?.(page);
  await page.mouse.move(640, 360);
  await sleep(page, 500);

  const cdp = await ctx.newCDPSession(page);
  const frames: { file: string; t: number }[] = [];
  const writes: Promise<number>[] = [];
  cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
    const file = join(dir, "f", `${String(frames.length).padStart(5, "0")}.jpg`);
    frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 });
    writes.push(Bun.write(file, Buffer.from(data, "base64")));
    void cdp.send("Page.screencastFrameAck", { sessionId });
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1920, maxHeight: 1080 });
  await sleep(page, 300);
  const t0 = Date.now() / 1000;
  const cues: { at: number; file: string; text?: string; len: number }[] = [];
  for (const [i, s] of beat.steps.entries()) {
    const start = Date.now() / 1000;
    if (s.beep) { cues.push({ at: start - t0, file: join(OUT, `${s.beep}.wav`), len: 0.4 }); }
    const voiceAt = start - t0 + (s.beep ? 0.55 : 0);
    if (lines[i]) cues.push({ at: voiceAt, file: lines[i]!.file, text: s.say, len: lines[i]!.len });
    try { await s.do?.(page); } catch (err) { console.error(`${beat.name}#${i}: ${(err as Error).message.split("\n")[0]}`); }
    const need = (s.beep ? 0.55 : 0) + (lines[i]?.len ?? 0) + (s.hold ?? 0) / 1000 + (s.say ? 0.35 : 0);
    const left = need - (Date.now() / 1000 - start);
    if (left > 0) await sleep(page, left * 1000);
  }
  const t1 = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  await Promise.all(writes);
  await ctx.close();

  // video: each frame lasts until the next; the clip runs from t0 to t1
  const kept = frames.filter((f, i) => f.t >= t0 || frames[i + 1]?.t! > t0);
  if (!kept.length) throw new Error(`${beat.name}: no frames`);
  const list = kept.map((f, i) => { const from = Math.max(f.t, t0); const to = kept[i + 1] ? Math.max(kept[i + 1]!.t, t0) : t1; return `file '${f.file}'\nduration ${Math.max(to - from, 0.001).toFixed(3)}`; }).join("\n") + `\nfile '${kept.at(-1)!.file}'\n`;
  await Bun.write(join(dir, "list.txt"), list);
  const len = t1 - t0;
  const audioIn = cues.flatMap((c) => ["-i", c.file]);
  const mix = cues.length
    ? cues.map((c, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(c.at * 1000)}:all=1[a${i}]`).join(";") + `;${cues.map((_, i) => `[a${i}]`).join("")}amix=inputs=${cues.length}:normalize=0,apad,atrim=0:${len.toFixed(3)}[a]`
    : `anullsrc=r=48000:cl=stereo,atrim=0:${len.toFixed(3)}[a]`;
  sh(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(dir, "list.txt"), ...audioIn,
    "-filter_complex", `[0:v]fps=${FPS},scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,format=yuv420p[v];${mix}`,
    "-map", "[v]", "-map", "[a]", "-t", len.toFixed(3), "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", join(OUT, `${String(bi).padStart(2, "0")}-${beat.name}.mp4`)]);
  await Bun.write(join(dir, "cues.json"), JSON.stringify(cues.filter((c) => c.text).map(({ at, len, text }) => ({ at, len, text }))));
  console.log(`${beat.name}: ${len.toFixed(1)} s, ${frames.length} frames`);
}
await browser.close();

// ---- stitch every recorded beat, then burn captions ----
const clips = beats.map((b, i) => ({ b, file: join(OUT, `${String(i).padStart(2, "0")}-${b.name}.mp4`) })).filter((c) => Bun.file(c.file).size > 0);
let offset = 0;
const ts = (s: number) => new Date(s * 1000).toISOString().slice(11, 23).replace(".", ",");
for (const c of clips) {
  const cues: { at: number; len: number; text: string }[] = await Bun.file(join(OUT, c.b.name, "cues.json")).json();
  for (const q of cues) srt.push(`${srt.length + 1}\n${ts(offset + q.at)} --> ${ts(offset + q.at + q.len + 0.2)}\n${q.text}\n`);
  offset += duration(c.file);
}
await Bun.write(join(OUT, "captions.srt"), srt.join("\n"));
await Bun.write(join(OUT, "clips.txt"), clips.map((c) => `file '${c.file}'`).join("\n"));
sh(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(OUT, "clips.txt"),
  "-vf", `subtitles=${join(OUT, "captions.srt")}:force_style='FontName=Helvetica Neue,FontSize=15,PrimaryColour=&H00FFFFFF,BackColour=&H99000000,BorderStyle=4,Outline=0,Shadow=0,MarginV=36'`,
  "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "aac", "-b:a", "192k", join(OUT, "tandem-draft.mp4")]);
console.log(`wrote ${join(OUT, "tandem-draft.mp4")} (${offset.toFixed(0)} s)`);
