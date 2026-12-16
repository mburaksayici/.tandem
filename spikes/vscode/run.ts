// Spike launcher: demo folders + shadow-git snapshot + VS Code server on a unix socket
// + one Bun server that reverse-proxies VS Code under a capability path and hosts the extension bridge.
// Usage: ~/.bun/bin/bun spikes/vscode/run.ts   (Ctrl+C stops everything). Writes /tmp/aide-b/state.json.
import { $, type ServerWebSocket } from "bun";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// VSCodium reh-web darwin-arm64. Spawn its node directly: bin/codium-server is a bash wrapper without exec, so killing it orphans the server.
const VSCODE_ROOT = join(homedir(), ".aide/vscode/1.143.17232");
const VSCODE = [join(VSCODE_ROOT, "node"), join(VSCODE_ROOT, "out/server-main.js")];
const BASE = "/tmp/aide-b";
const SNAP_ROOT = join(homedir(), ".aide/snap");
const rand = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");

// ---- 1. demo: two non-git folders, each with a shadow-git snapshot ----
await rm(BASE, { recursive: true, force: true });
const folders = [
  { id: "spike-api", path: `${BASE}/demo/api`, name: "api" },
  { id: "spike-web", path: `${BASE}/demo/web`, name: "web" },
] as const;
await mkdir(`${folders[0].path}/src`, { recursive: true });
await mkdir(`${folders[1].path}/src`, { recursive: true });
await writeFile(`${folders[0].path}/src/server.ts`, `export function handler(req: Request) {\n  const url = new URL(req.url);\n  if (url.pathname === "/health") return new Response("ok");\n  return new Response("not found", { status: 404 });\n}\n`);
await writeFile(`${folders[1].path}/src/App.tsx`, `export function App() {\n  return <h1>Hello</h1>;\n}\n`);

async function snapshot(id: string, workTree: string, message: string): Promise<string> {
  const g = ["--git-dir", join(SNAP_ROOT, id), "--work-tree", workTree];
  await $`git ${g} init -q`.quiet();
  await $`git ${g} add -A`.quiet();
  await $`git ${g} -c user.name=aide -c user.email=aide@localhost commit -q --allow-empty -m ${message}`.quiet();
  return (await $`git ${g} rev-parse HEAD`.text()).trim();
}
await mkdir(SNAP_ROOT, { recursive: true });
await rm(join(SNAP_ROOT, "spike-api"), { recursive: true, force: true });
await rm(join(SNAP_ROOT, "spike-web"), { recursive: true, force: true });
const snaps = Object.fromEntries(await Promise.all(folders.map(async (f) => [f.id, await snapshot(f.id, f.path, "before turn 1")])));

const workspace = `${BASE}/demo/panel.code-workspace`;
await writeFile(workspace, JSON.stringify({ folders: folders.map((f) => ({ path: f.path, name: f.name })) }, null, 2));

// ---- 2. VS Code server ----
await cp(join(import.meta.dir, "extension"), `${BASE}/extensions/aide.aide-bridge-0.0.1`, { recursive: true });

const proxyPort = 7812;
const socket = `${BASE}/vscode.sock`; // only our proxy can reach it: browsers cannot open unix sockets
const basePath = `/vscode/${rand()}`; // capability path = the auth; every subresource and WS URL carries it
const bridgeToken = rand();

// Drop VSCODE_* vars inherited from whatever launched us (else the server attaches to the parent editor's IPC).
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VSCODE_")));
const t0 = performance.now();
const server = Bun.spawn([
  ...VSCODE, "--socket-path", socket, "--without-connection-token", "--server-base-path", basePath,
  "--default-workspace", workspace, "--disable-workspace-trust", // the agent already edits these folders; trust prompts add nothing
  "--reconnection-grace-time", "60", // default 3h keeps a closed window's extension host (+tsservers, ~700MB) alive
  "--accept-server-license-terms", "--telemetry-level", "off",
  "--user-data-dir", `${BASE}/user-data`, "--extensions-dir", `${BASE}/extensions`,
], {
  env: { ...env, AIDE_SNAP_ROOT: SNAP_ROOT, AIDE_VSCODE_BRIDGE_URL: `ws://127.0.0.1:${proxyPort}/bridge?token=${bridgeToken}` },
  stdout: Bun.file(`${BASE}/server.log`), stderr: "inherit",
});
for (;;) {
  const ok = await fetch(`http://localhost${basePath}/version`, { unix: socket } as RequestInit).then((r) => r.ok, () => false);
  if (ok) break;
  if (performance.now() - t0 > 20_000) throw new Error("VS Code server did not start, see /tmp/aide-b/server.log");
  await Bun.sleep(50);
}
const serverReadyMs = Math.round(performance.now() - t0);

