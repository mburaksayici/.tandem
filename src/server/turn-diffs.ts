import type { Conversation } from "@shared/types";
import { agentRoutes, createAgentRuntime } from "./agent";
import { suggestApp } from "./apps";
import type { ServerCtx } from "./ctx";
import { createLinks } from "./forges/links";
import type { AreaRoutes } from "./route";
import { beforeTurnSnapshots, recordTurnDiff } from "./snapshot";
import { logClosed } from "./timeline";

/** Agent routes with shadow-git snapshots around every turn, so each turn gets a TurnDiff, its commits linked for code-host events, a timeline entry on close, and an internal-app suggestion when a turn started a dev server. */
export const agentWithDiffs: AreaRoutes = (ctx: ServerCtx) => {
  const before = new Map<string, Record<string, string>>(); // `${convId}:${turn}` -> folderId -> sha
  const links = createLinks(ctx.db);
  const heads = new Map<string, Record<string, string | null>>(); // `${convId}:${turn}` -> folderId -> git HEAD before the turn
  const folders = (conv: Conversation) =>
    conv.folderIds.flatMap((id) => {
      const row = ctx.db.query("SELECT id, path FROM folders WHERE id = ?").get(id) as { id: string; path: string } | null;
      return row ? [row] : [];
    });
  return agentRoutes(ctx, createAgentRuntime(ctx, {
    hooks: {
      beforeTurn: async (conv, turn) => {
        const [snaps, head] = await Promise.all([beforeTurnSnapshots(ctx, folders(conv)), links.heads(folders(conv))]);
        before.set(`${conv.id}:${turn}`, snaps);
        heads.set(`${conv.id}:${turn}`, head);
      },
      afterTurn: async (conv, turn) => {
        const key = `${conv.id}:${turn}`;
        const b = before.get(key);
        before.delete(key);
        const head = heads.get(key);
        heads.delete(key);
        // which commits, branch and PRs this turn made, so CI, reviews and deploys link back here
        if (head) await links.recordTurn(conv.id, turn, folders(conv), head).catch((err) => console.error(`[links] ${conv.id} turn ${turn}: ${err}`));
        suggestApp(ctx, conv, turn);
        if (b) await recordTurnDiff(ctx, conv.id, turn, folders(conv), b);
      },
      afterClose: logClosed(ctx),
    },
  }));
};
