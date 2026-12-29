// SQL for conversations and messages, plus their full-text index (search_index, kind 'conv' | 'message').
import type { Database } from "bun:sqlite";
import { knownHosts, toFolder, type FolderRow } from "../forges/hosts";
import { dropUnused, imagesOf, keepSlim } from "./images";
import type { AgentKind, Conversation, Effort, Folder, Id, Message, PermissionMode, SessionState } from "@shared/types";

interface ConvRow {
  id: string; panel_id: string; feature_id: string | null; forked_from: string | null; agent: AgentKind; model: string | null; permission_mode: PermissionMode; effort: Effort | null; thinking: number; remote: number; remote_session_url: string | null; agent_session_id: string | null; title: string; summary: string; steps: string;
  state: SessionState; status: "open" | "closed"; x: number; y: number; is_app: number; cost_usd: number; tokens: number;
  created_at: number; updated_at: number; closed_at: number | null;
}

const folderIdsOf = (db: Database, convId: Id) =>
  db.query<{ folder_id: string }, [string]>("SELECT folder_id FROM conversation_folders WHERE conv_id = ? ORDER BY position").all(convId).map((r) => r.folder_id);

/** The newest message's turn, straight off the (conv_id, ts) index: this runs for every conversation listed. */
const turnsOf = (db: Database, convId: Id) =>
  db.query<{ turn: number }, [string]>("SELECT turn FROM messages WHERE conv_id = ? ORDER BY ts DESC, rowid DESC LIMIT 1").get(convId)?.turn ?? 0;

/** What the user opened with. */
const promptOf = (db: Database, convId: Id) =>
  db.query<{ text: string }, [string]>("SELECT substr(text, 1, 2000) AS text FROM messages WHERE conv_id = ? AND role = 'user' ORDER BY ts, rowid LIMIT 1").get(convId)?.text ?? "";

const toConversation = (db: Database, r: ConvRow): Conversation => ({
  id: r.id, panelId: r.panel_id, featureId: r.feature_id, forkedFrom: r.forked_from, agent: r.agent, model: r.model, permissionMode: r.permission_mode, effort: r.effort, thinking: !!r.thinking, remote: !!r.remote, remoteUrl: r.remote_session_url, agentSessionId: r.agent_session_id, title: r.title, summary: r.summary, steps: JSON.parse(r.steps), turns: turnsOf(db, r.id), prompt: promptOf(db, r.id),
  state: r.state, status: r.status, folderIds: folderIdsOf(db, r.id), x: r.x, y: r.y, isApp: !!r.is_app, costUsd: r.cost_usd, tokens: r.tokens,
  createdAt: r.created_at, updatedAt: r.updated_at, closedAt: r.closed_at,
});

/** Forget a conversation for good: its rows cascade, the full-text index and the snapshots' conv-less data do not. */
export function deleteConversation(db: Database, id: Id) {
  const images = imagesOf(db, id);
  db.transaction(() => {
    db.run("DELETE FROM search_index WHERE conv_id = ?", [id]);
    db.run("DELETE FROM conversations WHERE id = ?", [id]);
  })();
  dropUnused(db, images);
}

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

/** Conversations with Remote Control switched on. */
export const remoteConversations = (db: Database): Conversation[] =>
  db.query<ConvRow, []>("SELECT * FROM conversations WHERE remote = 1").all().map((r) => toConversation(db, r));

/** The panel's folders with these ids, in the given order. Throws if any id is not on the panel. */
export function panelFolders(db: Database, panelId: Id, folderIds: Id[]): Folder[] {
  const q = db.query<FolderRow, [string, string]>("SELECT * FROM folders WHERE id = ? AND panel_id = ?");
  const known = knownHosts(db);
  return folderIds.map((id) => {
    const r = q.get(id, panelId);
    if (!r) throw new Error(`folder ${id} is not on panel ${panelId}`);
    return toFolder(r, known);
  });
}

const indexConversation = (db: Database, c: Conversation) =>
  db.run("INSERT INTO search_index (conv_id, kind, text) VALUES (?, 'conv', ?)", [c.id, `${c.title}\n${c.summary}`]);

