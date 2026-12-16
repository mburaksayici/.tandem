import type { Conversation } from "@shared/types";
import { agentRoutes, createAgentRuntime } from "./agent";
import type { ServerCtx } from "./ctx";
import type { AreaRoutes } from "./route";
import { beforeTurnSnapshots, recordTurnDiff } from "./snapshot";
import { logClosed } from "./timeline";

/** Agent routes with shadow-git snapshots around every turn, so each turn gets a TurnDiff, and a timeline entry on close. */
export const agentWithDiffs: AreaRoutes = (ctx: ServerCtx) => {
  const before = new Map<string, Record<string, string>>(); // `${convId}:${turn}` -> folderId -> sha
  const folders = (conv: Conversation) =>
    conv.folderIds.flatMap((id) => {
      const row = ctx.db.query("SELECT id, path FROM folders WHERE id = ?").get(id) as { id: string; path: string } | null;
      return row ? [row] : [];
    });
  return agentRoutes(ctx, createAgentRuntime(ctx, {
    hooks: {
      beforeTurn: async (conv, turn) => {
        before.set(`${conv.id}:${turn}`, await beforeTurnSnapshots(ctx, folders(conv)));
      },
      afterTurn: async (conv, turn) => {
        const key = `${conv.id}:${turn}`;
        const b = before.get(key);
        before.delete(key);
        if (b) await recordTurnDiff(ctx, conv.id, turn, folders(conv), b);
      },
      afterClose: logClosed(ctx),
    },
  }));
};
