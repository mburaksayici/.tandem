// Internal apps (M11): flag from a conversation (Haiku reads how to run it), run/stop, screenshot, edit.
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { ZodType } from "zod";
import { z } from "zod";
import { zAppManifest } from "@shared/api";
import type { Conversation, Id, InternalApp } from "@shared/types";
import { askHelper } from "../agent/helper";
import type { AgentSdk } from "../agent/sdk";
import { getConversation, listTexts } from "../agent/store";
import { spawnOpen, urlOpener } from "../files";
import type { ServerCtx } from "../ctx";
import { HttpError, route, type AreaRoutes, type RouteDef } from "../route";
import { detectDevServer } from "./detect";
import { extractManifest } from "./extract";
import { appUrl, checkManifest, type AppManifest } from "./manifest";
import { createRunner } from "./runner";
import { screenshot } from "./screenshot";
import {
  appForConversation, folderPaths, getApp, insertApp, listApps, panelFolderPaths, setScreenshot, updateApp, type StoredApp,
} from "./store";

// Routes beyond src/shared/api.ts (proposed for it in the report); bodies validated here.
export const zCreateApp = zAppManifest.extend({ convId: z.string().nullable().optional(), panelId: z.string().optional() });
export const zOpenUrl = z.object({ url: z.url({ protocol: /^https?$/ }) });
type ExtraHandler = (args: { params: Record<string, string>; body: unknown }) => unknown;
const extra = (key: string, handler: ExtraHandler, schema?: ZodType) => ({ key, handler, schema }) as unknown as RouteDef<any>;

const suggested = new Set<Id>(); // shortcut: in memory, so a server restart may suggest a conversation once more

/** After a turn: if its tool calls/outputs started a dev server, suggest saving the app (once per conversation). */
export function suggestApp(ctx: ServerCtx, conv: Conversation, turn: number): void {
  if (conv.isApp || suggested.has(conv.id)) return;
  const texts = ctx.db.query<{ text: string; raw: string }, [string, number]>("SELECT text, raw FROM messages WHERE conv_id = ? AND turn = ? AND role = 'tool' ORDER BY ts, rowid")
    .all(conv.id, turn).map((m) => `${m.text}\n${m.raw}`);
  const reason = detectDevServer(texts);
  if (!reason) return;
  suggested.add(conv.id);
  ctx.emit({ type: "app.suggested", convId: conv.id, reason });
}

