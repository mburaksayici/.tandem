import type { TurnDiff } from "@shared/types";
import { getConversation, panelFolders } from "../agent/store";
import { HttpError, route, type AreaRoutes } from "../route";
import { compareToRepo } from "./snapshot";

export { beforeTurnSnapshots, compareToRepo, diffSnapshots, readSnapshotFile, recordTurnDiff, snapshotDir, takeSnapshot } from "./snapshot";

export const snapshots: AreaRoutes = (ctx) => [
  route("GET /api/conversations/:id/diffs", ({ params }) =>
    ctx.db.query<{ json: string }, [string]>("SELECT json FROM turn_diffs WHERE conv_id = ? AND turn > 0 ORDER BY turn")
      .all(params.id!).map((r) => JSON.parse(r.json) as TurnDiff)),

  route("GET /api/conversations/:id/changes/:scope", async ({ params }) => {
    const scope = params.scope;
    if (scope !== "head" && scope !== "main") throw new HttpError(404, `no such comparison: ${scope}`);
    const conv = getConversation(ctx.db, params.id!);
    if (!conv) throw new HttpError(404, "no such conversation");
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
];
