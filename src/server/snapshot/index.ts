import { join } from "node:path";
import type { TurnDiff } from "@shared/types";
import { getConversation, panelFolders } from "../agent/store";
import { mimeOf } from "@shared/media";
import { HttpError, route, type AreaRoutes } from "../route";
import { isSafeRelPath } from "../vscode/uris";
import { compareToRepo, readSnapshotFile } from "./snapshot";

const MAX_SHOWN = 5 << 20; // the snapshot skips bigger files too
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : "");

export { beforeTurnSnapshots, compareToRepo, diffSnapshots, readSnapshotFile, recordTurnDiff, snapshotDir, takeSnapshot } from "./snapshot";

export const snapshots: AreaRoutes = (ctx) => {
  /** A file the stored diff lists: its disk copy (null once deleted) and a reader for either snapshot side. */
  const changedFile = async (params: Record<string, string | undefined>, url: URL) => {
    const row = ctx.db.query<{ json: string }, [string, number]>("SELECT json FROM turn_diffs WHERE conv_id = ? AND turn = ?").get(params.id!, Number(params.turn));
    if (!row) throw new HttpError(404, `Turn ${params.turn} has no saved changes.`);
    const diff = JSON.parse(row.json) as TurnDiff;
    const file = diff.files.find((f) => f.folderId === url.searchParams.get("folderId") && f.path === url.searchParams.get("path"));
    if (!file) throw new HttpError(404, `${url.searchParams.get("path")} did not change in this diff`);
    const old = file.oldPath ?? file.path;
    if (!isSafeRelPath(file.path) || !isSafeRelPath(old)) throw new HttpError(400, `unsafe path: ${file.path}`);
    const folder = ctx.db.query<{ path: string }, [string]>("SELECT path FROM folders WHERE id = ?").get(file.folderId);
    const before = diff.before[file.folderId], after = diff.after[file.folderId];
    if (!folder || !before || !after) throw new HttpError(404, "That folder is no longer connected. Connect it again to see its changes.");
    const disk = Bun.file(join(folder.path, file.path));
    return {
      file,
      disk: file.status !== "D" && (await disk.exists()) ? disk : null,
      side: async (which: "before" | "after") =>
        which === "before" ? (file.status === "A" ? null : readSnapshotFile(ctx, file.folderId, before, old)) : readSnapshotFile(ctx, file.folderId, after, file.path),
    };
  };
  return [
  route("GET /api/conversations/:id/diffs", ({ params }) =>
    ctx.db.query<{ json: string }, [string]>("SELECT json FROM turn_diffs WHERE conv_id = ? AND turn > 0 ORDER BY turn")
      .all(params.id!).map((r) => JSON.parse(r.json) as TurnDiff)),

  route("GET /api/conversations/:id/changes/:scope", async ({ params }) => {
    const scope = params.scope;
    if (scope !== "head" && scope !== "main") throw new HttpError(404, `no such comparison: ${scope}`);
    const conv = getConversation(ctx.db, params.id!);
    if (!conv) throw new HttpError(404, "This conversation no longer exists.");
    const folders = panelFolders(ctx.db, conv.panelId, conv.folderIds).filter((f) => f.isGit);
    const results = await Promise.all(folders.map(async (f) => ({ f, r: await compareToRepo(ctx, f, scope) })));
    const found = results.filter((x) => x.r);
    if (!found.length) throw new HttpError(404, scope === "main" ? "No main or master branch to compare with." : "No commits yet to compare with.");
    const diff: TurnDiff = {
      convId: conv.id, turn: scope === "head" ? 0 : -1, label: found[0]!.r!.label,
      files: found.flatMap((x) => x.r!.files),
      before: Object.fromEntries(found.map((x) => [x.f.id, x.r!.base])),
      after: Object.fromEntries(found.map((x) => [x.f.id, x.r!.after])),
    };
    // stored so open-diff can find it, like any turn
    ctx.db.query("INSERT OR REPLACE INTO turn_diffs (conv_id, turn, json) VALUES (?, ?, ?)").run(conv.id, diff.turn, JSON.stringify(diff));
    return diff;
  }),

  // One changed file, both sides, for Diff mode: before = the snapshot (old path for renames), after = the file on disk now
  // (the snapshot after the turn if it is gone). Only files the diff lists, so the path is one git reported.
  route("GET /api/conversations/:id/diffs/:turn/file", async ({ params, url }) => {
    const f = await changedFile(params, url);
    if (f.disk && f.disk.size > MAX_SHOWN) throw new HttpError(413, "This file is too big to show here. Open it in VS Code.");
    return { before: text(await f.side("before")), after: f.disk ? await f.disk.text() : text(await f.side("after")) };
  }),

  // One side of a changed image, video or sound, as bytes, for Diff mode to show; media only, like /api/files/raw.
  route("GET /api/conversations/:id/diffs/:turn/raw", async ({ params, url }) => {
    const type = mimeOf(url.searchParams.get("path") ?? "");
    if (!type) throw new HttpError(415, "only images, video and audio are shown inline");
    const f = await changedFile(params, url), which = url.searchParams.get("side") === "before" ? "before" : "after";
    const body = which === "after" && f.disk ? f.disk : await f.side(which);
    if (!body) throw new HttpError(404, `${f.file.path} did not exist ${which} this change.`);
    // sandbox: an SVG opened on its own can't run script on tandem's origin
    return new Response(body as BodyInit, { headers: { "Content-Type": type, "Cache-Control": "no-cache", "Content-Security-Policy": "sandbox" } });
  }),
  ];
};
