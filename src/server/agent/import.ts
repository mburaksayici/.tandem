// Import Claude Code sessions (~/.claude/projects/<encoded cwd>/<id>.jsonl) as tandem conversations.
// The transcript stays Claude Code's: the conversation resumes it by id, tandem copies the messages for display and search.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { zImportSessions } from "@shared/api";
import type { ClaudeSession, Conversation, MessageRole } from "@shared/types";
import { HttpError, route, type AreaRoutes } from "../route";
import { toTandemMessages } from "./map";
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
  return { cwd, title: clip(aiTitle || firstPrompt || "Imported session", 60), messages };
}

// shortcut: ignores CLAUDE_CONFIG_DIR like sdk.ts, upgrade together
const projectsDir = join(homedir(), ".claude", "projects");
const files = () => {
  try { return [...new Bun.Glob("*/*.jsonl").scanSync({ cwd: projectsDir, absolute: true })]; } catch { return []; }
};
const idOf = (file: string) => file.slice(file.lastIndexOf("/") + 1, -".jsonl".length);

export const claudeImport: AreaRoutes = ({ db, emit }) => {
  const imported = () => new Set(db.query<{ s: string }, []>("SELECT agent_session_id AS s FROM conversations WHERE agent = 'claude' AND agent_session_id IS NOT NULL").all().map((r) => r.s));

  return [
    route("GET /api/claude/sessions", async () => {
      const have = imported();
      const out: ClaudeSession[] = [];
      for (const file of files()) {
        // shortcut: reads every transcript in full (a few hundred ms for hundreds of sessions); cache by mtime if it gets slow
        const t = parseTranscript(await Bun.file(file).text());
        if (!t.messages.length || !t.cwd || !statSync(t.cwd, { throwIfNoEntry: false })?.isDirectory()) continue;
        out.push({ id: idOf(file), cwd: t.cwd, title: t.title, updatedAt: Math.round(statSync(file).mtimeMs), imported: have.has(idOf(file)) });
      }
      return out.sort((a, b) => b.updatedAt - a.updatedAt);
    }),
    route("POST /api/panels/:id/import", async ({ params, body }) => {
      const have = imported();
      const folders = db.query<{ id: string; path: string }, [string]>("SELECT id, path FROM folders WHERE panel_id = ?").all(params.id!);
      const out: Conversation[] = [];
      // new cards go in rows of four under the panel's open ones
      const top = (db.query<{ y: number | null }, [string]>("SELECT MAX(y) AS y FROM conversations WHERE panel_id = ? AND status = 'open'").get(params.id!)?.y ?? -300) + 300;
      for (const [i, id] of body.sessionIds.entries()) {
        if (have.has(id)) continue; // importing twice would fork one transcript into two cards
        const file = files().find((f) => idOf(f) === id);
        if (!file) throw new HttpError(404, `no Claude Code session ${id}`);
        const t = parseTranscript(await Bun.file(file).text());
        const folder = folders.find((f) => f.path === t.cwd);
        if (!folder) throw new HttpError(400, `${t.cwd} is not a folder of this panel; add it first`);
        const conv = insertConversation(db, {
          panelId: params.id!, agent: "claude", permissionMode: "acceptEdits", agentSessionId: id, title: t.title, summary: "", state: "idle", status: "open",
          folderIds: [folder.id], x: (i % 4) * 400, y: top + Math.floor(i / 4) * 300, isApp: false, closedAt: null,
        }, Math.round(statSync(file).mtimeMs));
        db.transaction(() => t.messages.forEach((m) => insertMessage(db, { convId: conv.id, ...m }, conv.createdAt)))();
        emit({ type: "conversation.updated", conversation: conv });
        out.push(conv);
      }
      return out;
    }, zImportSessions),
  ];
};
