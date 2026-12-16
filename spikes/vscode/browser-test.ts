// Drives the running spike (run.ts) in a real browser engine.
// Usage: ~/.bun/bin/bun spikes/vscode/browser-test.ts webkit|chrome   -> screenshots in /tmp/aide-wave1/B-<engine>-*.png
import { chromium, webkit, type Page } from "playwright-core";
import { appendFile, mkdir, readFile } from "node:fs/promises";

const engine = process.argv[2] === "chrome" ? "chrome" : "webkit";
const state = JSON.parse(await readFile("/tmp/aide-b/state.json", "utf8"));
const OUT = "/tmp/aide-wave1";
await mkdir(OUT, { recursive: true });
const log = (...a: unknown[]) => console.log(`[${engine}]`, ...a);
const shot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/B-${engine}-${name}.png` });

// Host page = our UI: VS Code big on the left, small chat on the right (Cursor-style).
const host = (src: string) => `<!doctype html><html><body style="margin:0;display:flex;height:100vh;font:14px system-ui;background:#111;color:#ddd">
<iframe id="vs" src="${src}" style="flex:1;border:0" allow="clipboard-read; clipboard-write"></iframe>
<aside style="width:340px;padding:12px;border-left:1px solid #333;display:flex;flex-direction:column;gap:8px">
<b>Chat (host page)</b><div id="keys">host keys: </div><div style="flex:1"></div><textarea id="chat" rows="3" placeholder="Message the agent"></textarea></aside>
<script>addEventListener("keydown", e => document.getElementById("keys").textContent += (e.metaKey ? "Cmd+" : "") + e.key + " ")</script>
</body></html>`;

const browser = engine === "chrome" ? await chromium.launch({ channel: "chrome", headless: true }) : await webkit.launch();
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });

// A real server, not page.route(): Chrome's Local Network Access check treats route-fulfilled pages as public and blocks loopback iframes.
const hostServer = Bun.serve({ hostname: "127.0.0.1", port: 5199, fetch: (req) => new Response(host(new URL(req.url).searchParams.get("src")!), { headers: { "content-type": "text/html" } }) });

async function openHost(parentOrigin: string, src: string) {
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(`${parentOrigin}/?src=${encodeURIComponent(src)}`);
  const frame = page.frameLocator("#vs");
  const ok = await frame.locator(".explorer-folders-view .monaco-list-row").first() // rows only appear once the server connection works
    .waitFor({ timeout: 30_000 }).then(() => true, () => false);
  return { page, frame, ok, ms: Date.now() - t0 };
}

const bridge = (path: string, body: unknown) => fetch(state.bridge.url + path, {
  method: "POST", headers: { authorization: `Bearer ${state.bridge.token}` }, body: JSON.stringify(body),
}).then(async (r) => `${r.status} ${await r.text()}`, (e) => `bridge down: ${e.message}`);

// ---- full flow: dev UI origin http://localhost:5199 embedding the proxy (127.0.0.1 = cross-site) ----
const { page, frame, ok, ms } = await openHost("http://localhost:5199", state.proxyUrl);
log("proxy iframe, parent http://localhost:5199 -> workbench", ok ? "LOADED" : "FAILED", `${ms}ms`);
await frame.getByText("API", { exact: false }).first().waitFor({ timeout: 15_000 }).catch(() => {});
await shot(page, "1-workbench");

// The agent edits files; we snapshot before, so diff = snapshot vs working copy.
const [api, web] = state.folders;
await appendFile(`${api.path}/src/server.ts`, `\nexport const version = "2.0.0"; // added by agent\n`);
await Bun.write(`${api.path}/src/server.ts`, (await readFile(`${api.path}/src/server.ts`, "utf8")).replace('new Response("ok")', 'Response.json({ ok: true, version })'));
await Bun.write(`${web.path}/src/App.tsx`, `export function App() {\n  return <main><h1>Hello, AIDE</h1></main>;\n}\n`);
await Bun.write(`${api.path}/src/new-route.ts`, `export const route = "/v2";\n`);
const snapUri = (f: typeof api, rel: string) => `aide-snap:/${f.id}/${state.snaps[f.id]}/${rel}`;
const fileUri = (f: typeof api, rel: string) => `file://${f.path}/${rel}`;
const files = [
  { left: snapUri(api, "src/server.ts"), right: fileUri(api, "src/server.ts"), title: "server.ts (turn 1)" },
  { left: snapUri(api, "src/new-route.ts"), right: fileUri(api, "src/new-route.ts"), title: "new-route.ts (turn 1, added)" },
  { left: snapUri(web, "src/App.tsx"), right: fileUri(web, "src/App.tsx"), title: "App.tsx (turn 1)" },
];
let res = "";
for (let i = 0; i < 40 && !res.startsWith("200"); i++, await Bun.sleep(250)) res = await bridge("/changes", { label: "Turn 1: 3 files", files });
log("bridge /changes ->", res);
log("bridge /open-diff ->", await bridge("/open-diff", files[0]));
const diff = await frame.locator(".monaco-diff-editor").first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
log("diff editor visible:", diff);
await page.waitForTimeout(800);
await shot(page, "2-diff");

