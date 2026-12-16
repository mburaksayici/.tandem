import { zAnswerPermission, zCreateConversation, zSendMessage, zUpdateConversation } from "@shared/api";
import type { Conversation } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { HttpError, route, type AreaRoutes } from "../route";
import { createAgentRuntime, type AgentRuntime } from "./runtime";
import { getConversation, listMessages, listOpenConversations, panelFolders, updateConversation } from "./store";

export { createAgentRuntime, type TurnHooks } from "./runtime";

/** Conversation routes over a runtime. Use this directly to pass hooks: `agentRoutes(ctx, createAgentRuntime(ctx, { hooks }))`. */
export function agentRoutes(ctx: ServerCtx, rt: AgentRuntime) {
  const { db } = ctx;
  const found = (id: string): Conversation => {
    const conv = getConversation(db, id);
    if (!conv) throw new HttpError(404, "no such conversation");
    return conv;
  };
  const open = (id: string) => {
    const conv = found(id);
    if (conv.status === "closed") throw new HttpError(409, "conversation is closed; reopen it first");
    return conv;
  };

  return [
    route("GET /api/panels/:id/conversations", ({ params }) => listOpenConversations(db, params.id!)),
    route("POST /api/conversations", ({ body }) => {
      try {
        panelFolders(db, body.panelId, body.folderIds);
      } catch (err) {
        throw new HttpError(400, (err as Error).message);
      }
      return rt.create(body);
    }, zCreateConversation),
    route("PATCH /api/conversations/:id", ({ params, body }) => {
      found(params.id!);
      const conversation = updateConversation(db, params.id!, body);
      ctx.emit({ type: "conversation.updated", conversation });
      return conversation;
    }, zUpdateConversation),
    route("GET /api/conversations/:id/messages", ({ params }) => listMessages(db, found(params.id!).id)),
    route("POST /api/conversations/:id/messages", async ({ params, body }) => {
      await rt.send(open(params.id!).id, body.prompt);
      return { ok: true as const };
    }, zSendMessage),
    route("POST /api/conversations/:id/interrupt", async ({ params }) => {
      await rt.interrupt(found(params.id!).id);
      return { ok: true as const };
    }),
    route("GET /api/conversations/:id/permissions", ({ params }) => rt.pending(found(params.id!).id)),
    route("POST /api/permissions/:id", ({ params, body }) => {
      if (!rt.answer(params.id!, body)) throw new HttpError(404, "no such pending permission");
      return { ok: true as const };
    }, zAnswerPermission),
    route("POST /api/conversations/:id/close", ({ params }) => rt.close(found(params.id!).id)),
    route("POST /api/conversations/:id/reopen", ({ params }) => rt.reopen(found(params.id!).id)),
  ];
}

export const agent: AreaRoutes = (ctx) => agentRoutes(ctx, createAgentRuntime(ctx));
