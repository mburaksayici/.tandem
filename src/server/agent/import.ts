// Import agents' own sessions as tandem conversations: Claude Code's (~/.claude/projects/<encoded cwd>/<id>.jsonl) here,
// the other agents' in sources.ts (their files) and acpHistory.ts (asked over ACP). The transcript stays the agent's: the conversation resumes it by id, tandem copies the messages for display and search.
import { realpathSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { zImportSessions } from "@shared/api";
import { AGENT_KINDS, type AgentKind, type AgentSession, type Conversation, type MessageRole } from "@shared/types";
import { HttpError, route, type AreaRoutes } from "../route";
import { toTandemMessages } from "./map";
import { acpSource } from "./acpHistory";
import { sources, type Source } from "./sources";
import { insertConversation, insertMessage } from "./store";
import { clip } from "./title";

type Json = any; // transcript lines, checked by use below

export interface Transcript { cwd: string; title: string; messages: { turn: number; role: MessageRole; text: string; raw: unknown }[] }

// slash-command echoes Claude Code writes as user lines
const COMMAND_ECHO = /^<(command-|local-command-)/;

/** Pure: a Claude Code transcript (JSONL) -> cwd, title and tandem messages. Side chains, meta lines and command echoes are dropped. */
export function parseTranscript(jsonl: string): Transcript {
  let cwd = "", aiTitle = "", firstPrompt = "", turn = 0;
  const messages: Transcript["messages"] = [];
  for (const line of jsonl.split("\n")) {
    let m: Json;
    try { m = JSON.parse(line); } catch { continue; } // blank or cut-off line
    cwd ||= typeof m.cwd === "string" ? m.cwd : "";
    if (m.type === "custom-title" && m.customTitle) aiTitle = m.customTitle;
    else if (m.type === "ai-title" && m.aiTitle && !aiTitle) aiTitle = m.aiTitle;
    if ((m.type !== "user" && m.type !== "assistant") || m.isSidechain || m.isMeta || m.isCompactSummary || !m.message) continue;
    const c = m.message.content;
    if (m.type === "user") {
      const typed = typeof c === "string" ? c : Array.isArray(c) ? c.find((b: Json) => b?.type === "text")?.text ?? "" : "";
      if (COMMAND_ECHO.test(typed)) continue;
      const isPrompt = typeof c === "string" || (Array.isArray(c) && !c.some((b: Json) => b?.type === "tool_result"));
      if (isPrompt) { turn++; firstPrompt ||= typed; }
    }
    // images stay in the transcript; image() reads them back by uuid
    const raw = Array.isArray(c) ? { ...m, message: { ...m.message, content: c.map((b: Json) => (b?.type === "image" ? { type: "image", source: { type: "transcript", media_type: b.source?.media_type } } : b)) } } : m;
    for (const t of toTandemMessages(raw as SDKMessage)) messages.push({ turn: Math.max(turn, 1), role: t.role, text: t.text, raw });
  }
  return { cwd, title: clip(aiTitle || firstPrompt || "Imported conversation", 60), messages };
}

/** Claude Code's transcript format, which CodeBuddy Code writes too: <dir>/<encoded cwd>/<id>.jsonl. */
function claudeFormat(agent: "claude" | "codebuddy", dir: () => string): Source {
  const files = () => { try { return [...new Bun.Glob("*/*.jsonl").scanSync({ cwd: dir(), absolute: true })]; } catch { return []; } };
  const idOf = (file: string) => basename(file, ".jsonl");
  return {
    async list() {
      // shortcut: reads every transcript in full (a few hundred ms for hundreds of sessions); cache by mtime if it gets slow
      const out = [];
      for (const file of files()) {
        const t = parseTranscript(await Bun.file(file).text());
        if (t.messages.length) out.push({ agent, id: idOf(file), cwd: t.cwd, title: t.title, updatedAt: Math.round(statSync(file).mtimeMs) });
      }
      return out;
    },
    async read(id) {
      const file = files().find((f) => idOf(f) === id);
      return file ? { agent, id, ...parseTranscript(await Bun.file(file).text()), updatedAt: Math.round(statSync(file).mtimeMs) } : null;
    },
  };
}
// shortcut: CLAUDE_CONFIG_DIR is honoured here but not in sdk.ts's image reader; upgrade together
const claude = claudeFormat("claude", () => join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "projects"));
const codebuddy = claudeFormat("codebuddy", () => join(process.env.CODEBUDDY_CONFIG_DIR || join(homedir(), ".codebuddy"), "projects"));
/** Every agent's history: its files when tandem can read them, else the agent itself over ACP. */
const ALL = Object.fromEntries(AGENT_KINDS.map((k) => [k, k === "claude" ? claude : k === "codebuddy" ? codebuddy : sources[k] ?? acpSource(k)])) as Record<AgentKind, Source>;
const FILES = new Set<AgentKind>(["claude", "codebuddy", ...(Object.keys(sources) as AgentKind[])]); // the rest are asked over ACP