// Typing focus + Cmd+F inside the editor; host must not receive those keys.
await frame.getByText("added by agent").first().click(); // click real text: empty editor area does not take the caret
await page.keyboard.press("End");
await page.keyboard.type(" typed in iframe");
const typed = await frame.locator(".view-line", { hasText: /typed\sin\siframe/ }).first() // \s: Monaco renders spaces as nbsp
  .waitFor({ timeout: 5_000 }).then(() => true, () => false);
log("typing reaches editor:", typed);
await page.keyboard.press("Meta+f");
await page.keyboard.type("version");
const find = await frame.locator(".editor.modified .find-widget.visible").first().waitFor({ timeout: 5_000 }).then(() => true, () => false);
log("Cmd+F find widget:", find);
await shot(page, "3-find");
await page.keyboard.press("Escape");
await page.keyboard.press("Meta+Shift+f");
await page.keyboard.type("health");
const search = await frame.locator(".search-view .results .monaco-list-row").first().waitFor({ timeout: 10_000 }).then(() => true, () => false);
log("Cmd+Shift+F search results:", search);
await shot(page, "4-search");
await page.keyboard.press("Meta+Shift+x");
await page.keyboard.type("prettier");
const ext = await frame.locator(".extensions-viewlet .monaco-list-row").first().waitFor({ timeout: 20_000 }).then(() => true, () => false);
log("Extensions view (Open VSX) results:", ext);
await page.waitForTimeout(1500);
await shot(page, "5-extensions");
log("keys seen by host page while VS Code focused:", JSON.stringify(await page.locator("#keys").innerText()));
await page.locator("#chat").click();
await page.keyboard.type("hi");
log("host chat input still works:", (await page.locator("#chat").inputValue()) === "hi");
await page.close();

// ---- origin matrix: iframe straight to VS Code on TCP with its own cookie token (the naive setup) ----
const tkn = crypto.randomUUID();
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VSCODE_")));
const direct = Bun.spawn([`${process.env.HOME}/.aide/vscode/1.143.17232/node`, `${process.env.HOME}/.aide/vscode/1.143.17232/out/server-main.js`, "--host", "127.0.0.1", "--port", "7821",
  "--connection-token", tkn, "--accept-server-license-terms", "--telemetry-level", "off",
  "--user-data-dir", "/tmp/aide-b/direct-user-data", "--extensions-dir", "/tmp/aide-b/direct-extensions"], { env, stdout: "ignore" });
while (!(await fetch(`http://127.0.0.1:7821/version?tkn=${tkn}`).then((r) => r.ok, () => false))) await Bun.sleep(100);
const directUrl = `http://localhost:7821/?workspace=${encodeURIComponent(state.workspace)}&tkn=${tkn}`;
for (const parent of ["http://localhost:5199", "http://127.0.0.1:5199"]) {
  const r = await openHost(parent, directUrl);
  const why = r.ok ? "" : await r.frame.locator(".monaco-dialog-box, body").first().innerText().catch(() => "?");
  log(`direct iframe localhost:7821?tkn=, parent ${parent} ->`, r.ok ? "LOADED" : `FAILED (${why.trim().replace(/\s+/g, " ").slice(0, 120)})`, `${r.ms}ms`);
  await shot(r.page, `matrix-direct-${parent.includes("127") ? "crosssite" : "samesite"}`);
  await r.page.close();
}
direct.kill();
hostServer.stop(true);
await browser.close();
