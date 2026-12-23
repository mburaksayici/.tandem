// Conversations other agents already have on disk, read the way each CLI writes them, for import (Claude Code's and CodeBuddy's are in import.ts).
//   Codex:    $CODEX_HOME/sessions/YYYY/MM/DD/rollout-<ts>-<id>.jsonl, titles in $CODEX_HOME/session_index.jsonl
//   Gemini:   ~/.gemini/tmp/<project>/chats/session-*.json[l], the project's folder in <project>/.project_root or ~/.gemini/projects.json
//   OpenCode: $XDG_DATA_HOME/opencode/opencode.db (SQLite: 1.x session/message/part, 2.x session_v2/session_message/session_part), opened read-only
//   Kiro:     $KIRO_HOME/sessions/cli/<id>.jsonl (events) + <id>.json (cwd, title)
//   Hermes:   $HERMES_HOME/state.db (SQLite: sessions, messages), opened read-only
//   OpenClaw: ~/.openclaw/agents/<agent>/sessions/<id>.jsonl
//   Cline:    ~/.cline/data/state/taskHistory.json + tasks/<id>/api_conversation_history.json
// Read-only: these files belong to the CLIs. Messages come out in the Claude SDK shapes map.ts renders; the agent resumes by id over ACP.
import { Database } from "bun:sqlite";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { AgentKind } from "@shared/types";
import type { Transcript } from "./import";
import { toTandemMessages } from "./map";
import { clip } from "./title";

type Json = any; // the CLIs' own files, checked by use below

/** A session of another agent, ready to import: `id` is the agent's own session id, the one ACP `session/load` takes. */
export interface Found extends Transcript { agent: AgentKind; id: string; updatedAt: number }
/** `known`: folders seen elsewhere (tandem's panels, other agents), for stores that name a project only by a hash of its path. */
export interface Source { list(known?: string[]): Promise<Omit<Found, "messages">[]>; read(id: string): Promise<Found | null> }

const parseJson = (s: string): Json => { try { return JSON.parse(s); } catch { return undefined; } };
const textOf = (c: Json): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b: Json) => (typeof b === "string" ? b : b?.text ?? "")).join("") : "";

/** Collects one conversation as tandem messages: prompts open turns; replies and tool calls belong to the current one. */
export function collector() {
  let turn = 0, first = "";
  const messages: Transcript["messages"] = [];
  const add = (raw: object) => { for (const t of toTandemMessages(raw as SDKMessage)) messages.push({ turn: Math.max(turn, 1), role: t.role, text: t.text, raw }); };
  return {
    messages, first: () => first,
    prompt(text: string) { if (!text.trim()) return; turn++; first ||= text; add({ type: "user", message: { role: "user", content: text } }); },
    say(text: string) { if (text.trim()) add({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } }); },
    tool(id: string, name: string, input: unknown) {
      add({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name, input: input && typeof input === "object" ? input : { input } }] } });
    },
    result(id: string, output: string, isError = false) {
      add({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: output, is_error: isError }] } });
    },
  };
}

// ---- Codex ----

/** Pure: one rollout file -> the session. Uses the clean event_msg prompts and replies (response_item messages repeat them with injected context) and response_item tool calls. */
export function parseCodex(jsonl: string, names: Map<string, string> = new Map()) {
  let id = "", cwd = "", sub = false, named = "";
  const c = collector();
  for (const line of jsonl.split("\n")) {
    const m = parseJson(line);
    const p = m?.payload;
    if (!p) continue;
    if (m.type === "session_meta") {
      if (id) continue; // a fork repeats its parent's header: the first one is this session
      id = String(p.id ?? ""); cwd = String(p.cwd ?? "");
      sub = !!p.source && typeof p.source === "object"; // { subagent: ... }: a child of another session
    } else if (m.type === "event_msg") {
      if (p.type === "user_message") c.prompt(String(p.message ?? ""));
      else if (p.type === "agent_message") c.say(String(p.message ?? ""));
      else if (p.type === "thread_name_updated" && p.thread_name) named = String(p.thread_name);
    } else if (m.type === "response_item") {
      if (p.type === "function_call") c.tool(p.call_id, p.name, parseJson(p.arguments ?? "") ?? { arguments: p.arguments });
      else if (p.type === "custom_tool_call") c.tool(p.call_id, p.name, { input: p.input });
      else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") {
        const out = typeof p.output === "string" ? parseJson(p.output)?.output ?? p.output : JSON.stringify(p.output);
        c.result(p.call_id, String(out));
      }
    }
  }
  return { id, cwd, sub, title: clip(names.get(id) || named || c.first() || "Codex session", 60), messages: c.messages };
}

