// HTTP API + WebSocket event contract. Server validates bodies with these zod schemas.
// Every request carries `Authorization: Bearer <token>` (WS / iframes: `?token=`).
import { z } from "zod";
import type {
  Conversation, Folder, ForgeAccount, ForgeKind, Task, TrackerAccount, HistoryHit, PullDetail, RepoStatus, Id, InternalApp, MarketplaceInfo, Message,
  Panel, PermissionRequest, PluginInfo, SessionState, TimelineEntry, TurnDiff,
} from "./types";

// ---- request body schemas ----
export const zCreatePanel = z.object({ name: z.string().min(1).max(80) });
export const zUpdatePanel = z.object({ name: z.string().min(1).max(80).optional(), order: z.number().int().optional() });
export const zAddFolders = z.object({ paths: z.array(z.string().startsWith("/")).min(1) });
export const zAgentKind = z.enum(["claude", "codex", "gemini", "opencode"]);
export const zPermissionMode = z.enum(["default", "acceptEdits", "auto", "bypassPermissions"]);
export const zEffort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export const zCreateConversation = z.object({
  panelId: z.string(),
  agent: zAgentKind.optional(), // default claude
  model: z.string().min(1).nullable().optional(),
  permissionMode: zPermissionMode.optional(), // default: acceptEdits
  effort: zEffort.nullable().optional(),
  thinking: z.boolean().optional(),
  folderIds: z.array(z.string()).min(1), // first = primary cwd
  prompt: z.string().min(1),
  x: z.number(),
  y: z.number(),
});
export const zUpdateConversation = z.object({
  title: z.string().optional(),
  model: z.string().min(1).nullable().optional(), // applies from the next turn
  permissionMode: zPermissionMode.optional(), // applies at once to a live session
  effort: zEffort.nullable().optional(), // applies from the next turn
  thinking: z.boolean().optional(), // applies from the next turn
  folderIds: z.array(z.string()).min(1).optional(), // first = primary cwd; applies from the next session
  x: z.number().optional(),
  y: z.number().optional(),
});
export const zFork = z.object({ prompt: z.string().min(1).optional() }); // branch from the current turn into a new conversation
// images go to the agent as base64; AIDE keeps none, it reads them back from the agent's transcript
export const zImage = z.object({ mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]), data: z.string().min(1).max(7_000_000) }); // ~5 MB, the API's per-image cap
export const zSendMessage = z.object({ prompt: z.string(), images: z.array(zImage).max(8).optional() })
  .refine((b) => b.prompt.trim() || b.images?.length, "Type a message or attach an image.");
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
export const zForgeKind = z.enum(["github", "gitlab", "bitbucket", "azure", "gitea", "aws"]);
// host: a bare hostname (self-hosted GitLab/Gitea, GitHub Enterprise) or, for aws, a region like "eu-west-1"
const zHost = z.string().regex(/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/i).max(253);
export const zSaveAccount = z.object({
  forge: zForgeKind,
  host: zHost,
  token: z.string().trim().min(8).max(4096), // aws: the secret access key
  username: z.string().trim().min(1).max(256).optional(), // bitbucket: Atlassian email; aws: access key id
});
export const zRemoveAccount = z.object({ forge: zForgeKind, host: zHost });
export const zTrackerKind = z.enum(["jira", "monday", "trello", "smartsheet", "asana", "clickup", "redmine"]);
export const zSaveTracker = z.object({
  kind: zTrackerKind,
  host: zHost,
  token: z.string().trim().min(8).max(4096),
  username: z.string().trim().min(1).max(256).optional(), // jira: email; trello: API key
  scope: z.array(z.string().max(128)).max(200).nullable().optional(),
});
export const zTrackerRef = z.object({ kind: zTrackerKind, host: zHost });
export const zTrackerScope = zTrackerRef.extend({ scope: z.array(z.string().max(128)).max(200).nullable() });
export const zTrackerRefresh = zTrackerRef.partial();
export const zMergePull = z.object({ method: z.enum(["squash", "merge", "rebase"]) });
export const zPullComment = z.object({ body: z.string().trim().min(1).max(65_000) });

export const zStt = z.object({ agent: z.enum(["claude", "codex", "gemini", "opencode"]), audio: z.string().max(14_000_000), language: z.string().max(16) }); // audio: base64 of 16 kHz mono 16-bit PCM

type B<S extends z.ZodTypeAny> = z.infer<S>;

