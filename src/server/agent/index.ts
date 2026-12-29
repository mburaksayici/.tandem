import { zAnswerPermission, zCreateConversation, zFork, zSendMessage, zUpdateConversation } from "@shared/api";
import type { Conversation } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { HttpError, route, type AreaRoutes } from "../route";
import { IMAGE_NAME, imagePath } from "./images";
import { createAgentRuntime, type AgentRuntime } from "./runtime";
import { getConversation, listMessages, listOpenConversations, panelFolders, setConversationFolders, updateConversation } from "./store";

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
    if (conv.status === "closed") throw new HttpError(409, "This conversation is closed. Bring it back to continue.");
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
    route("PATCH /api/conversations/:id", async ({ params, body }) => {
      const before = found(params.id!);
      const { folderIds, remote, ...patch } = body;
      if (patch.featureId && !db.query("SELECT 1 FROM features WHERE id = ? AND panel_id = ?").get(patch.featureId, before.panelId)) throw new HttpError(400, "That group is on another panel.");
      if (folderIds) {
        try {
          panelFolders(db, before.panelId, folderIds);
        } catch (err) {
          throw new HttpError(400, (err as Error).message);
        }
        setConversationFolders(db, before.id, folderIds);
      }
      const conversation = updateConversation(db, before.id, patch);
      ctx.emit({ type: "conversation.updated", conversation });
      if (body.model !== undefined && body.model !== before.model) await rt.setModel(before.id, body.model);
      if (body.permissionMode && body.permissionMode !== before.permissionMode) await rt.setPermissionMode(before.id, body.permissionMode);
      if (folderIds) rt.refresh(before.id);
      if (remote === undefined || remote === before.remote) return conversation;
      await rt.setRemote(before.id, remote);
      return found(before.id);
    }, zUpdateConversation),
    route("POST /api/conversations/:id/fork", ({ params, body }) => rt.fork(open(params.id!).id, body.prompt, body.turn), zFork),
    route("GET /api/conversations/:id/commands", ({ params }) => rt.commands(found(params.id!).id)),
    route("GET /api/conversations/:id/files", async ({ params, url }) => {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const conv = open(params.id!);
      const lists = await Promise.all(panelFolders(db, conv.panelId, conv.folderIds).map(async (f, i) => {
        if (!f.isGit) return [];
        const out = await Bun.$`git -C ${f.path} ls-files`.quiet().nothrow().text();
        // the primary folder's paths stay bare; the others are prefixed with their folder name
        return out.split("\n").filter((p) => p && p.toLowerCase().includes(q)).map((p) => (i ? `${f.name}/${p}` : p));
      }));
      return lists.flat().sort((a, b) => a.length - b.length).slice(0, 20);
    }),
    route("GET /api/folders/:id/branch", async ({ params }) => {
      const f = db.query<{ path: string; is_git: number }, [string]>("SELECT path, is_git FROM folders WHERE id = ?").get(params.id!);
      if (!f) throw new HttpError(404, "That folder is no longer connected.");
      if (!f.is_git) return { branch: null };
      const branch = (await Bun.$`git -C ${f.path} branch --show-current`.quiet().nothrow().text()).trim();
      return { branch: branch || null };
    }),
    route("GET /api/conversations/:id/messages", ({ params }) => listMessages(db, found(params.id!).id)),
    route("POST /api/conversations/:id/messages", async ({ params, body }) => {
      await rt.send(open(params.id!).id, body.prompt, body.images);
      return { ok: true as const };
    }, zSendMessage),
    route("GET /api/conversations/:id/images/:uuid/:n", async ({ params }) => {
      if (!/^[0-9a-f-]{36}$/.test(params.uuid!) || !/^\d$/.test(params.n!)) throw new HttpError(400, "bad image address");
      const img = await rt.image(found(params.id!).id, params.uuid!, Number(params.n));
      return new Response(img.bytes, { headers: { "Content-Type": img.mediaType, "Cache-Control": "private, max-age=31536000, immutable" } });
    }),
    route("GET /api/images/:name", async ({ params }) => {
      const file = IMAGE_NAME.test(params.name!) && Bun.file(imagePath(db, params.name!));
      if (!file || !(await file.exists())) throw new HttpError(404, "This image is no longer saved.");
      return new Response(file, { headers: { "Content-Type": file.type, "Cache-Control": "private, max-age=31536000, immutable" } });
    }),
    route("POST /api/conversations/:id/interrupt", async ({ params }) => {
      await rt.interrupt(found(params.id!).id);
      return { ok: true as const };
    }),
    route("GET /api/conversations/:id/permissions", ({ params }) => rt.pending(found(params.id!).id)),
    route("POST /api/permissions/:id", ({ params, body }) => {
      if (!rt.answer(params.id!, body)) throw new HttpError(404, "This question was already answered.");
      return { ok: true as const };
    }, zAnswerPermission),
    route("POST /api/conversations/:id/close", ({ params }) => rt.close(found(params.id!).id)),
    route("DELETE /api/conversations/:id", async ({ params }) => {
      await rt.remove(found(params.id!).id);
      return { ok: true as const };
    }),
    route("POST /api/conversations/:id/reopen", ({ params }) => rt.reopen(found(params.id!).id)),
  ];
}

export const agent: AreaRoutes = (ctx) => agentRoutes(ctx, createAgentRuntime(ctx));