const codexHome = () => process.env.CODEX_HOME || join(homedir(), ".codex");
const codexNames = () => {
  const names = new Map<string, string>();
  try {
    for (const line of readFileSync(join(codexHome(), "session_index.jsonl"), "utf8").split("\n")) {
      const v = parseJson(line);
      if (v?.id && v.thread_name) names.set(String(v.id), String(v.thread_name)); // append-only: the last name wins
    }
  } catch { /* no index yet */ }
  return names;
};
const codexFiles = () => { try { return [...new Bun.Glob("**/rollout-*.jsonl").scanSync({ cwd: join(codexHome(), "sessions"), absolute: true })]; } catch { return []; } };

const codex: Source = {
  async list() {
    const names = codexNames();
    const out: Omit<Found, "messages">[] = [];
    // shortcut: parses every rollout in full, like Claude's listing; cache by mtime if it gets slow
    for (const file of codexFiles()) {
      const s = parseCodex(await Bun.file(file).text(), names);
      if (s.id && !s.sub && s.messages.length) out.push({ agent: "codex", id: s.id, cwd: s.cwd, title: s.title, updatedAt: Math.round(statSync(file).mtimeMs) });
    }
    return out;
  },
  async read(id) {
    const names = codexNames();
    for (const file of codexFiles().filter((f) => f.endsWith(`${id}.jsonl`))) { // the file name ends in the session id
      const s = parseCodex(await Bun.file(file).text(), names);
      if (s.id === id) return { agent: "codex", ...s, updatedAt: Math.round(statSync(file).mtimeMs) };
    }
    return null;
  },
};

// ---- Gemini ----

/** Pure: a chat file -> its record. Either one JSON document, or JSONL replayed like gemini-cli does: id lines upsert a message, `$set` merges metadata (its `messages` replaces them all), `$rewindTo` cuts the history back. */
export function geminiRecord(raw: string): { meta: Json; messages: Json[] } {
  const whole = parseJson(raw);
  if (whole && !Array.isArray(whole) && typeof whole === "object" && Array.isArray(whole.messages)) return { meta: whole, messages: whole.messages };
  const meta: Json = {};
  let messages: Json[] = [];
  const upsert = (m: Json) => { const i = messages.findIndex((x) => x.id === m.id); if (i >= 0) messages[i] = m; else messages.push(m); };
  for (const line of raw.split("\n")) {
    const o = parseJson(line.trim());
    if (!o || typeof o !== "object") continue;
    if (typeof o.$rewindTo === "string") { const i = messages.findIndex((x) => x.id === o.$rewindTo); messages = i >= 0 ? messages.slice(0, i) : []; }
    else if (typeof o.id === "string") upsert(o);
    else if (o.$set && typeof o.$set === "object") { if (Array.isArray(o.$set.messages)) { messages = []; o.$set.messages.forEach(upsert); } Object.assign(meta, o.$set); }
    else if (typeof o.sessionId === "string") { Object.assign(meta, o); if (Array.isArray(o.messages)) o.messages.forEach(upsert); }
  }
  return { meta, messages };
}

/** Pure: a chat file -> the session. Info, warning and error lines are Gemini's own notes and are dropped. */
export function parseGemini(raw: string) {
  const { meta, messages } = geminiRecord(raw);
  const c = collector();
  for (const m of messages) {
    if (m?.type === "user") c.prompt(textOf(m.content));
    else if (m?.type === "gemini") {
      c.say(textOf(m.content));
      for (const t of Array.isArray(m.toolCalls) ? m.toolCalls : []) {
        const id = String(t.id ?? crypto.randomUUID());
        c.tool(id, String(t.displayName ?? t.name ?? "tool"), t.args ?? {});
        const shown = typeof t.resultDisplay === "string" ? t.resultDisplay : t.resultDisplay?.summary;
        c.result(id, String(shown ?? (t.result === undefined ? "" : JSON.stringify(t.result))), t.status === "error");
      }
    }
  }
  const updatedAt = Date.parse(meta.lastUpdated ?? "");
  return { id: String(meta.sessionId ?? ""), sub: meta.kind === "subagent", title: clip(meta.summary || c.first() || "Gemini session", 60), updatedAt, messages: c.messages };
}

