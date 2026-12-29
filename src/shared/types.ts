// Shared domain contracts between the Bun server and the React UI.
// Change on purpose only, and say so in your report.

export type Id = string; // crypto.randomUUID()
export type Ms = number; // epoch milliseconds

/** A panel is a project: a named group of folders and the conversations that use them. */
export interface Panel {
  id: Id;
  name: string;
  order: number;
  createdAt: Ms;
}

/** A folder connected to a panel. Git or not. */
export interface Folder {
  id: Id;
  panelId: Id;
  path: string; // absolute
  name: string; // basename, editable
  isGit: boolean;
  remote: RepoRef | null; // the origin remote, if it is on a code host tandem knows
}

// ---- Code hosts (forges): GitHub, GitLab, Bitbucket, Azure DevOps, Gitea/Forgejo, AWS CodeCommit ----
export type ForgeKind = "github" | "gitlab" | "bitbucket" | "azure" | "gitea" | "aws";

/** Where a repo lives. `repo` per forge: "owner/name" (github, gitea, bitbucket), "group/sub/name" (gitlab),
 *  "org/project/name" (azure), "name" (aws). `host`: "github.com", "gitlab.example.com", ...; for aws the region. */
export interface RepoRef {
  forge: ForgeKind;
  host: string;
  repo: string;
}

/** A forge sign-in as Settings shows it. The secret never leaves the server. */
export interface ForgeAccount {
  forge: ForgeKind;
  host: string;
  connected: boolean;
  login: string | null; // who the credential belongs to, when the forge says
  source: "saved" | "env" | "cli" | null; // where the credential came from; null = none
  username: string | null; // bitbucket: Atlassian email; aws: access key id (not secret)
  error: string | null; // last check failed: "token rejected", ...
}

export type TrackerKind = "jira" | "monday" | "trello" | "smartsheet" | "asana" | "clickup" | "redmine";
export type TaskCategory = "todo" | "doing" | "done";

/** One task assigned to the user, in any tracker, in one shape. */
export interface Task {
  id: string; // `${kind}:${host}:${native id}`, unique across accounts
  kind: TrackerKind;
  host: string;
  key: string; // what a person says: "PROJ-123", "#4521", "Sheet #7"
  title: string;
  description: string | null; // the task's body as plain text, clipped; null when the tracker gives none
  status: string; // the tracker's own label, shown as is
  category: TaskCategory; // normalized for grouping
  project: string | null; // board / project / list / sheet
  assignee: string | null;
  priority: string | null;
  due: number | null; // ms epoch (UTC midnight)
  updatedAt: number;
  url: string; // opens the tracker's own UI
}

/** A task tracker sign-in as the Tasks page shows it. The secret never leaves the server. */
export interface TrackerAccount {
  kind: TrackerKind;
  host: string;
  login: string | null;
  username: string | null; // jira: email; trello: API key (not secret)
  scope: string[] | null; // monday boards / smartsheet sheets+reports the user chose; null = everything the tracker can answer
  error: string | null;
  fetchedAt: number; // 0 = not fetched yet
  taskCount: number;
}

