// SQL for conversations and messages, plus their full-text index (search_index, kind 'conv' | 'message').
import type { Database } from "bun:sqlite";
import type { Conversation, Folder, Id, Message, SessionState } from "@shared/types";

interface ConvRow {
  id: string; panel_id: string; agent: "claude"; agent_session_id: string | null; title: string; summary: string;
  state: SessionState; status: "open" | "closed"; x: number; y: number; is_app: number;
  created_at: number; updated_at: number; closed_at: number | null;
}

const folderIdsOf = (db: Database, convId: Id) =>
  db.query<{ folder_id: string }, [string]>("SELECT folder_id FROM conversation_folders WHERE conv_id = ? ORDER BY position").all(convId).map((r) => r.folder_id);

const toConversation = (db: Database, r: ConvRow): Conversation => ({
  id: r.id, panelId: r.panel_id, agent: r.agent, agentSessionId: r.agent_session_id, title: r.title, summary: r.summary,
  state: r.state, status: r.status, folderIds: folderIdsOf(db, r.id), x: r.x, y: r.y, isApp: !!r.is_app,
  createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
});

export function getConversation(db: Database, id: Id): Conversation | null {
  const row = db.query<ConvRow, [string]>("SELECT * FROM conversations WHERE id = ?").get(id);
  return row ? toConversation(db, row) : null;
}

export const listOpenConversations = (db: Database, panelId: Id): Conversation[] =>
  db.query<ConvRow, [string]>("SELECT * FROM conversations WHERE panel_id = ? AND status = 'open' ORDER BY created_at")
    .all(panelId).map((r) => toConversation(db, r));

/** Ids of conversations a crashed or restarted server left running or waiting. */
export const liveConversationIds = (db: Database): Id[] =>
  db.query<{ id: string }, []>("SELECT id FROM conversations WHERE state IN ('running', 'needs-you')").all().map((r) => r.id);

/** The panel's folders with these ids, in the given order. Throws if any id is not on the panel. */
export function panelFolders(db: Database, panelId: Id, folderIds: Id[]): Folder[] {
  const q = db.query<{ id: string; panel_id: string; path: string; name: string; is_git: number; github_repo: string | null }, [string, string]>(
    "SELECT * FROM folders WHERE id = ? AND panel_id = ?");
  return folderIds.map((id) => {
    const r = q.get(id, panelId);
    if (!r) throw new Error(`folder ${id} is not on panel ${panelId}`);
    return { id: r.id, panelId: r.panel_id, path: r.path, name: r.name, isGit: !!r.is_git, githubRepo: r.github_repo };
  });
}

function indexConversation(db: Database, c: Conversation) {
  db.run("DELETE FROM search_index WHERE conv_id = ? AND kind = 'conv'", [c.id]);
  db.run("INSERT INTO search_index (conv_id, kind, text) VALUES (?, 'conv', ?)", [c.id, `${c.title}\n${c.summary}`]);
}

export function insertConversation(db: Database, c: Omit<Conversation, "id" | "createdAt" | "updatedAt">, now = Date.now()): Conversation {
  const conv: Conversation = { ...c, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
  db.transaction(() => {
    db.run(
      `INSERT INTO conversations (id, panel_id, agent, agent_session_id, title, summary, state, status, x, y, is_app, created_at, updated_at, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [conv.id, conv.panelId, conv.agent, conv.agentSessionId, conv.title, conv.summary, conv.state, conv.status, conv.x, conv.y, conv.isApp ? 1 : 0, now, now, conv.closedAt],
    );
    conv.folderIds.forEach((f, i) => db.run("INSERT INTO conversation_folders (conv_id, folder_id, position) VALUES (?, ?, ?)", [conv.id, f, i]));
    indexConversation(db, conv);
  })();
  return conv;
}

export type ConversationPatch = Partial<Pick<Conversation, "agentSessionId" | "title" | "summary" | "state" | "status" | "x" | "y" | "closedAt">>;
const COLUMNS: Record<keyof ConversationPatch, string> = {
  agentSessionId: "agent_session_id", title: "title", summary: "summary", state: "state", status: "status", x: "x", y: "y", closedAt: "closed_at",
};

/** Apply a patch, bump updatedAt, re-index title/summary when they change. Throws if the conversation is gone. */
export function updateConversation(db: Database, id: Id, patch: ConversationPatch, now = Date.now()): Conversation {
  const keys = (Object.keys(patch) as (keyof ConversationPatch)[]).filter((k) => patch[k] !== undefined);
  db.run(
    `UPDATE conversations SET ${[...keys.map((k) => `${COLUMNS[k]} = ?`), "updated_at = ?"].join(", ")} WHERE id = ?`,
    [...keys.map((k) => patch[k] as string | number | null), now, id],
  );
  const conv = getConversation(db, id);
  if (!conv) throw new Error(`conversation ${id} not found`);
  if ("title" in patch || "summary" in patch) indexConversation(db, conv);
  return conv;
}

export function insertMessage(db: Database, m: Omit<Message, "id" | "ts">, now = Date.now()): Message {
  const msg: Message = { ...m, id: crypto.randomUUID(), ts: now };
  db.transaction(() => {
    db.run("INSERT INTO messages (id, conv_id, turn, role, text, raw, ts) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [msg.id, msg.convId, msg.turn, msg.role, msg.text, JSON.stringify(msg.raw ?? null), now]);
    db.run("INSERT INTO search_index (conv_id, kind, text) VALUES (?, 'message', ?)", [msg.convId, msg.text]);
  })();
  return msg;
}

export const listMessages = (db: Database, convId: Id): Message[] =>
  db.query<{ id: string; conv_id: string; turn: number; role: Message["role"]; text: string; raw: string; ts: number }, [string]>(
    "SELECT * FROM messages WHERE conv_id = ? ORDER BY ts, rowid").all(convId)
    .map((r) => ({ id: r.id, convId: r.conv_id, turn: r.turn, role: r.role, text: r.text, raw: JSON.parse(r.raw), ts: r.ts }));

export const lastTurn = (db: Database, convId: Id): number =>
  db.query<{ t: number | null }, [string]>("SELECT MAX(turn) AS t FROM messages WHERE conv_id = ?").get(convId)?.t ?? 0;
