import type { TurnDiff } from "@shared/types";
import { route, type AreaRoutes } from "../route";

export { beforeTurnSnapshots, diffSnapshots, readSnapshotFile, recordTurnDiff, snapshotDir, takeSnapshot } from "./snapshot";

export const snapshots: AreaRoutes = (ctx) => [
  route("GET /api/conversations/:id/diffs", ({ params }) =>
    ctx.db.query<{ json: string }, [string]>("SELECT json FROM turn_diffs WHERE conv_id = ? ORDER BY turn")
      .all(params.id!).map((r) => JSON.parse(r.json) as TurnDiff)),
];