// ---- 3. one Bun server: reverse proxy + extension bridge ----
// /vscode/<capability>/...  -> VS Code over the unix socket (HTTP + WebSocket)
// /bridge?token=            <- extension hosts dial in; the newest connection is the window the user sees
// POST /aide/<op> (Bearer)  -> sends {op, ...body} to the newest window and waits for its reply
type WsData = { kind: "proxy"; path: string; up?: WebSocket; queue: (string | Buffer<ArrayBuffer>)[] } | { kind: "bridge" };
const windows: ServerWebSocket<WsData>[] = [];
const pending = new Map<string, (reply: { ok?: true; error?: string }) => void>();

Bun.serve<WsData>({
  hostname: "127.0.0.1",
  port: proxyPort,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/bridge" && url.searchParams.get("token") === bridgeToken) {
      return srv.upgrade(req, { data: { kind: "bridge" } }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    if (url.pathname.startsWith("/aide/") && req.method === "POST" && req.headers.get("authorization") === `Bearer ${bridgeToken}`) {
      const target = windows.at(-1);
      if (!target) return Response.json({ error: "no VS Code window connected" }, { status: 503 });
      const id = crypto.randomUUID();
      const reply = new Promise<{ error?: string }>((resolve) => {
        pending.set(id, resolve);
        setTimeout(() => resolve({ error: "timeout: window did not answer" }), 10_000);
      });
      target.send(JSON.stringify({ ...(await req.json()), op: url.pathname.slice("/aide/".length), id }));
      const r = await reply;
      pending.delete(id);
      return Response.json(r, { status: r.error ? 502 : 200 });
    }
    if (url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) return new Response("unauthorized", { status: 401 });
    const path = url.pathname + url.search;
    if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
      return srv.upgrade(req, { data: { kind: "proxy", path, queue: [] } }) ? undefined : new Response("upgrade failed", { status: 400 });
    }
    const headers = new Headers(req.headers);
    headers.set("x-forwarded-host", url.host); // VS Code derives remoteAuthority (the WS host) from this
    return fetch(`http://localhost${path}`, { unix: socket, method: req.method, headers, body: req.body, redirect: "manual" } as RequestInit);
  },
  websocket: {
    open(ws) {
      const d = ws.data;
      if (d.kind === "bridge") return void windows.push(ws);
      const up = new WebSocket(`ws+unix://${socket}:${d.path}`);
      up.binaryType = "nodebuffer" as BinaryType;
      up.onopen = () => { for (const m of d.queue.splice(0)) up.send(m); };
      up.onmessage = (e) => ws.send(e.data as Buffer);
      up.onclose = () => ws.close();
      d.up = up;
    },
    message(ws, msg) {
      const d = ws.data;
      if (d.kind === "bridge") {
        const r = JSON.parse(String(msg));
        return void pending.get(r.id)?.(r);
      }
      d.up!.readyState === WebSocket.OPEN ? d.up!.send(msg) : d.queue.push(msg);
    },
    close(ws) {
      const d = ws.data;
      if (d.kind === "bridge") windows.splice(windows.indexOf(ws), 1);
      else d.up?.close();
    },
  },
});

const state = {
  proxyUrl: `http://127.0.0.1:${proxyPort}${basePath}/`,
  bridge: { url: `http://127.0.0.1:${proxyPort}/aide`, token: bridgeToken },
  snapRoot: SNAP_ROOT, folders, snaps, workspace, serverPid: server.pid, serverReadyMs,
};
await writeFile(`${BASE}/state.json`, JSON.stringify(state, null, 2));
console.log(JSON.stringify(state, null, 2));

const stop = () => { server.kill(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
