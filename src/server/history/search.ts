// History search over open and closed conversations: FTS5 + bm25, one hit per conversation.
import type { Database } from "bun:sqlite";
import type { z } from "zod";
import type { zHistoryQuery } from "@shared/api";
import type { HistoryHit } from "@shared/types";
import { getConversation } from "../agent/store";
import { toFtsQuery } from "./query";

export const LIMIT = 50;
const HALF_LIFE_MS = 365 * 24 * 3600_000; // a year-old hit counts half; old work is what people come here for
const OPEN = "\u0001", CLOSE = "\u0002"; // snippet markers that never survive escaping

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** FTS snippet -> one line of escaped text whose only tags are <mark>…</mark>. */
export const toSnippet = (raw: string) =>
  escapeHtml(raw.replace(/\s+/g, " ").trim()).replaceAll(OPEN, "<mark>").replaceAll(CLOSE, "</mark>");

/** Newest-relevant first: bm25 (title/summary rows count double), damped by age. Empty text: most recently active. */
export function searchHistory(db: Database, query: z.infer<typeof zHistoryQuery>, now = Date.now()): HistoryHit[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (query.panelId) { where.push("c.panel_id = ?"); params.push(query.panelId); }
  if (query.folderId) { where.push("EXISTS (SELECT 1 FROM conversation_folders cf WHERE cf.conv_id = c.id AND cf.folder_id = ?)"); params.push(query.folderId); }
  if (query.from !== undefined) { where.push("c.updated_at >= ?"); params.push(query.from); }
  if (query.to !== undefined) { where.push("c.updated_at <= ?"); params.push(query.to); }
  const filters = where.map((w) => ` AND ${w}`).join("");

  const match = toFtsQuery(query.q);
  const rows: { id: string; panel_name: string; row?: number }[] = match === null
    ? db.query<{ id: string; panel_name: string }, (string | number)[]>(
      `SELECT c.id, p.name || IIF(p.deleted_at IS NULL, '', ' (removed)') AS panel_name FROM conversations c JOIN panels p ON p.id = c.panel_id
       WHERE 1${filters} ORDER BY c.updated_at DESC LIMIT ${LIMIT}`).all(...params)
    : db.query<{ id: string; panel_name: string; row: number }, (string | number)[]>(
      `WITH hits AS (
         SELECT rowid AS row, conv_id, kind,
                bm25(search_index) * (CASE kind WHEN 'conv' THEN 2.0 ELSE 1.0 END) AS rank
         FROM search_index WHERE search_index MATCH ?
       ), best AS ( -- rank by the best row; show the best message row (title and summary are on screen already)
         SELECT conv_id, row, MIN(rank) OVER (PARTITION BY conv_id) AS top,
                ROW_NUMBER() OVER (PARTITION BY conv_id ORDER BY kind = 'conv', rank) AS rn FROM hits
       )
       SELECT c.id, p.name || IIF(p.deleted_at IS NULL, '', ' (removed)') AS panel_name, b.row FROM best b
       JOIN conversations c ON c.id = b.conv_id JOIN panels p ON p.id = c.panel_id
       WHERE b.rn = 1${filters}
       ORDER BY b.top / (1.0 + MAX(0, ? - c.updated_at) / ${HALF_LIFE_MS}.0) LIMIT ${LIMIT}`).all(match, ...params, now);

  // a snippet costs far more than a rank, so only the rows shown get one
  const snippet = db.query<{ snip: string }, [string, number]>(
    `SELECT snippet(search_index, 2, '${OPEN}', '${CLOSE}', '…', 16) AS snip FROM search_index WHERE search_index MATCH ? AND rowid = ?`);
  return rows.map((r) => ({ conversation: getConversation(db, r.id)!, panelName: r.panel_name, snippet: r.row === undefined ? "" : toSnippet(snippet.get(match!, r.row)?.snip ?? "") }));
}
