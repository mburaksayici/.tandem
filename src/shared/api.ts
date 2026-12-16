// HTTP API + WebSocket event contract. Server validates bodies with these zod schemas.
// Every request carries `Authorization: Bearer <token>` (WS / iframes: `?token=`).
import { z } from "zod";
import type {
  Conversation, Folder, GitHubRepoStatus, HistoryHit, Id, InternalApp, MarketplaceInfo, Message,
  Panel, PermissionRequest, PluginInfo, SessionState, TimelineEntry, TurnDiff,
} from "./types";

// ---- request body schemas ----
export const zCreatePanel = z.object({ name: z.string().min(1).max(80) });
export const zUpdatePanel = z.object({ name: z.string().min(1).max(80).optional(), order: z.number().int().optional() });
export const zAddFolders = z.object({ paths: z.array(z.string().startsWith("/")).min(1) });
export const zCreateConversation = z.object({
  panelId: z.string(),
  folderIds: z.array(z.string()).min(1), // first = primary cwd
  prompt: z.string().min(1),
  x: z.number(),
  y: z.number(),
});
export const zUpdateConversation = z.object({ title: z.string().optional(), x: z.number().optional(), y: z.number().optional() });
export const zSendMessage = z.object({ prompt: z.string().min(1) });
export const zAnswerPermission = z.object({ allow: z.boolean(), message: z.string().optional() });
export const zHistoryQuery = z.object({
  q: z.string(),
  panelId: z.string().optional(),
  folderId: z.string().optional(),
  from: z.number().optional(),
  to: z.number().optional(),
});
export const zOpenDiff = z.object({ convId: z.string(), turn: z.number().int(), folderId: z.string(), path: z.string() });
export const zInstallPlugin = z.object({ name: z.string().regex(/^\w[\w.-]*@\w[\w.-]*$/) });
export const zAppManifest = z.object({
  name: z.string().min(1).max(80),
  cwd: z.string().startsWith("/"),
  run: z.string().min(1),
  url: z.string().url().nullable(),
  port: z.number().int().min(1).max(65535).nullable(),
});
export const zSetGitHubToken = z.object({ token: z.string().min(10) });

type B<S extends z.ZodTypeAny> = z.infer<S>;

/** Route table: "METHOD /path" -> { body, res }. `:param` segments are path params. */
export interface Api {
  // health / boot
  "GET /api/health": { body: void; res: { ok: true; version: string } };

  // panels + folders
  "GET /api/panels": { body: void; res: Panel[] };
  "POST /api/panels": { body: B<typeof zCreatePanel>; res: Panel };
  "PATCH /api/panels/:id": { body: B<typeof zUpdatePanel>; res: Panel };
  "DELETE /api/panels/:id": { body: void; res: { ok: true } };
  "GET /api/panels/:id/folders": { body: void; res: Folder[] };
  "POST /api/panels/:id/folders": { body: B<typeof zAddFolders>; res: Folder[] };
  "DELETE /api/folders/:id": { body: void; res: { ok: true } };

  // conversations
  "GET /api/panels/:id/conversations": { body: void; res: Conversation[] }; // open ones
  "POST /api/conversations": { body: B<typeof zCreateConversation>; res: Conversation };
  "GET /api/conversations/:id": { body: void; res: Conversation }; // open or closed
  "PATCH /api/conversations/:id": { body: B<typeof zUpdateConversation>; res: Conversation };
  "GET /api/conversations/:id/messages": { body: void; res: Message[] };
  "POST /api/conversations/:id/messages": { body: B<typeof zSendMessage>; res: { ok: true } };
  "POST /api/conversations/:id/interrupt": { body: void; res: { ok: true } };
  "GET /api/conversations/:id/permissions": { body: void; res: PermissionRequest[] }; // pending
  "POST /api/permissions/:id": { body: B<typeof zAnswerPermission>; res: { ok: true } };
  "POST /api/conversations/:id/close": { body: void; res: Conversation };
  "POST /api/conversations/:id/reopen": { body: void; res: Conversation }; // bring back

  // diffs
  "GET /api/conversations/:id/diffs": { body: void; res: TurnDiff[] };
  "POST /api/vscode/open-diff": { body: B<typeof zOpenDiff>; res: { ok: true } };
  "GET /api/panels/:id/vscode": { body: void; res: { url: string } }; // starts openvscode-server lazily

  // history + timeline
  "POST /api/history/search": { body: B<typeof zHistoryQuery>; res: HistoryHit[] };
  "GET /api/panels/:id/timeline": { body: void; res: TimelineEntry[] };
  "POST /api/conversations/:id/timeline": { body: void; res: TimelineEntry }; // "log this"

  // github
  "GET /api/github": { body: void; res: GitHubRepoStatus[] };
  "POST /api/github/token": { body: B<typeof zSetGitHubToken>; res: { ok: true } };

  // plugins
  "GET /api/plugins": { body: void; res: { plugins: PluginInfo[]; marketplaces: MarketplaceInfo[] } };
  "POST /api/plugins/install": { body: B<typeof zInstallPlugin>; res: { ok: true; output: string } };

  // internal apps
  "GET /api/apps": { body: void; res: InternalApp[] };
  "POST /api/conversations/:id/flag-app": { body: void; res: InternalApp };
  "POST /api/apps/:id/run": { body: void; res: InternalApp };
  "POST /api/apps/:id/stop": { body: void; res: InternalApp };
  "POST /api/apps/:id/screenshot": { body: void; res: InternalApp };
  "GET /api/apps/:id/screenshot.png": { body: void; res: Blob };
}

export type ApiKey = keyof Api;

/** Server -> UI push events over `GET /api/events` (WebSocket). */
export type ServerEvent =
  | { type: "panel.updated"; panel: Panel }
  | { type: "folders.updated"; panelId: Id; folders: Folder[] }
  | { type: "conversation.updated"; conversation: Conversation }
  | { type: "message.appended"; message: Message }
  // streaming chunk: `text` is the NEW chunk (append it); `messageId` is "<api_message_id>:<block index>", not a stored Message.id —
  // accumulate by key and drop the buffer when the matching assistant "message.appended" arrives.
  | { type: "message.delta"; convId: Id; messageId: string; text: string }
  | { type: "permission.requested"; request: PermissionRequest }
  | { type: "permission.resolved"; id: Id; convId: Id }
  | { type: "turn.diff"; diff: TurnDiff }
  | { type: "timeline.added"; entry: TimelineEntry }
  | { type: "github.updated"; status: GitHubRepoStatus }
  | { type: "app.updated"; app: InternalApp }
  | { type: "app.suggested"; convId: Id; reason: string }
  | { type: "notify"; kind: "needs-you" | "done" | "ci-failed"; convId: Id | null; title: string; body: string }
  | { type: "state.changed"; convId: Id; from: SessionState; to: SessionState };
