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

/** Pure: the text of a nested object field, or null. */
export const name = (o: unknown, field = "name"): string | null => {
  const v = (o as Record<string, unknown> | null | undefined)?.[field];
  return typeof v === "string" && v ? v : null;
};
