// Timeline entries: one per conversation (on close, or backfilled for open and imported ones) or per "log this" (on demand).
import type { Database } from "bun:sqlite";
import type { Conversation, Id, Ms, TimelineCommit, TimelineEntry, TurnDiff } from "@shared/types";
import { getConversation, listMessages } from "../agent/store";
import { clip, lastAssistantText } from "../agent/title";
import type { ServerCtx } from "../ctx";
import { readCommits } from "./gitlog";
import type { WorkLogWriter } from "./worklog";

interface EntryRow { id: string; panel_id: string; conv_id: string | null; ts: number; title: string; paragraph: string; folder_ids: string; commits: string }
const toEntry = (r: EntryRow): TimelineEntry => ({
  id: r.id, panelId: r.panel_id, convId: r.conv_id, ts: r.ts, title: r.title, paragraph: r.paragraph,
  folderIds: JSON.parse(r.folder_ids) as Id[], commits: JSON.parse(r.commits) as TimelineCommit[],
});

export const listEntries = (db: Database, panelId: Id): TimelineEntry[] =>
  db.query<EntryRow, [string]>("SELECT * FROM timeline_entries WHERE panel_id = ? ORDER BY ts, rowid").all(panelId).map(toEntry);

const entriesOf = (db: Database, convId: Id): TimelineEntry[] =>
  db.query<EntryRow, [string]>("SELECT * FROM timeline_entries WHERE conv_id = ? ORDER BY ts, rowid").all(convId).map(toEntry);

function insertEntry(db: Database, e: Omit<TimelineEntry, "id">): TimelineEntry {
  const entry = { ...e, id: crypto.randomUUID() };
  db.run("INSERT INTO timeline_entries (id, panel_id, conv_id, ts, title, paragraph, folder_ids, commits) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [entry.id, entry.panelId, entry.convId, entry.ts, entry.title, entry.paragraph, JSON.stringify(entry.folderIds), JSON.stringify(entry.commits)]);
  return entry;
}

/** The conversation's folders that still exist on its panel (a folder may have been removed since). */
const foldersOf = (db: Database, conv: Conversation) =>
  conv.folderIds.flatMap((id) => db.query<{ id: string; path: string; is_git: number }, [string, string]>(
    "SELECT id, path, is_git FROM folders WHERE id = ? AND panel_id = ?").all(id, conv.panelId));

/** Folders whose files a turn changed, in first-seen order. */
const diffFolders = (db: Database, convId: Id): Id[] => [...new Set(
  db.query<{ json: string }, [string]>("SELECT json FROM turn_diffs WHERE conv_id = ? ORDER BY turn").all(convId)
    .flatMap((r) => (JSON.parse(r.json) as TurnDiff).files.map((f) => f.folderId)))];

/**
 * Log the work of one conversation since its previous entry (or since it started) until it closed (or now).
 * `writer` null = no model: title + summary only. `at` logs an open conversation at that time instead of now.
 * `forClose` reuses an entry already made at that time instead of adding a second (the close hook and a GET backfill may race).
 */
export async function createTimelineEntry(
  ctx: ServerCtx, convId: Id, opts: { writer: WorkLogWriter | null; forClose?: boolean; at?: Ms },
): Promise<TimelineEntry> {
  const { db, emit } = ctx;
  const conv = getConversation(db, convId);
  if (!conv) throw new Error(`conversation ${convId} not found`);
  const earlier = entriesOf(db, convId);
  const ts: Ms = conv.closedAt ?? opts.at ?? Date.now();
  const since: Ms = earlier.at(-1)?.ts ?? conv.createdAt;

  const folders = foldersOf(db, conv);
  const commits = (await Promise.all(folders.filter((f) => f.is_git).map((f) =>
    readCommits(f.path, f.id, since, ts).catch((err) => {
      console.error(`[timeline] reading commits of ${f.path} failed:`, err); // an entry without commits beats no entry
      return [];
    })))).flat().sort((a, b) => b.ts - a.ts);
  const touched = new Set([...diffFolders(db, convId), ...commits.map((c) => c.folderId)]);
  const folderIds = touched.size ? folders.map((f) => f.id).filter((id) => touched.has(id)) : folders.map((f) => f.id);
  // stretch messages: what happened since the previous entry; all of it the first time
  const all = listMessages(db, convId);
  const recent = all.filter((m) => m.ts > since);
  const messages = earlier.length && recent.length ? recent : all;

  const existing = opts.forClose ? entriesOf(db, convId).find((e) => e.ts === ts) : undefined;
  let entry = existing ?? insertEntry(db, {
    panelId: conv.panelId, convId, ts, folderIds, commits,
    title: conv.title || "Untitled conversation",
    paragraph: conv.summary || clip(lastAssistantText(messages), 600) || "No summary was written for this conversation.",
  });
  if (!existing) emit({ type: "timeline.added", entry });
  if (!opts.writer) return entry;

  try {
    const log = await opts.writer(messages, commits.map((c) => c.subject));
    db.run("UPDATE timeline_entries SET title = ?, paragraph = ? WHERE id = ?", [log.title, log.paragraph, entry.id]);
    entry = { ...entry, ...log };
    emit({ type: "timeline.added", entry }); // same id: the UI replaces the fallback text
  } catch (err) {
    console.error(`[timeline] work-log query failed for ${convId}, keeping title + summary:`, err);
  }
  return entry;
}

/**
 * Conversations of the panel with no entry yet get one now, without the model: closed ones at their close,
 * open ones with messages (imported sessions, work not closed yet) at their last activity.
 */
export async function backfill(ctx: ServerCtx, panelId: Id): Promise<void> {
  const missing = ctx.db.query<{ id: string; updated_at: number }, [string]>(
    `SELECT c.id, c.updated_at FROM conversations c WHERE c.panel_id = ?
     AND (c.status = 'closed' OR EXISTS (SELECT 1 FROM messages m WHERE m.conv_id = c.id))
     AND NOT EXISTS (SELECT 1 FROM timeline_entries t WHERE t.conv_id = c.id)`).all(panelId);
  for (const { id, updated_at } of missing) await createTimelineEntry(ctx, id, { writer: null, forClose: true, at: updated_at });
}