/** Which coding agent runs a conversation. Only "claude" uses the Claude Agent SDK; the rest speak ACP (see server/agent/acp.ts). */
/** Every agent tandem runs: Claude Code through the Agent SDK, the rest over ACP. Order = the order pickers list them. */
export const AGENT_KINDS = ["claude", "codex", "gemini", "opencode", "openclaw", "cline", "hermes", "codebuddy", "kimi", "minimax", "pi", "grok", "cursor", "deepseek", "qoder", "antigravity", "kiro", "zcode", "trae", "commandcode"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

/** A wire format a model endpoint speaks. Claude Code needs "anthropic", Codex and OpenCode "openai", Gemini CLI "gemini". */
export type ProviderProtocol = "anthropic" | "openai" | "gemini";

/** A model vendor or gateway the agents can be pointed at. The API key stays in the keychain; only its tail is shown. */
export interface ModelProvider {
  id: Id;
  name: string;
  presetId: string | null; // null = custom
  endpoints: Partial<Record<ProviderProtocol, string>>; // base URL per wire format
  model: string | null; // null = the agent's own default
  keyHint: string; // "…abcd"
  agents: AgentKind[]; // agents bound to it
}

/** A session an agent keeps on disk (Claude Code, Codex, Gemini CLI, OpenCode), offered for import. */
export interface AgentSession {
  agent: AgentKind;
  id: string; // the agent's own session id: the conversation resumes it
  cwd: string;
  title: string;
  updatedAt: Ms;
  imported: boolean; // already a tandem conversation
}

/** Lifecycle of the agent inside a conversation. Drives beeps and card glow. */
export type SessionState = "idle" | "running" | "needs-you" | "done" | "error";

/** How much the agent may do without asking. default = ask for every action; bypassPermissions = never ask. */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type PermissionMode = "default" | "plan" | "acceptEdits" | "auto" | "bypassPermissions";

/** Conversations lassoed together on the canvas; drawn as one rectangle around its members. */
export interface Feature {
  id: Id;
  panelId: Id;
  name: string;
  createdAt: Ms;
}

/** One short line of the Summary tab: what a turn brought. */
export interface ConvStep { turn: number; text: string }

export interface Conversation {
  id: Id;
  panelId: Id;
  featureId: Id | null;
  agent: AgentKind;
  model: string | null; // null = the agent's own default
  permissionMode: PermissionMode;
  effort: Effort | null; // null = the agent's own default
  thinking: boolean; // false = extended thinking off
  remote: boolean; // Remote Control on: the live session is reachable from claude.ai/code and the Claude app (Claude only)
  remoteUrl: string | null; // that session's link while it is connected, else null
  forkedFrom: Id | null; // the conversation this one was forked from
  agentSessionId: string | null; // Claude Agent SDK session id, used for resume
  title: string;
  summary: string;
  steps: ConvStep[]; // what happened so far, oldest first; at most 7, an 8th drops the oldest
  turns: number; // user turns so far; 0 before the first message is stored
  prompt: string; // the user's first message, up to 2000 characters; "" before it is stored or when it was only images
  state: SessionState;
  status: "open" | "closed"; // closed = off the canvas, in history
  folderIds: Id[]; // connected folders; first is the primary (cwd)
  x: number; // canvas position
  y: number;
  isApp: boolean; // flagged as an internal app
  costUsd: number; // spent so far, summed over turns
  tokens: number; // input + output tokens so far, summed over turns
  createdAt: Ms;
  updatedAt: Ms;
  closedAt: Ms | null;
}

export type MessageRole = "user" | "assistant" | "tool" | "system";

export interface Message {
  id: Id;
  convId: Id;
  turn: number; // 1-based user turn this message belongs to
  role: MessageRole;
  text: string; // plain text used for display fallback and full-text search
  raw: unknown; // the SDK message for rich rendering, without tool_use_result; images in tool results are { type: "file", name }
  ts: Ms;
}

/** The agent asks to use a tool; the user must allow or deny. */
export interface PermissionRequest {
  id: Id;
  convId: Id;
  toolName: string;
  input: unknown;
  ts: Ms;
}

export interface ChangedFile {
  folderId: Id;
  path: string; // relative to the folder
  oldPath?: string; // set for renames ("R"): the path before the turn
  status: "A" | "M" | "D" | "R";
  added: number;
  removed: number;
  binary: boolean;
}

/** Lines of a file selected in VS Code, shown in the chat as a `models.py:71-78` pill. Lines are 1-based, inclusive. */
export interface CodeRef {
  path: string; // relative to its folder
  absPath: string;
  start: number;
  end: number;
  text: string;
  where: string | null; // "worktree <name>" inside a linked git worktree, else "branch <name>"; null outside git
}

/** What one agent turn changed across all connected folders (from shadow-git snapshots). */
export interface TurnDiff {
  convId: Id;
  turn: number; // 0 = working tree vs the last commit, -1 = vs main/master (see `label`)
  label?: string; // set for those two: "last commit" or the base branch name
  files: ChangedFile[];
  before: Record<Id, string>; // folderId -> snapshot commit sha before the turn
  after: Record<Id, string>; // folderId -> snapshot commit sha after the turn
}

export interface TimelineCommit {
  folderId: Id;
  sha: string;
  subject: string;
  ts: Ms;
}

/** One unit of work on a panel's git-graph-style timeline. */
export interface TimelineEntry {
  id: Id;
  panelId: Id;
  convId: Id | null;
  ts: Ms;
  title: string;
  paragraph: string;
  folderIds: Id[]; // lanes this entry touches
  commits: TimelineCommit[];
}

export interface HistoryHit {
  conversation: Conversation;
  panelName: string;
  snippet: string; // matched text with <mark> around hits
}

/** An internal tool app discovered from a conversation. */
export interface InternalApp {
  id: Id;
  panelId: Id;
  convId: Id | null;
  name: string;
  cwd: string; // absolute
  run: string; // command line to start it
  url: string | null;
  port: number | null;
  screenshotPath: string | null; // absolute path under ~/.tandem/apps
  running: boolean;
  createdAt: Ms;
}

// ---- Code host status: pull/merge requests, CI checks, deployments (every forge maps to these) ----
export type CheckConclusion = "success" | "failure" | "cancelled" | "skipped" | "neutral" | "timed_out" | "action_required" | null;

export interface CheckRun {
  id: number;
  name: string;
  status: "queued" | "in_progress" | "completed";
  conclusion: CheckConclusion;
  url: string;
  headSha: string;
}

export interface ReviewComment {
  id: number;
  author: string;
  isBot: boolean;
  body: string; // markdown
  path: string | null; // file, for inline comments
  line: number | null; // line in `path`, when the host says
  url: string;
  createdAt: Ms;
}

/** A conversation on a PR: an inline review thread, or a top-level comment on its own (not resolvable). */
export interface ReviewThread {
  id: string; // the host's id for reply/resolve; opaque to the UI
  path: string | null;
  line: number | null;
  resolved: boolean;
  resolvable: boolean; // false for top-level comments and hosts without a resolve API
  comments: ReviewComment[]; // oldest first
}

export interface PullRequest {
  number: number;
  title: string;
  author: string;
  url: string;
  branch: string;
  headSha: string; // "" when the host doesn't say
  draft: boolean;
  reviewDecision: "approved" | "changes_requested" | "review_required" | null;
  checks: CheckRun[];
  comments: ReviewComment[]; // newest first; their ids tell the poller what's new
  unresolvedThreads: number; // open review threads (0 where the host can't resolve)
  updatedAt: Ms;
  convId?: Id | null; // set by tandem: the conversation that pushed this branch
}

/** One pull request in full, for the PR view (Summary / Timeline / Code). Fetched on demand, not polled. */
export interface PullDetail {
  repo: string; // see RepoRef
  number: number;
  title: string;
  url: string;
  author: string;
  state: "open" | "closed" | "merged" | "draft";
  body: string; // markdown
  base: string;
  head: string;
  headSha: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  mergeable: "mergeable" | "conflicting" | "unknown";
  reviewDecision: PullRequest["reviewDecision"];
  reviewers: string[]; // requested + already reviewed
  labels: string[];
  checks: CheckRun[];
  threads: ReviewThread[]; // latest activity first
  timeline: { kind: "commit" | "comment" | "review" | "event"; text: string; author: string; url: string | null; at: Ms }[]; // oldest first
  files: { path: string; status: string; additions: number; deletions: number; patch: string | null }[]; // patch null for binary or huge files
  updatedAt: Ms;
}

export interface Deployment {
  id: number;
  environment: string;
  state: "success" | "failure" | "error" | "in_progress" | "queued" | "pending" | "inactive";
  ref: string; // what was deployed as the host names it: branch, tag or commit
  sha: string; // full commit, "" when the host doesn't say
  branch: string | null; // null when a tag or a bare commit was deployed
  message: string | null; // commit subject
  author: string | null;
  url: string | null;
  createdAt: Ms;
  // set by tandem from local git and its own records, never by a forge
  behind?: number | null; // commits on the default branch not in this deploy
  pull?: number | null; // the PR/MR that shipped it, from the commit message
  convId?: Id | null; // the conversation that made the commit
}

export interface RepoStatus {
  folderId: Id;
  forge: ForgeKind;
  host: string;
  repo: string; // see RepoRef
  pulls: PullRequest[];
  failingRunsOnDefault: CheckRun[];
  deployments: Deployment[];
  fetchedAt: Ms;
  error: string | null; // e.g. "no token", "token rejected", "rate limited"
}

// ---- Plugins / skills of the agent ----
export interface PluginInfo {
  id: string; // e.g. "ponytail@ponytail" or "skill:lean-code"
  kind: "plugin" | "skill" | "mcp";
  name: string;
  marketplace: string | null;
  version: string | null;
  scope: "user" | "project";
  enabled: boolean;
  description: string;
  path: string | null;
}

export interface MarketplaceInfo {
  name: string;
  source: string;
}