export function insertConversation(db: Database, c: Omit<Conversation, "id" | "featureId" | "forkedFrom" | "createdAt" | "updatedAt" | "costUsd" | "tokens" | "model" | "permissionMode" | "effort" | "thinking" | "remote" | "remoteUrl" | "steps" | "turns" | "prompt"> & { steps?: Conversation["steps"]; forkedFrom?: Id | null; model?: string | null; permissionMode?: PermissionMode; effort?: Effort | null; thinking?: boolean }, now = Date.now()): Conversation {
  const conv: Conversation = { ...c, steps: c.steps ?? [], turns: 0, prompt: "", featureId: null, forkedFrom: c.forkedFrom ?? null, model: c.model ?? null, permissionMode: c.permissionMode ?? "default", effort: c.effort ?? null, thinking: c.thinking ?? true, remote: false, remoteUrl: null, costUsd: 0, tokens: 0, id: crypto.randomUUID(), createdAt: now, updatedAt: now };
  db.transaction(() => {
    db.run(
      `INSERT INTO conversations (id, panel_id, agent, model, permission_mode, effort, thinking, agent_session_id, title, summary, steps, state, status, x, y, is_app, forked_from, created_at, updated_at, closed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [conv.id, conv.panelId, conv.agent, conv.model, conv.permissionMode, conv.effort, conv.thinking ? 1 : 0, conv.agentSessionId, conv.title, conv.summary, JSON.stringify(conv.steps), conv.state, conv.status, conv.x, conv.y, conv.isApp ? 1 : 0, conv.forkedFrom, now, now, conv.closedAt],
    );
    conv.folderIds.forEach((f, i) => db.run("INSERT INTO conversation_folders (conv_id, folder_id, position) VALUES (?, ?, ?)", [conv.id, f, i]));
    indexConversation(db, conv);
  })();
  return conv;
}

export function setConversationFolders(db: Database, convId: Id, folderIds: Id[]) {
  db.transaction(() => {
    db.run("DELETE FROM conversation_folders WHERE conv_id = ?", [convId]);
    folderIds.forEach((f, i) => db.run("INSERT INTO conversation_folders (conv_id, folder_id, position) VALUES (?, ?, ?)", [convId, f, i]));
  })();
}

export type ConversationPatch = Partial<Pick<Conversation, "model" | "permissionMode" | "effort" | "thinking" | "remote" | "remoteUrl" | "agentSessionId" | "title" | "summary" | "steps" | "state" | "status" | "x" | "y" | "closedAt" | "costUsd" | "tokens" | "featureId">>;
const COLUMNS: Record<keyof ConversationPatch, string> = {
  featureId: "feature_id",
  model: "model", permissionMode: "permission_mode", effort: "effort", thinking: "thinking", remote: "remote", remoteUrl: "remote_session_url", agentSessionId: "agent_session_id", title: "title", summary: "summary", steps: "steps", state: "state", status: "status", x: "x", y: "y", closedAt: "closed_at", costUsd: "cost_usd", tokens: "tokens",
};

/** Apply a patch, bump updatedAt, re-index title/summary when they change. Throws if the conversation is gone. */
export function updateConversation(db: Database, id: Id, patch: ConversationPatch, now = Date.now()): Conversation {
  const keys = (Object.keys(patch) as (keyof ConversationPatch)[]).filter((k) => patch[k] !== undefined);
  const moved = keys.length > 0 && keys.every((k) => k === "x" || k === "y" || k === "featureId" || k === "title"); // tidying the canvas or renaming is not activity
  db.run(
    `UPDATE conversations SET ${[...keys.map((k) => `${COLUMNS[k]} = ?`), moved ? "updated_at = updated_at" : "updated_at = ?"].join(", ")} WHERE id = ?`,
    [...keys.map((k) => (k === "thinking" || k === "remote" ? (patch[k] ? 1 : 0) : k === "steps" ? JSON.stringify(patch[k]) : patch[k]) as string | number | null), ...(moved ? [] : [now]), id],
  );
  const conv = getConversation(db, id);
  if (!conv) throw new Error(`conversation ${id} not found`);
  if ("title" in patch || "summary" in patch) {
    db.run("DELETE FROM search_index WHERE conv_id = ? AND kind = 'conv'", [id]); // scans the whole index, so only where there is a row to replace
    indexConversation(db, conv);
  }
  return conv;
}

export function insertMessage(db: Database, m: Omit<Message, "id" | "ts">, now = Date.now()): Message {
  const msg: Message = { ...m, id: crypto.randomUUID(), ts: now };
  db.transaction(() => {
    msg.raw = keepSlim(db, m.convId, m.raw);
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

/** Messages without their raw SDK message, which is most of a conversation's bytes: for summaries, logs and context. */
export type TextMessage = Omit<Message, "raw">;
export const listTexts = (db: Database, convId: Id): TextMessage[] =>
  db.query<TextMessage, [string]>("SELECT id, conv_id AS convId, turn, role, text, ts FROM messages WHERE conv_id = ? ORDER BY ts, rowid").all(convId);

export const lastTurn = (db: Database, convId: Id): number =>
  db.query<{ t: number | null }, [string]>("SELECT MAX(turn) AS t FROM messages WHERE conv_id = ?").get(convId)?.t ?? 0;

/** "Fork 2 of Fix login": the next free number among the panel's forks of the same original; a fork of a fork counts with them. */
export function forkTitle(db: Database, from: Pick<Conversation, "panelId" | "title">): string {
  const base = from.title.replace(/^(?:Fork (?:\d+ )?of )+/, "") || "New conversation";
  const taken = db.query<{ title: string }, [string]>("SELECT title FROM conversations WHERE panel_id = ? AND title LIKE 'Fork %'").all(from.panelId)
    .map((r) => /^Fork (\d+) of (.*)$/s.exec(r.title)).filter((m) => m?.[2] === base).map((m) => Number(m![1]));
  return `Fork ${Math.max(0, ...taken) + 1} of ${base}`;
}

/** Copy a conversation's messages up to `upTo` into a fork, keeping turn numbers so the chat reads as one history. */
export function copyMessages(db: Database, fromId: Id, toId: Id, upTo = Infinity) {
  for (const m of listMessages(db, fromId).filter((m) => m.turn <= upTo)) insertMessage(db, { convId: toId, turn: m.turn, role: m.role, text: m.text, raw: m.raw });
}
