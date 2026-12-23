import type { Conversation } from "@shared/types";
import { askHelper } from "../agent/helper";
import { getConversation } from "../agent/store";
import type { ServerCtx } from "../ctx";
import { HttpError, route, type AreaRoutes } from "../route";
import { backfill, createTimelineEntry, listEntries } from "./entries";
import { workLogWriter } from "./worklog";

export { createTimelineEntry } from "./entries";
export { workLogWriter } from "./worklog";

/** Close hook: log the conversation's work with the model. Wired in turn-diffs.ts. */
export const logClosed = (ctx: ServerCtx, writer = workLogWriter(askHelper(ctx.db))) => async (conv: Conversation) => {
  await createTimelineEntry(ctx, conv.id, { writer, forClose: true });
};

export const timeline: AreaRoutes = (ctx) => {
  const writer = workLogWriter(askHelper(ctx.db));
  const found = (id: string) => {
    const conv = getConversation(ctx.db, id);
    if (!conv) throw new HttpError(404, "no such conversation");
    return conv;
  };
  return [
    route("GET /api/panels/:id/timeline", async ({ params }) => {
      await backfill(ctx, params.id!);
      return listEntries(ctx.db, params.id!);
    }),
    route("POST /api/conversations/:id/timeline", ({ params }) => createTimelineEntry(ctx, found(params.id!).id, { writer })),
    // the timeline's "Read conversation" needs the conversation itself; nothing else served one by id
    route("GET /api/conversations/:id", ({ params }) => found(params.id!)),
  ];
};