const geminiHome = () => join(process.env.GEMINI_CLI_HOME || homedir(), ".gemini"); // GEMINI_CLI_HOME replaces the home dir, as in gemini-cli
/** Every main chat file with the folder it ran in. Subagent chats sit a folder deeper and are skipped.
 *  The folder: <alias>/.project_root, else ~/.gemini/projects.json, else (old gemini-cli named the dir by sha256 of the path) a `known` folder whose hash matches. */
function geminiChats(known: string[] = []): { file: string; cwd: string }[] {
  const projects = (parseJson(existsSync(join(geminiHome(), "projects.json")) ? readFileSync(join(geminiHome(), "projects.json"), "utf8") : "")?.projects ?? {}) as Record<string, string>;
  const byHash = new Map(known.map((k) => [new Bun.CryptoHasher("sha256").update(k).digest("hex"), k]));
  const out: { file: string; cwd: string }[] = [];
  for (const root of [join(geminiHome(), "tmp"), join(geminiHome(), "history")]) {
    let dirs: string[] = [];
    try { dirs = readdirSync(root); } catch { continue; }
    for (const alias of dirs) {
      const marker = join(root, alias, ".project_root");
      const cwd = existsSync(marker) ? readFileSync(marker, "utf8").trim() : Object.entries(projects).find(([, a]) => a === alias)?.[0] ?? byHash.get(alias);
      const chats = join(root, alias, "chats");
      if (!cwd || !existsSync(chats)) continue;
      for (const f of readdirSync(chats)) if (/\.jsonl?$/.test(f)) out.push({ file: join(chats, f), cwd });
    }
  }
  return out;
}

// the folders the last listing was given, so read() resolves the same hashed project dirs
let geminiKnown: string[] = [];
const gemini: Source = {
  async list(known = []) {
    geminiKnown = known;
    const out: Omit<Found, "messages">[] = [];
    for (const { file, cwd } of geminiChats(known)) {
      const s = parseGemini(await Bun.file(file).text());
      if (s.id && !s.sub && s.messages.length) out.push({ agent: "gemini", id: s.id, cwd, title: s.title, updatedAt: s.updatedAt || Math.round(statSync(file).mtimeMs) });
    }
    return out;
  },
  async read(id) {
    for (const { file, cwd } of geminiChats(geminiKnown)) {
      const s = parseGemini(await Bun.file(file).text());
      if (s.id === id) return { agent: "gemini", ...s, cwd, updatedAt: s.updatedAt || Math.round(statSync(file).mtimeMs) };
    }
    return null;
  },
};

// ---- OpenCode ----

/** OpenCode spells tool arguments in camelCase (filePath, oldString); tandem's tool rows read Claude's snake_case. */
const snakeKeys = (o: Json) => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), v])) : o);

const PLACEHOLDER = /^(New session|Child session) - \d{4}-/; // OpenCode's title until it names the session

