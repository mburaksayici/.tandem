import { httpJson } from "../forges/types";

export { httpJson };

/** Pure: a bare host to a base URL. Plain http only for machines on the local network (the key travels in a header). */
export function baseUrl(host: string): string {
  const name = host.replace(/:\d+$/, "");
  const local = /^(localhost|(10|127)\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(name) || /\.(local|internal|lan)$/.test(name);
  return `${local ? "http" : "https"}://${host}`;
}

export const basic = (user: string, secret: string) => `Basic ${Buffer.from(`${user}:${secret}`).toString("base64")}`;

/** Pure: a date-only "2025-03-01" to UTC midnight ms; null for anything else. */
export const dayMs = (d: unknown): number | null => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? Date.parse(`${d.slice(0, 10)}T00:00:00Z`) : null);

/** Pure: a timestamp string (ISO, or Jira's "+0000") to ms; 0 when missing. */
export function timeMs(t: unknown): number {
  if (typeof t !== "string") return 0;
  const ms = Date.parse(t.replace(/([+-]\d\d)(\d\d)$/, "$1:$2"));
  return Number.isNaN(ms) ? 0 : ms;
}

/** Only http(s) links may reach the UI. */
export const safeUrl = (u: unknown): string => (typeof u === "string" && /^https?:\/\//i.test(u) ? u : "");

const MAX_BODY = 8000; // every task travels in each tracker update: a novel-length description is clipped

/** Pure: a task body to trimmed text, clipped; null when empty. */
export const body = (v: unknown): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  return !t ? null : t.length > MAX_BODY ? `${t.slice(0, MAX_BODY)}…` : t;
};

/** Pure: an Atlassian Document (Jira Cloud's rich text) to plain text, one line per block. */
export function adfText(node: unknown): string {
  const n = node as { type?: string; text?: string; content?: unknown[] } | null;
  if (!n || typeof n !== "object") return "";
  if (n.type === "text") return n.text ?? "";
  if (n.type === "hardBreak") return "\n";
  const inner = (n.content ?? []).map(adfText).join("");
  return /^(paragraph|heading|listItem|codeBlock|blockquote|rule|tableRow)$/.test(n.type ?? "") ? `${n.type === "listItem" ? "- " : ""}${inner.trim()}\n` : inner;
}

/** Pure: the text of a nested object field, or null. */
export const name = (o: unknown, field = "name"): string | null => {
  const v = (o as Record<string, unknown> | null | undefined)?.[field];
  return typeof v === "string" && v ? v : null;
};
