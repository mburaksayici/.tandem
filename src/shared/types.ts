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
  githubRepo: string | null; // "owner/name" if the origin remote is GitHub
}

/** Lifecycle of the agent inside a conversation. Drives beeps and card glow. */
export type SessionState = "idle" | "running" | "needs-you" | "done" | "error";

export interface Conversation {
  id: Id;
  panelId: Id;
  agent: "claude";
  agentSessionId: string | null; // Claude Agent SDK session id, used for resume
  title: string;
  summary: string;
  state: SessionState;
  status: "open" | "closed"; // closed = off the canvas, in history
  folderIds: Id[]; // connected folders; first is the primary (cwd)
  x: number; // canvas position
  y: number;
  isApp: boolean; // flagged as an internal app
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
  raw: unknown; // original SDK message JSON for rich rendering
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

/** What one agent turn changed across all connected folders (from shadow-git snapshots). */
export interface TurnDiff {
  convId: Id;
  turn: number;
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
  screenshotPath: string | null; // absolute path under ~/.aide/apps
  running: boolean;
  createdAt: Ms;
}

// ---- GitHub ----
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
  url: string;
  createdAt: Ms;
}

export interface PullRequest {
  number: number;
  title: string;
  author: string;
  url: string;
  branch: string;
  draft: boolean;
  reviewDecision: "approved" | "changes_requested" | "review_required" | null;
  checks: CheckRun[];
  comments: ReviewComment[];
  updatedAt: Ms;
}

export interface Deployment {
  id: number;
  environment: string;
  state: "success" | "failure" | "error" | "in_progress" | "queued" | "pending" | "inactive";
  ref: string;
  url: string | null;
  createdAt: Ms;
}

export interface GitHubRepoStatus {
  folderId: Id;
  repo: string; // owner/name
  pulls: PullRequest[];
  failingRunsOnDefault: CheckRun[];
  deployments: Deployment[];
  fetchedAt: Ms;
  error: string | null; // e.g. "no token", "rate limited"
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