/** Which of OpenCode's stores a database has: 1.x `session`/`message`/`part`, 2.x `session_v2`/`session_message` (+ `session_part` from 2.2.5). A 1.x database opened by 2.x keeps both. */
const storesOf = (db: Database) => {
  const t = new Set(db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
  return { v1: t.has("session") && t.has("message") && t.has("part"), v2: t.has("session_v2") && t.has("session_message"), parts2: t.has("session_part") };
};
type OcSession = { agent: "opencode"; id: string; cwd: string; title: string; updatedAt: number; v2: boolean };

/** OpenCode's sessions in an open database: top-level, not archived, with at least one message. A session in both stores counts once: the copy written last (a tie keeps 1.x, which 2.x's migration copied lossily). */
export function openCodeSessions(db: Database): Omit<OcSession, "v2">[] {
  return openCodeCopies(db).map(({ v2: _, ...s }) => s);
}
function openCodeCopies(db: Database): OcSession[] {
  const has = storesOf(db);
  const named = (title: string, opening: () => string) => clip(PLACEHOLDER.test(title) ? opening() || title : title, 60);
  const out = new Map<string, OcSession>();
  const keep = (s: OcSession) => { const o = out.get(s.id); if (!o || s.updatedAt > o.updatedAt || (s.updatedAt === o.updatedAt && !s.v2)) out.set(s.id, s); };
  if (has.v2) {
    const first = db.query<{ data: string }, [string]>("SELECT data FROM session_message WHERE session_id = ? AND type = 'user' ORDER BY seq LIMIT 1");
    for (const s of db.query<{ id: string; directory: string; title: string | null; time_updated: number }, []>(
      "SELECT id, directory, title, time_updated FROM session_v2 s WHERE parent_id IS NULL AND EXISTS (SELECT 1 FROM session_message m WHERE m.session_id = s.id AND m.type IN ('user', 'assistant'))").all())
      keep({ agent: "opencode", id: s.id, cwd: s.directory, title: named(s.title ?? "", () => String(parseJson(first.get(s.id)?.data ?? "")?.text ?? "")), updatedAt: s.time_updated, v2: true });
  }
  if (has.v1) {
    const firstText = db.query<{ data: string }, [string]>(
      "SELECT p.data FROM part p JOIN message m ON m.id = p.message_id WHERE m.session_id = ? AND json_extract(m.data, '$.role') = 'user' ORDER BY m.time_created, p.time_created, p.id LIMIT 10");
    for (const s of db.query<{ id: string; directory: string; title: string; time_updated: number }, []>(
      "SELECT id, directory, title, time_updated FROM session s WHERE parent_id IS NULL AND time_archived IS NULL AND EXISTS (SELECT 1 FROM message m WHERE m.session_id = s.id)").all())
      keep({ agent: "opencode", id: s.id, cwd: s.directory, title: named(s.title, () => firstText.all(s.id).map((r) => parseJson(r.data)).find((p) => p?.type === "text" && !p.synthetic)?.text ?? ""), updatedAt: s.time_updated, v2: false });
  }
  // shortcut: a session 2.x deleted (it deletes from session_v2 only) but 1.x still holds comes back; codeg checks the migration's completion time for that
  return [...out.values()];
}

/** The reply parts of one assistant message, both versions: text, and tool calls with their state. Reasoning and step markers are dropped. */
function openCodeReply(c: ReturnType<typeof collector>, parts: Json[]) {
  for (const p of parts) {
    if (p?.type === "text" && !p.synthetic) c.say(p.text ?? "");
    else if (p?.type === "tool") {
      const id = String(p.callID ?? p.id ?? crypto.randomUUID());
      c.tool(id, String(p.tool ?? p.name ?? "tool"), snakeKeys(p.state?.input ?? {}));
      if (p.state?.status === "completed") c.result(id, String(p.state.output ?? ""));
      else if (p.state?.status === "error") c.result(id, String(p.state.error ?? "failed"), true);
    }
  }
}

/** One session's messages from whichever store holds its newest copy: typed text of user messages; text and tool parts of the replies. */
export function openCodeMessages(db: Database, sessionId: string): Transcript["messages"] {
  const c = collector();
  if (openCodeCopies(db).find((s) => s.id === sessionId)?.v2) {
    const parts = storesOf(db).parts2 ? db.query<{ type: string; data: string }, [string]>("SELECT type, data FROM session_part WHERE message_id = ? ORDER BY ordinal") : null;
    for (const m of db.query<{ id: string; type: string; data: string }, [string]>("SELECT id, type, data FROM session_message WHERE session_id = ? AND type IN ('user', 'assistant') ORDER BY seq").all(sessionId)) {
      const d = parseJson(m.data) ?? {};
      if (m.type === "user") c.prompt(String(d.text ?? ""));
      // from 2.2.5 the parts have a table of their own; any still inline follow them
      else openCodeReply(c, [...(parts?.all(m.id).map((r) => ({ type: r.type, ...parseJson(r.data) })) ?? []), ...(Array.isArray(d.content) ? d.content : [])]);
    }
    return c.messages;
  }
  const parts = db.query<{ data: string }, [string]>("SELECT data FROM part WHERE message_id = ? ORDER BY time_created, id");
  for (const m of db.query<{ id: string; data: string }, [string]>("SELECT id, data FROM message WHERE session_id = ? ORDER BY time_created, id").all(sessionId)) {
    const role = parseJson(m.data)?.role;
    const ps = parts.all(m.id).map((r) => parseJson(r.data)).filter(Boolean);
    if (role === "user") c.prompt(ps.filter((p) => p.type === "text" && !p.synthetic && !p.ignored).map((p) => p.text).join("\n"));
    else if (role === "assistant") openCodeReply(c, ps);
  }
  return c.messages;
}

const openCodeDb = () => join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode", "opencode.db");
// shortcut: OpenCode before its SQLite store (JSON files under storage/) is not read; add a reader if someone still has one
function withOpenCode<T>(use: (db: Database) => T, none: T): T {
  if (!existsSync(openCodeDb())) return none;
  const db = new Database(openCodeDb(), { readonly: true });
  try { return use(db); } finally { db.close(); }
}

const opencode: Source = {
  list: async () => withOpenCode(openCodeSessions, []),
  read: async (id) => withOpenCode((db) => {
    const s = openCodeSessions(db).find((x) => x.id === id);
    return s ? { ...s, messages: openCodeMessages(db, id) } : null;
  }, null),
};

// ---- Kiro CLI ----

/** Pure: a Kiro event log (<id>.jsonl) -> messages. Prompt / AssistantMessage / ToolResults events; compaction and /clear markers are not history. */
export function parseKiro(jsonl: string): Transcript["messages"] {
  const c = collector();
  const texts = (content: Json) => (Array.isArray(content) ? content : []).filter((b: Json) => b?.kind === "text").map((b: Json) => String(b.data ?? "")).join("");
  for (const line of jsonl.split("\n")) {
    const e = parseJson(line);
    if (e?.kind === "Prompt") c.prompt(texts(e.data?.content));
    else if (e?.kind === "AssistantMessage") {
      for (const b of e.data?.content ?? []) {
        if (b?.kind === "text") c.say(String(b.data ?? ""));
        else if (b?.kind === "toolUse") c.tool(String(b.data?.toolUseId), String(b.data?.name ?? "tool"), b.data?.input ?? {});
      }
    } else if (e?.kind === "ToolResults") {
      for (const b of e.data?.content ?? []) {
        if (b?.kind !== "toolResult") continue;
        const out = (b.data?.content ?? []).map((x: Json) => (x?.kind === "text" ? String(x.data ?? "") : JSON.stringify(x?.data))).join("\n");
        c.result(String(b.data?.toolUseId), out, b.data?.status === "error");
      }
    }
  }
  return c.messages;
}

const kiroDir = () => join(process.env.KIRO_HOME || join(homedir(), ".kiro"), "sessions", "cli");
const kiroMeta = (file: string) => parseJson(readFileSync(file, "utf8"));
const kiro: Source = {
  async list() {
    let files: string[] = [];
    try { files = readdirSync(kiroDir()).filter((f) => f.endsWith(".json")); } catch { return []; }
    return files.flatMap((f) => {
      const m = kiroMeta(join(kiroDir(), f));
      if (!m?.session_id || !m.cwd || !existsSync(join(kiroDir(), `${m.session_id}.jsonl`))) return [];
      return [{ agent: "kiro" as const, id: String(m.session_id), cwd: String(m.cwd), title: clip(String(m.title || "Kiro session"), 60), updatedAt: Date.parse(m.updated_at ?? "") || Math.round(statSync(join(kiroDir(), f)).mtimeMs) }];
    });
  },
  async read(id) {
    const meta = join(kiroDir(), `${id}.json`), log = join(kiroDir(), `${id}.jsonl`);
    if (!existsSync(meta) || !existsSync(log)) return null;
    const m = kiroMeta(meta);
    const messages = parseKiro(await Bun.file(log).text());
    return { agent: "kiro", id, cwd: String(m?.cwd ?? ""), title: clip(String(m?.title || messages.find((x) => x.role === "user")?.text || "Kiro session"), 60), updatedAt: Date.parse(m?.updated_at ?? "") || 0, messages };
  },
};

// ---- Hermes Agent ----

/** Hermes' content column: plain text, or a JSON list of multimodal parts. */
const hermesText = (content: string | null) => {
  const v = content ? parseJson(content) : null;
  return Array.isArray(v) ? textOf(v.filter((p: Json) => p?.type === "text")) : content ?? "";
};

/** Hermes' sessions in an open state.db: top-level, not archived, with at least one live message. The folder is a column, or sits in model_config. */
export function hermesSessions(db: Database) {
  return db.query<{ id: string; cwd: string | null; model_config: string | null; title: string | null; last: number }, []>(
    `SELECT s.id, s.cwd, s.model_config, s.title, MAX(m.timestamp) AS last FROM sessions s JOIN messages m ON m.session_id = s.id AND m.active = 1
     WHERE COALESCE(s.archived, 0) = 0 AND s.parent_session_id IS NULL GROUP BY s.id`,
  ).all().map((s) => ({ agent: "hermes" as const, id: s.id, cwd: s.cwd || String(parseJson(s.model_config ?? "")?.cwd ?? ""), title: clip(s.title || "Hermes session", 60), updatedAt: Math.round((s.last ?? 0) * 1000) }));
}

/** One Hermes session's live messages: OpenAI-style rows (assistant tool_calls, then one `tool` row per result). Rewound rows (active = 0) are gone. */
export function hermesMessages(db: Database, id: string): Transcript["messages"] {
  const c = collector();
  for (const m of db.query<{ role: string; content: string | null; tool_call_id: string | null; tool_calls: string | null }, [string]>(
    "SELECT role, content, tool_call_id, tool_calls FROM messages WHERE session_id = ? AND active = 1 ORDER BY id").all(id)) {
    if (m.role === "user") c.prompt(hermesText(m.content));
    else if (m.role === "assistant") {
      c.say(hermesText(m.content));
      for (const t of parseJson(m.tool_calls ?? "") ?? []) {
        const args = t?.function?.arguments;
        c.tool(String(t?.id), String(t?.function?.name ?? "tool"), typeof args === "string" ? parseJson(args) ?? { arguments: args } : args ?? {});
      }
    } else if (m.role === "tool") c.result(String(m.tool_call_id), hermesText(m.content));
  }
  return c.messages;
}

const hermesDb = () => join(process.env.HERMES_HOME?.trim() || join(homedir(), ".hermes"), "state.db");
function withHermes<T>(use: (db: Database) => T, none: T): T {
  if (!existsSync(hermesDb())) return none;
  const db = new Database(hermesDb(), { readonly: true });
  try { return use(db); } finally { db.close(); }
}
const hermes: Source = {
  list: async () => withHermes(hermesSessions, []),
  read: async (id) => withHermes((db) => { const s = hermesSessions(db).find((x) => x.id === id); return s ? { ...s, messages: hermesMessages(db, id) } : null; }, null),
};

// ---- OpenClaw ----

/** Pure: an OpenClaw session log -> the session. A `session` header (id, cwd), then `message` lines with user / assistant / toolResult roles. */
export function parseOpenClaw(jsonl: string) {
  let id = "", cwd = "";
  const c = collector();
  for (const line of jsonl.split("\n")) {
    const e = parseJson(line);
    if (e?.type === "session") { id ||= String(e.id ?? ""); cwd ||= String(e.cwd ?? ""); continue; }
    const m = e?.type === "message" ? e.message : null;
    if (!m) continue;
    const blocks: Json[] = Array.isArray(m.content) ? m.content : [{ type: "text", text: textOf(m.content) }];
    if (m.role === "user") c.prompt(textOf(blocks.filter((b) => b?.type === "text")));
    else if (m.role === "assistant") {
      for (const b of blocks) {
        if (b?.type === "text") c.say(String(b.text ?? ""));
        else if (b?.type === "toolCall") c.tool(String(b.id), String(b.name ?? "tool"), b.arguments ?? {});
      }
    } else if (m.role === "toolResult") c.result(String(m.toolCallId), textOf(blocks.filter((b) => b?.type === "text")), !!m.isError);
  }
  return { id, cwd, title: clip(c.first() || "OpenClaw session", 60), messages: c.messages };
}

const openClawFiles = () => { try { return [...new Bun.Glob("*/sessions/*.jsonl").scanSync({ cwd: join(homedir(), ".openclaw", "agents"), absolute: true })]; } catch { return []; } };
const openclaw: Source = {
  async list() {
    const out: Omit<Found, "messages">[] = [];
    for (const f of openClawFiles()) {
      const s = parseOpenClaw(await Bun.file(f).text());
      if (s.id && s.messages.length) out.push({ agent: "openclaw", id: s.id, cwd: s.cwd, title: s.title, updatedAt: Math.round(statSync(f).mtimeMs) });
    }
    return out;
  },
  async read(id) {
    for (const f of openClawFiles().filter((x) => basename(x) === `${id}.jsonl`)) {
      const s = parseOpenClaw(await Bun.file(f).text());
      if (s.id === id) return { agent: "openclaw", ...s, updatedAt: Math.round(statSync(f).mtimeMs) };
    }
    return null;
  },
};

// ---- Cline ----

/** Cline wraps what the user typed in <task> / <feedback> / <user_message> and appends <environment_details>: keep only the typed words. */
export function clineTyped(text: string): string {
  const out = text.replace(/<environment_details>[\s\S]*?<\/environment_details>/g, "");
  const wrapped = out.match(/<(task|feedback|user_message|answer)>([\s\S]*?)<\/\1>/);
  return (wrapped ? wrapped[2]! : out).trim();
}

/** Pure: Cline's api_conversation_history.json (Anthropic messages) -> tandem messages; prompts cleaned of Cline's own wrappers. */
export function parseCline(json: string): Transcript["messages"] {
  const c = collector();
  for (const m of parseJson(json) ?? []) {
    const blocks: Json[] = Array.isArray(m?.content) ? m.content : [{ type: "text", text: String(m?.content ?? "") }];
    if (m?.role === "user") {
      for (const b of blocks) if (b?.type === "tool_result") c.result(String(b.tool_use_id), textOf(Array.isArray(b.content) ? b.content : [b.content]), !!b.is_error);
      c.prompt(blocks.filter((b) => b?.type === "text").map((b) => clineTyped(String(b.text ?? ""))).filter(Boolean).join("\n"));
    } else if (m?.role === "assistant") {
      for (const b of blocks) {
        if (b?.type === "text") c.say(String(b.text ?? ""));
        else if (b?.type === "tool_use") c.tool(String(b.id), String(b.name ?? "tool"), b.input ?? {});
      }
    }
  }
  return c.messages;
}

const clineDir = () => join(process.env.CLINE_DIR || join(homedir(), ".cline"), "data");
const clineHistory = (): Json[] => { try { return parseJson(readFileSync(join(clineDir(), "state", "taskHistory.json"), "utf8")) ?? []; } catch { return []; } };
const cline: Source = {
  async list() {
    return clineHistory().filter((t) => t?.id && t.cwdOnTaskInitialization && existsSync(join(clineDir(), "tasks", String(t.id), "api_conversation_history.json")))
      .map((t) => ({ agent: "cline" as const, id: String(t.id), cwd: String(t.cwdOnTaskInitialization), title: clip(String(t.task || "Cline task"), 60), updatedAt: Number(t.ts) || 0 }));
  },
  async read(id) {
    const t = clineHistory().find((x) => String(x?.id) === id);
    const file = join(clineDir(), "tasks", id, "api_conversation_history.json");
    if (!t || !existsSync(file)) return null;
    return { agent: "cline", id, cwd: String(t.cwdOnTaskInitialization ?? ""), title: clip(String(t.task || "Cline task"), 60), updatedAt: Number(t.ts) || 0, messages: parseCline(await Bun.file(file).text()) };
  },
};

/** Agents whose files tandem reads. Claude Code and CodeBuddy (same transcript format) are in import.ts; every other agent is asked over ACP (acpHistory.ts). */
export const sources: Partial<Record<AgentKind, Source>> = { codex, gemini, opencode, kiro, hermes, openclaw, cline };
