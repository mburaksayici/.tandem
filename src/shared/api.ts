// HTTP API + WebSocket event contract. Server validates bodies with these zod schemas.
// Every request carries `Authorization: Bearer <token>` (WS / iframes: `?token=`).
import { z } from "zod";
import type {
  AgentSession, CodeRef, Conversation, Feature, Folder, ForgeAccount, ForgeKind, Task, TrackerAccount, HistoryHit, PullDetail, RepoRef, RepoStatus, Id, InternalApp, MarketplaceInfo, Message,
  ModelProvider, Ms, Panel, PermissionRequest, PluginInfo, SessionState, TimelineEntry, TurnDiff,
} from "./types";
import { AGENT_KINDS } from "./types";

// ---- request body schemas ----
/** An absolute path on any OS: `/x` (macOS, Linux), `C:\x` or `C:/x`, `\\server\share`. Shared with the UI, so no node:path. */
const zAbsPath = z.string().regex(/^(\/|[A-Za-z]:[\\/]|\\\\)/, "must be an absolute path");
export const zCreatePanel = z.object({ name: z.string().min(1).max(80) });
export const zUpdatePanel = z.object({ name: z.string().min(1).max(80).optional(), order: z.number().int().optional() });
export const zAddFolders = z.object({ paths: z.array(zAbsPath).min(1) });
export const zAgentKind = z.enum(AGENT_KINDS);
export const zPermissionMode = z.enum(["default", "plan", "acceptEdits", "auto", "bypassPermissions"]);
export const zEffort = z.enum(["low", "medium", "high", "xhigh", "max"]);
// images go to the agent as base64; tandem keeps none, it reads them back from the agent's transcript
export const zImage = z.object({ mediaType: z.enum(["image/png", "image/jpeg", "image/gif", "image/webp"]), data: z.string().min(1).max(7_000_000) }); // ~5 MB, the API's per-image cap
export const zCreateConversation = z.object({
  panelId: z.string(),
  agent: zAgentKind.optional(), // default claude
  model: z.string().min(1).nullable().optional(),
  permissionMode: zPermissionMode.optional(), // default: acceptEdits
  effort: zEffort.nullable().optional(),
  thinking: z.boolean().optional(),
  folderIds: z.array(z.string()).min(1), // first = primary cwd
  prompt: z.string(),
  images: z.array(zImage).max(8).optional(),
  x: z.number(),
  y: z.number(),
}).refine((b) => b.prompt.trim() || b.images?.length, "Type a message or attach an image.");
export const zUpdateConversation = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  model: z.string().min(1).nullable().optional(), // applies from the next turn
  permissionMode: zPermissionMode.optional(), // applies at once to a live session
  effort: zEffort.nullable().optional(), // applies from the next turn
  thinking: z.boolean().optional(), // applies from the next turn
  remote: z.boolean().optional(), // Remote Control; applies at once (starts the session if none is live)
  folderIds: z.array(z.string()).min(1).optional(), // first = primary cwd; applies from the next session
  x: z.number().optional(),
  y: z.number().optional(),
  featureId: z.string().nullable().optional(), // null = out of its feature
});
export const zImportSessions = z.object({ sessions: z.array(z.object({ agent: zAgentKind, id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) })).min(1).max(200) }); // their folders must already be on the panel; the id reaches file names
const zUrl = z.string().url().startsWith("http");
export const zSaveProvider = z.object({
  id: z.string().optional(), // absent = new
  name: z.string().trim().min(1).max(80),
  presetId: z.string().nullable(),
  endpoints: z.object({ anthropic: zUrl.optional(), openai: zUrl.optional(), gemini: zUrl.optional() }).refine((e) => Object.values(e).some(Boolean), "Give at least one base URL."),
  model: z.string().trim().min(1).max(200).nullable(),
  apiKey: z.string().trim().min(1).max(500).optional(), // absent on edit = keep the saved one
});
export const zBindProvider = z.object({ agent: zAgentKind, providerId: z.string().nullable() }); // null = the agent's own sign-in
export const zCreateFeature = z.object({ panelId: z.string(), name: z.string().trim().min(1).max(80) });
export const zSuggestGroups = z.object({ agent: zAgentKind, count: z.number().int().min(1).max(12).default(5), keep: z.array(z.string()).default([]) }); // the agent whose quota the one call spends; `count` new groups; `keep`: ids of groups that stay, every other conversation is sorted again
export const zHelper = z.object({ agent: zAgentKind }); // the agent tandem runs its own jobs on (titles, groups, work log, apps)
/** A proposed grouping. `featureId` set = attach to that existing group; absent = create a group called `name`. */
export interface GroupProposal { featureId?: string; name: string; convIds: string[] }
/** An agent on this computer, for the first-run guide. `install` and `login` are the Terminal commands that fix what is missing. */
export interface AgentSetup { agent: z.infer<typeof zAgentKind>; installed: boolean; signedIn: boolean | null; install: string; login: string } // signedIn null: unknown until it runs (it asks over ACP); login "" = no separate command
export const zFork = z.object({ prompt: z.string().min(1).optional(), turn: z.number().int().min(1).optional() }); // branch after `turn` (default: the latest) into a new conversation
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
export const zOpenPath = z.object({ convId: z.string(), path: z.string().min(1).max(4096), // a path from a chat: absolute, ~/, file:// or relative to the conversation's folders
  action: z.enum(["open", "reveal", "resolve"]).optional() }); // open (default): a folder in the file manager; reveal: select it there; resolve: just say where it is