export function createApps(ctx: ServerCtx, opts: { sdk?: AgentSdk } = {}) {
  const { db, emit } = ctx;
  const shotsDir = join(ctx.dataDir, "apps");
  mkdirSync(shotsDir, { recursive: true });

  const withState = (a: StoredApp): InternalApp => ({ ...a, running: runner.isRunning(a.id) });
  const publish = (a: StoredApp) => {
    const app = withState(a);
    emit({ type: "app.updated", app });
    return app;
  };
  const found = (id: string) => {
    const a = getApp(db, id);
    if (!a) throw new HttpError(404, "This app was deleted.");
    return a;
  };
  /** Valid manifest whose cwd is inside `folders` and exists, else 422 with a message for the form. */
  const valid = (raw: unknown, folders: string[]): AppManifest => {
    // compare real paths: folders are stored resolved (/tmp -> /private/tmp), and a symlink must not lead outside
    const cwd = (raw as { cwd?: unknown } | null)?.cwd;
    if (typeof cwd === "string" && isAbsolute(cwd) && existsSync(cwd)) raw = { ...(raw as object), cwd: realpathSync(cwd) };
    const r = checkManifest(raw, folders);
    if ("error" in r) throw new HttpError(422, r.error);
    if (!existsSync(r.manifest.cwd) || !statSync(r.manifest.cwd).isDirectory()) throw new HttpError(422, `The app's folder ${r.manifest.cwd} is gone. Press Edit to choose another.`);
    return r.manifest;
  };
  const markApp = (convId: Id) => {
    db.run("UPDATE conversations SET is_app = 1, updated_at = ? WHERE id = ?", [Date.now(), convId]);
    const conversation = getConversation(db, convId);
    if (conversation) emit({ type: "conversation.updated", conversation });
  };

  async function shoot(id: Id): Promise<StoredApp> {
    const a = found(id);
    const url = appUrl(a);
    if (!url) throw new HttpError(400, "Add a URL or port to this app to get a preview.");
    const file = join(shotsDir, `${id}.png`);
    try {
      await screenshot(url, file);
    } catch (err) {
      throw new HttpError(502, `screenshot of ${url} failed: ${(err as Error).message.split("\n")[0]}`);
    }
    return setScreenshot(db, id, file);
  }

  const runner = createRunner({
    onExit: (id) => { const a = getApp(db, id); if (a) publish(a); },
    onReady: (id) => {
      shoot(id).then(publish, (err) => console.error(`[apps] auto-screenshot ${id} failed: ${(err as Error).message}`));
    },
  });

  // Never leave the user's dev servers orphaned. shortcut: `bun --hot` reloads don't stop the old runner's apps; restart the server instead.
  process.once("exit", () => runner.killAll());
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(sig, () => { runner.killAll(); process.exit(128 + (sig === "SIGHUP" ? 1 : sig === "SIGINT" ? 2 : 15)); });

  const routes: RouteDef<any>[] = [
    route("GET /api/apps", () => listApps(db).map(withState)),

    route("POST /api/conversations/:id/flag-app", async ({ params }) => {
      const conv = getConversation(db, params.id!);
      if (!conv) throw new HttpError(404, "no such conversation");
      const existing = appForConversation(db, conv.id);
      if (existing) return withState(existing);
      const folders = folderPaths(db, conv.folderIds);
      let raw: unknown;
      try {
        raw = await extractManifest(askHelper(db, opts.sdk && (() => opts.sdk!)), listTexts(db, conv.id), folders);
      } catch (err) {
        console.error(`[apps] manifest extraction for ${conv.id} failed: ${err}`);
      }
      if (raw === undefined) throw new HttpError(422, "Couldn't read how to run an app from this conversation. Fill it in below.");
      const app = insertApp(db, conv.panelId, conv.id, valid(raw, folders));
      markApp(conv.id);
      return publish(app);
    }),

    extra("POST /api/apps", ({ body }) => {
      const { convId, panelId, ...manifest } = body as z.infer<typeof zCreateApp>;
      const conv = convId ? getConversation(db, convId) : null;
      if (convId && !conv) throw new HttpError(404, "no such conversation");
      const panel = conv?.panelId ?? panelId;
      if (!panel) throw new HttpError(400, "panelId or convId is required");
      const app = insertApp(db, panel, conv?.id ?? null, valid(manifest, panelFolderPaths(db, panel)));
      if (conv) markApp(conv.id);
      return publish(app);
    }, zCreateApp),

    extra("PATCH /api/apps/:id", ({ params, body }) => {
      const a = found(params.id!);
      return publish(updateApp(db, a.id, valid(body, panelFolderPaths(db, a.panelId))));
    }, zAppManifest),

    route("POST /api/apps/:id/run", ({ params }) => {
      const a = found(params.id!);
      runner.start(a.id, a.run, a.cwd, appUrl(a));
      return publish(a);
    }),

    route("POST /api/apps/:id/stop", async ({ params }) => {
      const a = found(params.id!);
      await runner.stop(a.id);
      return publish(a);
    }),

    route("POST /api/apps/:id/screenshot", async ({ params }) => publish(await shoot(params.id!))),

    route("GET /api/apps/:id/screenshot.png", ({ params }) => {
      const a = found(params.id!);
      if (!a.screenshotPath || !existsSync(a.screenshotPath)) throw new HttpError(404, "no screenshot yet");
      return new Response(Bun.file(a.screenshotPath), { headers: { "Content-Type": "image/png", "Cache-Control": "no-cache" } });
    }),

    extra("GET /api/apps/:id/logs", ({ params }) => ({ lines: runner.logs(found(params.id!).id) })),

    // A safe opener for link-outs: Tauri has no opener plugin; http(s) only, argv spawn, the system browser decides.
    extra("POST /api/open-url", async ({ body }) => {
      const { url } = body as z.infer<typeof zOpenUrl>;
      await spawnOpen(urlOpener(url));
      return { ok: true };
    }, zOpenUrl),
  ];
  return { routes, runner };
}

export const apps: AreaRoutes = (ctx) => createApps(ctx).routes;
