// Diff mode: one lazily started VS Code server per app, reverse-proxied under a capability path, plus the bridge
// its tandem extension dials into. Design and measurements: spikes/vscode/README.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { zCodeSelection, zOpenDiff } from "@shared/api";
import type { Folder, TurnDiff } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { HttpError, route, type RouteDef } from "../route";
import type { Mount } from "../server";
import { snapshotDir } from "../snapshot";
import { startVscode, type VscodeProcess } from "./process";
import { diffTarget, gitWhere, inFolder, panelOfWorkspace, parseTokens, workspaceJson, workspacePath } from "./uris";

type WsData =
  | { kind: "proxy"; path: string; up?: WebSocket; queue: (string | Buffer<ArrayBuffer>)[] }
  | { kind: "bridge"; panelId: string | null };
type Reply = { ok?: true; error?: string };

const secret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
const REPLY_TIMEOUT_MS = 10_000;
const MAX_REF_TEXT = 200_000; // a selection bigger than this is a file, not a reference

type Selection = { op: "selection"; add?: boolean; path?: unknown; start?: unknown; end?: unknown; text?: unknown };

export function createVscode(ctx: ServerCtx): { routes: RouteDef<any>[]; mount: Mount } {
  // Own secrets, not the tandem token: the workbench URL is visible to every VS Code extension.
  const basePath = `/vscode/${secret()}`; // capability path: every workbench URL, asset and WebSocket carries it
  const bridgeToken = secret();
  const workspaces = join(ctx.dataDir, "workspaces");
  let vscode: Promise<VscodeProcess> | null = null;
  const windows: ServerWebSocket<WsData>[] = []; // bridge connections, oldest first; each says its panel in a hello
  const pending = new Map<string, (reply: Reply) => void>();

  const ensureStarted = (tandemHost: string) => (vscode ??= startVscode({
    dataDir: ctx.dataDir, basePath,
    env: { TANDEM_SNAP_ROOT: dirname(snapshotDir(ctx, "_")), TANDEM_VSCODE_BRIDGE_URL: `ws://${tandemHost}/api/vscode/bridge?token=${bridgeToken}` },
  }).then((p) => {
    void p.proc.exited.then((code) => { console.error(`[vscode] server exited (${code})`); vscode = null; });
    return p;
  }, (err) => { vscode = null; throw err; }));

  /** Send a command to the newest window of the panel and wait for its answer. */
  async function send(panelId: string, msg: Record<string, unknown>) {
    const target = windows.findLast((w) => w.data.kind === "bridge" && w.data.panelId === panelId);
    if (!target) throw new HttpError(409, "VS Code is not open for this panel yet");
    const id = crypto.randomUUID();
    const reply = await new Promise<Reply>((resolve) => {
      pending.set(id, resolve);
      setTimeout(() => resolve({ error: "VS Code did not answer in time" }), REPLY_TIMEOUT_MS);
      target.send(JSON.stringify({ ...msg, id }));
    });
    pending.delete(id);
    if (reply.error) throw new HttpError(502, `VS Code: ${reply.error}`);
  }

  /** A selection a window reported -> a pill for that panel's chats. The bridge token is visible to every VS Code
   *  extension, so only files inside the panel's folders get through. */
  async function onSelection(panelId: string, m: Selection) {
    const { path, start, end, text } = m;
    if (typeof path !== "string" || typeof text !== "string" || !text || text.length > MAX_REF_TEXT) return;
    if (!Number.isInteger(start) || !Number.isInteger(end) || (start as number) < 1 || (end as number) < (start as number)) return;
    const folders = ctx.db.query<Pick<Folder, "path">, [string]>("SELECT path FROM folders WHERE panel_id = ?").all(panelId);
    const hit = inFolder(folders, path);
    if (!hit) return;
    const dir = dirname(path);
    const out = await Bun.$`git -C ${dir} rev-parse --abbrev-ref HEAD --git-dir --git-common-dir --show-toplevel`.quiet().nothrow().text();
    ctx.emit({ type: m.add ? "code.added" : "code.copied", panelId, ref: { path: hit.rel, absPath: path, start: start as number, end: end as number, text, where: gitWhere(out, dir) } });
  }

  const folderRow = (id: string) => ctx.db.query<Pick<Folder, "id" | "path" | "name">, [string]>("SELECT id, path, name FROM folders WHERE id = ?").get(id);

  const routes = [
    route("GET /api/panels/:id/vscode", async ({ params, url }) => {
      const panelId = params.id!;
      if (!ctx.db.query("SELECT 1 FROM panels WHERE id = ?").get(panelId)) throw new HttpError(404, `no panel ${panelId}`);
      const folders = ctx.db.query<Pick<Folder, "path" | "name">, [string]>("SELECT path, name FROM folders WHERE panel_id = ? ORDER BY rowid").all(panelId);
      const theme = url.searchParams.get("theme") === "light" ? "light" : "dark";
      const file = workspacePath(workspaces, panelId);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(workspaceJson(folders, theme, parseTokens(url.searchParams.get("tokens"))), null, 2)); // an open window picks up the edit live
      await ensureStarted(url.host);
      return { url: `${url.origin}${basePath}/?workspace=${encodeURIComponent(file)}` };
    }),

    route("POST /api/vscode/open-diff", async ({ body }) => {
      const conv = ctx.db.query<{ panel_id: string }, [string]>("SELECT panel_id FROM conversations WHERE id = ?").get(body.convId);
      if (!conv) throw new HttpError(404, "no such conversation");
      const row = ctx.db.query<{ json: string }, [string, number]>("SELECT json FROM turn_diffs WHERE conv_id = ? AND turn = ?").get(body.convId, body.turn);
      if (!row) throw new HttpError(404, `no diff for turn ${body.turn}`);
      const diff = JSON.parse(row.json) as TurnDiff;
      // Only files this turn changed can be opened, so the path is one git reported, never one the UI made up.
      const file = diff.files.find((f) => f.folderId === body.folderId && f.path === body.path);
      if (!file) throw new HttpError(404, `${body.path} did not change in turn ${body.turn}`);
      const multiFolder = new Set(diff.files.map((f) => f.folderId)).size > 1;
      const targets = diff.files.flatMap((f) => {
        const folder = folderRow(f.folderId);
        return folder ? [{ f, t: diffTarget(diff, folder, f, multiFolder) }] : []; // a folder removed since: nothing to show
      });
      const target = targets.find((x) => x.f === file)?.t;
      if (!target) throw new HttpError(404, "that folder is no longer connected");
      await send(conv.panel_id, { op: "changes", label: `${diff.label ? `vs ${diff.label}` : `Turn ${diff.turn}`}: ${diff.files.length} changed`, files: targets.map((x) => x.t) });
      await send(conv.panel_id, { op: "open-diff", ...target });
      return { ok: true as const };
    }, zOpenDiff),

    route("POST /api/code/selection", async ({ body }) => {
      await onSelection(body.panelId, { op: "selection", ...body });
      return { ok: true as const };
    }, zCodeSelection),
  ];

  const mount: Mount = {
    async fetch(req, server: Server<WsData>) {
      const url = new URL(req.url);
      if (url.pathname === "/api/vscode/bridge") {
        if (url.searchParams.get("token") !== bridgeToken) return Response.json({ error: "unauthorized" }, { status: 401 });
        return server.upgrade(req, { data: { kind: "bridge", panelId: null } }) ? "upgraded" : new Response("expected a WebSocket upgrade", { status: 400 });
      }
      if (url.pathname !== "/vscode" && !url.pathname.startsWith("/vscode/")) return null;
      // The capability path is the auth: iframe subrequests can't carry our token.
      if (url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) return new Response("unauthorized", { status: 401 });
      const running = await vscode?.catch(() => null);
      if (!running) return new Response("VS Code is not running", { status: 503 });
      const path = url.pathname + url.search;
      if (req.headers.get("upgrade")?.toLowerCase() === "websocket") {
        return server.upgrade(req, { data: { kind: "proxy", path, queue: [] } }) ? "upgraded" : new Response("upgrade failed", { status: 400 });
      }
      const headers = new Headers(req.headers);
      headers.set("x-forwarded-host", url.host); // VS Code derives the WebSocket host from this
      return fetch(`http://localhost${path}`, { unix: running.socket, method: req.method, headers, body: req.body, redirect: "manual" } as RequestInit);
    },
    websocket: {
      async open(ws: ServerWebSocket<WsData>) {
        const d = ws.data;
        if (d.kind === "bridge") return void windows.push(ws);
        const running = await vscode?.catch(() => null);
        if (!running) return ws.close(1011, "VS Code is not running");
        const up = new WebSocket(`ws+unix://${running.socket}:${d.path}`);
        up.binaryType = "nodebuffer" as BinaryType;
        up.onopen = () => { for (const m of d.queue.splice(0)) up.send(m); };
        up.onmessage = (e) => ws.send(e.data as Buffer);
        up.onclose = () => ws.close();
        d.up = up;
      },
      message(ws: ServerWebSocket<WsData>, msg: string | Buffer<ArrayBuffer>) {
        const d = ws.data;
        if (d.kind === "proxy") return void (d.up?.readyState === WebSocket.OPEN ? d.up.send(msg) : d.queue.push(msg));
        let r: { op?: string; workspace?: unknown; id?: string } & Reply & Omit<Selection, "op">;
        try { r = JSON.parse(String(msg)); } catch { return console.error("[vscode] bridge sent non-JSON"); }
        if (r.op === "hello") {
          d.panelId = panelOfWorkspace(workspaces, r.workspace);
          windows.push(...windows.splice(windows.indexOf(ws), 1)); // the window that said hello last is the newest
        } else if (r.op === "selection") {
          if (d.panelId) void onSelection(d.panelId, r as Selection).catch((err) => console.error("[vscode] selection:", err));
        } else if (r.id) pending.get(r.id)?.(r);
      },
      close(ws: ServerWebSocket<WsData>) {
        const d = ws.data;
        if (d.kind === "bridge") windows.splice(windows.indexOf(ws), 1);
        else d.up?.close();
      },
    },
  };
  return { routes, mount };
}