// tandem's own one-shot jobs run agents in the temp dir (helper.ts); they are not the user's conversations
const scratch = new Set([tmpdir(), realpathSync(tmpdir())]);
const isDir = (p: string) => !!p && !scratch.has(p) && !!statSync(p, { throwIfNoEntry: false })?.isDirectory();

export const sessionImport: AreaRoutes = ({ db, emit }) => {
  const imported = () => new Set(db.query<{ s: string }, []>("SELECT agent || ':' || agent_session_id AS s FROM conversations WHERE agent_session_id IS NOT NULL").all().map((r) => r.s));

  return [
    route("GET /api/sessions", async () => {
      const have = imported();
      const list = (src: Source, known?: string[]) => src.list(known).catch((err) => { console.error("[import] listing sessions failed:", err); return []; }); // one broken store hides only its own
      // files first; then the stores that need folders to look in: old Gemini dirs are named by a hash of the folder, and some ACP agents list one folder at a time
      const needsFolders = (k: AgentKind) => k === "gemini" || !FILES.has(k);
      const files = (await Promise.all(AGENT_KINDS.filter((k) => !needsFolders(k)).map((k) => list(ALL[k])))).flat();
      const known = [...new Set([...files.map((s) => s.cwd), ...db.query<{ path: string }, []>("SELECT path FROM folders").all().map((f) => f.path)])];
      const asked = (await Promise.all(AGENT_KINDS.filter(needsFolders).map((k) => list(ALL[k], known)))).flat();
      return [...files, ...asked].filter((s) => isDir(s.cwd)).map((s): AgentSession => ({ ...s, imported: have.has(`${s.agent}:${s.id}`) })).sort((a, b) => b.updatedAt - a.updatedAt);
    }),
    route("POST /api/panels/:id/import", async ({ params, body }) => {
      const have = imported();
      const folders = db.query<{ id: string; path: string }, [string]>("SELECT id, path FROM folders WHERE panel_id = ?").all(params.id!);
      const out: Conversation[] = [];
      // new cards go in rows of four under the panel's open ones
      const top = (db.query<{ y: number | null }, [string]>("SELECT MAX(y) AS y FROM conversations WHERE panel_id = ? AND status = 'open'").get(params.id!)?.y ?? -300) + 300;
      for (const [i, { agent, id }] of body.sessions.entries()) {
        if (have.has(`${agent}:${id}`)) continue; // importing twice would fork one transcript into two cards
        const t = await ALL[agent].read(id);
        if (!t) throw new HttpError(404, "The agent no longer has this conversation.");
        const folder = folders.find((f) => f.path === t.cwd);
        if (!folder) throw new HttpError(400, `${t.cwd} is not connected to this panel. Connect it first.`);
        const conv = insertConversation(db, {
          panelId: params.id!, agent, permissionMode: "acceptEdits", agentSessionId: id, title: t.title, summary: "", state: "idle", status: "open",
          folderIds: [folder.id], x: (i % 4) * 400, y: top + Math.floor(i / 4) * 300, isApp: false, closedAt: null,
        }, t.updatedAt);
        db.transaction(() => t.messages.forEach((m) => insertMessage(db, { convId: conv.id, ...m }, conv.createdAt)))();
        emit({ type: "conversation.updated", conversation: conv });
        out.push(conv);
      }
      return out;
    }, zImportSessions),
  ];
};