export const zRunCommand = z.object({ convId: z.string(), command: z.string().min(1).max(20_000), language: z.string().max(20).optional() }); // a code block's command, run in the OS terminal
export const zSaveFile = z.object({ convId: z.string(), path: z.string().min(1).max(512).regex(/\.md$/i, "only Markdown files can be saved"), text: z.string().max(1_000_000) });
export const zOpenFile = zOpenPath.extend({ line: z.number().int().positive().optional() });
export const zCodeSelection = z.object({ panelId: z.string(), path: z.string(), start: z.number().int(), end: z.number().int(), text: z.string(), add: z.boolean().optional() });
export const zInstallPlugin = z.object({ name: z.string().regex(/^\w[\w.-]*@\w[\w.-]*$/) });
export const zAppManifest = z.object({
  name: z.string().min(1).max(80),
  cwd: zAbsPath,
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
export const zNewTask = zTrackerRef.extend({
  title: z.string().trim().min(1).max(500),
  notes: z.string().trim().max(20_000).optional(),
  destination: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), // an id or key from `destinations`; it reaches a URL
});
export const zTrackerRefresh = zTrackerRef.partial();
export const zMergePull = z.object({ method: z.enum(["squash", "merge", "rebase"]) });
export const zPullComment = z.object({ body: z.string().trim().min(1).max(65_000) });
export const zThreadReply = z.object({ threadId: z.string().min(1).max(200), body: z.string().trim().min(1).max(65_000) });
export const zThreadResolve = z.object({ threadId: z.string().min(1).max(200) });
export const zPushReply = z.object({ folderId: z.string(), threadIds: z.array(z.string().min(1).max(200)).max(100), resolve: z.boolean() });

type B<S extends z.ZodTypeAny> = z.infer<S>;

/** Route table: "METHOD /path" -> { body, res }. `:param` segments are path params. */
export interface Api {
  // health / boot
  "GET /api/health": { body: void; res: { ok: true; version: string } };

  // panels + folders
  "GET /api/panels": { body: void; res: Panel[] };
  "POST /api/panels": { body: B<typeof zCreatePanel>; res: Panel };
  "PATCH /api/panels/:id": { body: B<typeof zUpdatePanel>; res: Panel };
  "DELETE /api/panels/:id": { body: void; res: { ok: true } };  // soft delete
  /** Soft-deleted panels, newest first: History lists them to restore. */
  "GET /api/panels/removed": { body: void; res: Panel[] };
  "POST /api/panels/:id/restore": { body: void; res: Panel };
  "GET /api/panels/:id/folders": { body: void; res: Folder[] };
  "POST /api/panels/:id/folders": { body: B<typeof zAddFolders>; res: Folder[] };
  "DELETE /api/folders/:id": { body: void; res: { ok: true } };
  /** Git repos one level inside the panel's plain folders, not connected yet: the Repos page offers them. */
  "GET /api/panels/:id/nested-repos": { body: void; res: { path: string; name: string; remote: RepoRef }[] };

  // conversations
  "GET /api/panels/:id/conversations": { body: void; res: Conversation[] }; // open ones
  "POST /api/conversations": { body: B<typeof zCreateConversation>; res: Conversation };
  "GET /api/conversations/:id": { body: void; res: Conversation }; // open or closed
  "PATCH /api/conversations/:id": { body: B<typeof zUpdateConversation>; res: Conversation };
  "GET /api/conversations/:id/messages": { body: void; res: Message[] };
  "POST /api/conversations/:id/messages": { body: B<typeof zSendMessage>; res: { ok: true } };
  "GET /api/images/:name": { body: void; res: Blob }; // an image from a tool result, by the file name in Message.raw
  "GET /api/conversations/:id/images/:uuid/:n": { body: void; res: Blob }; // the n-th image of a user message, from the agent's transcript
  "POST /api/conversations/:id/fork": { body: B<typeof zFork>; res: Conversation };
  "GET /api/conversations/:id/commands": { body: void; res: { name: string; description: string }[] }; // slash commands and skills the agent offers
  "GET /api/conversations/:id/files": { body: void; res: string[] }; // ?q= filters; @-mention picker
  "GET /api/folders/:id/branch": { body: void; res: { branch: string | null } };
  "POST /api/conversations/:id/interrupt": { body: void; res: { ok: true } };
  "GET /api/conversations/:id/permissions": { body: void; res: PermissionRequest[] }; // pending
  "POST /api/permissions/:id": { body: B<typeof zAnswerPermission>; res: { ok: true } };
  "POST /api/conversations/:id/close": { body: void; res: Conversation };
  "DELETE /api/conversations/:id": { body: void; res: { ok: true } }; // for good: messages, diffs and search entries too
  "POST /api/conversations/:id/reopen": { body: void; res: Conversation }; // bring back

  "GET /api/agents/setup": { body: void; res: AgentSetup[] }; // which agents are installed and signed in
  "GET /api/helper": { body: void; res: { agent: z.infer<typeof zAgentKind> } };
  "POST /api/helper": { body: B<typeof zHelper>; res: { agent: z.infer<typeof zAgentKind> } };
  "GET /api/sessions": { body: void; res: AgentSession[] }; // every agent's, newest first; only those whose folder still exists
  "POST /api/panels/:id/import": { body: B<typeof zImportSessions>; res: Conversation[] };

  // model providers: where each agent sends its model calls
  "GET /api/providers": { body: void; res: ModelProvider[] };
  "POST /api/providers": { body: B<typeof zSaveProvider>; res: ModelProvider };
  "DELETE /api/providers/:id": { body: void; res: { ok: true } };
  "POST /api/providers/bind": { body: B<typeof zBindProvider>; res: ModelProvider[] };

  // features: lassoed groups of conversations (only those with an open member are listed)
  "GET /api/panels/:id/features": { body: void; res: Feature[] };
  "POST /api/features": { body: B<typeof zCreateFeature>; res: Feature };
  "POST /api/panels/:id/features/suggest": { body: B<typeof zSuggestGroups>; res: GroupProposal[] };

  // diffs
  "GET /api/conversations/:id/diffs": { body: void; res: TurnDiff[] };
  "GET /api/conversations/:id/changes/:scope": { body: void; res: TurnDiff }; // scope: "head" | "main"; always live, never a turn
  "GET /api/conversations/:id/diffs/:turn/file": { body: void; res: { before: string; after: string } }; // query: folderId, path
  "GET /api/conversations/:id/diffs/:turn/raw": { body: void; res: Blob }; // query: folderId, path, side=before|after; images, video and audio only
  "POST /api/vscode/open-diff": { body: B<typeof zOpenDiff>; res: { ok: true } };
  "POST /api/code/selection": { body: B<typeof zCodeSelection>; res: { ok: true } }; // Diff mode's editor, like a VS Code window's bridge
  "GET /api/panels/:id/vscode": { body: void; res: { url: string } }; // starts openvscode-server lazily
  "POST /api/vscode/open-file": { body: B<typeof zOpenFile>; res: { ok: true } }; // in the conversation's panel window
  "POST /api/files/open": { body: B<typeof zOpenPath>; res: { path: string; kind: "file" | "folder"; rel: string | null } }; // rel: from the conversation folder that holds it
  "POST /api/terminal/run": { body: B<typeof zRunCommand>; res: { ok: true } }; // opens the system terminal in the conversation's primary folder
  "POST /api/files/save": { body: B<typeof zSaveFile>; res: { path: string } }; // a new Markdown file in the conversation's primary folder; never overwrites
  "GET /api/files/raw": { body: void; res: Blob }; // query: convId, path; images, video and audio only

  // history + timeline
  "POST /api/history/search": { body: B<typeof zHistoryQuery>; res: HistoryHit[] };
  "GET /api/panels/:id/timeline": { body: void; res: TimelineEntry[] };
  "POST /api/conversations/:id/timeline": { body: void; res: TimelineEntry }; // "log this"

  // code hosts: one status per folder with a known remote; a PR is addressed by its folder
  "GET /api/repos": { body: void; res: RepoStatus[] };
  "GET /api/repos/:folderId/pulls/:number": { body: void; res: PullDetail & { forge: ForgeKind; host: string; convId: Id | null } };
  "POST /api/repos/:folderId/pulls/:number/reply": { body: B<typeof zThreadReply>; res: { ok: true } };
  "POST /api/repos/:folderId/pulls/:number/resolve": { body: B<typeof zThreadResolve>; res: { ok: true } };
  /** A folder checked out on the PR's branch: one that already is, or a new git worktree added to the same panel. */
  "POST /api/repos/:folderId/pulls/:number/workspace": { body: void; res: { folder: Folder; created: boolean } };
  /** Push the workspace's branch to the PR, then reply "Fixed in <sha>" on each thread (and resolve it). */
  "POST /api/repos/:folderId/pulls/:number/push-reply": { body: B<typeof zPushReply>; res: { sha: string; replied: number; errors: string[] } };
  "GET /api/repos/:folderId/checks/:checkId/log": { body: void; res: { log: string } }; // the end of a check's log
  "POST /api/repos/:folderId/pulls/:number/merge": { body: B<typeof zMergePull>; res: { ok: true } };
  "POST /api/repos/:folderId/pulls/:number/comments": { body: B<typeof zPullComment>; res: { ok: true } };
  "GET /api/forges/accounts": { body: void; res: ForgeAccount[] };
  "POST /api/forges/accounts": { body: B<typeof zSaveAccount>; res: ForgeAccount }; // checks the credential with the forge first
  "DELETE /api/forges/accounts": { body: B<typeof zRemoveAccount>; res: { ok: true } };

  // task trackers (Jira, Monday, Trello, Smartsheet, Asana, ClickUp, Redmine): "assigned to me"; the only write is creating a task
  "GET /api/trackers/accounts": { body: void; res: TrackerAccount[] };
  "POST /api/trackers/accounts": { body: B<typeof zSaveTracker>; res: TrackerAccount }; // checks the credential with the tracker first
  "DELETE /api/trackers/accounts": { body: B<typeof zTrackerRef>; res: { ok: true } };
  "POST /api/trackers/scope": { body: B<typeof zTrackerScope>; res: TrackerAccount };
  "GET /api/trackers/tasks": { body: void; res: Task[] };
  "GET /api/trackers/destinations/:kind/:host": { body: void; res: { id: string; name: string }[] }; // projects / lists / boards a new task can go to
  "POST /api/trackers/tasks": { body: B<typeof zNewTask>; res: { url: string } }; // the one write: creates a task assigned to the user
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
  // `repo` (owner/name) and `at` come with code-host notifications, which the bell's Git tab groups by repo
  | { type: "notify"; kind: "needs-you" | "done" | "ci-failed" | "ci-passed" | "comment"; convId: Id | null; panelId?: Id; title: string; body: string; link?: string; repo?: string; at?: Ms }
  | { type: "state.changed"; convId: Id; from: SessionState; to: SessionState }
  // VS Code: lines just selected (a paste of exactly that text becomes a pill), or sent to the chat with Cmd+L
  | { type: "code.copied" | "code.added"; panelId: Id; ref: CodeRef }
  | { type: "code.back"; panelId: Id }; // Esc in a VS Code window: back to the chat a path was clicked in