/** Route table: "METHOD /path" -> { body, res }. `:param` segments are path params. */
export interface Api {
  // health / boot
  "GET /api/health": { body: void; res: { ok: true; version: string } };
  "POST /api/stt": { body: B<typeof zStt>; res: { text: string } }; // 501: this agent has none, 502: it failed; the UI falls back to the system's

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
  "GET /api/conversations/:id/images/:uuid/:n": { body: void; res: Blob }; // the n-th image of a user message, from the agent's transcript
  "POST /api/conversations/:id/fork": { body: B<typeof zFork>; res: Conversation };
  "GET /api/conversations/:id/files": { body: void; res: string[] }; // ?q= filters; @-mention picker
  "GET /api/folders/:id/branch": { body: void; res: { branch: string | null } };
  "POST /api/conversations/:id/interrupt": { body: void; res: { ok: true } };
  "GET /api/conversations/:id/permissions": { body: void; res: PermissionRequest[] }; // pending
  "POST /api/permissions/:id": { body: B<typeof zAnswerPermission>; res: { ok: true } };
  "POST /api/conversations/:id/close": { body: void; res: Conversation };
  "DELETE /api/conversations/:id": { body: void; res: { ok: true } }; // for good: messages, diffs and search entries too
  "POST /api/conversations/:id/reopen": { body: void; res: Conversation }; // bring back

  // diffs
  "GET /api/conversations/:id/diffs": { body: void; res: TurnDiff[] };
  "POST /api/vscode/open-diff": { body: B<typeof zOpenDiff>; res: { ok: true } };
  "GET /api/panels/:id/vscode": { body: void; res: { url: string } }; // starts openvscode-server lazily

  // history + timeline
  "POST /api/history/search": { body: B<typeof zHistoryQuery>; res: HistoryHit[] };
  "GET /api/panels/:id/timeline": { body: void; res: TimelineEntry[] };
  "POST /api/conversations/:id/timeline": { body: void; res: TimelineEntry }; // "log this"

  // code hosts: one status per folder with a known remote; a PR is addressed by its folder
  "GET /api/repos": { body: void; res: RepoStatus[] };
  "GET /api/repos/:folderId/pulls/:number": { body: void; res: PullDetail & { forge: ForgeKind; host: string } };
  "POST /api/repos/:folderId/pulls/:number/merge": { body: B<typeof zMergePull>; res: { ok: true } };
  "POST /api/repos/:folderId/pulls/:number/comments": { body: B<typeof zPullComment>; res: { ok: true } };
  "GET /api/forges/accounts": { body: void; res: ForgeAccount[] };
  "POST /api/forges/accounts": { body: B<typeof zSaveAccount>; res: ForgeAccount }; // checks the credential with the forge first
  "DELETE /api/forges/accounts": { body: B<typeof zRemoveAccount>; res: { ok: true } };

  // task trackers (Jira, Monday, Trello, Smartsheet, Asana, ClickUp, Redmine): read-only, "assigned to me"
  "GET /api/trackers/accounts": { body: void; res: TrackerAccount[] };
  "POST /api/trackers/accounts": { body: B<typeof zSaveTracker>; res: TrackerAccount }; // checks the credential with the tracker first
  "DELETE /api/trackers/accounts": { body: B<typeof zTrackerRef>; res: { ok: true } };
  "POST /api/trackers/scope": { body: B<typeof zTrackerScope>; res: TrackerAccount };
  "GET /api/trackers/tasks": { body: void; res: Task[] };
  "POST /api/trackers/refresh": { body: B<typeof zTrackerRefresh>; res: { ok: true } };
  "GET /api/trackers/choices/:kind/:host": { body: void; res: { id: string; name: string }[] }; // boards / sheets to pick from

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
  | { type: "repo.updated"; status: RepoStatus }
  | { type: "accounts.updated"; accounts: ForgeAccount[] }
  | { type: "trackers.updated"; accounts: TrackerAccount[]; tasks: Task[] }
  | { type: "app.updated"; app: InternalApp }
  | { type: "app.suggested"; convId: Id; reason: string }
  // ci-*: `link` is an in-app hash to open (a PR view, the Repos page)
  | { type: "notify"; kind: "needs-you" | "done" | "ci-failed" | "ci-passed"; convId: Id | null; title: string; body: string; link?: string }
  | { type: "state.changed"; convId: Id; from: SessionState; to: SessionState };
