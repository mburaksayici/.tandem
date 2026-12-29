/** Compact age for cards: "now", "5m", "3h", "2d", then a short date. */
export function ago(ts: number, now = Date.now()): string {
  const min = Math.floor((now - ts) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 24 * 60) return `${Math.floor(min / 60)}h`;
  if (min < 7 * 24 * 60) return `${Math.floor(min / 1440)}d`;
  return new Date(ts).toLocaleDateString("en", { month: "short", day: "numeric" });
}

/** The same age inside a sentence: "just now", "5m ago", "Dec 3". */
export function since(ts: number, now = Date.now()): string {
  const age = ago(ts, now);
  return age === "now" ? "just now" : /^\d/.test(age) ? `${age} ago` : age;
}

/** The cards to light up: everything active in the last 10 minutes, else the 5 most recent. */
export function latest(convs: { id: string; updatedAt: number }[], now = Date.now()): Set<string> {
  const fresh = convs.filter((c) => now - c.updatedAt < 10 * 60_000);
  return new Set((fresh.length ? fresh : [...convs].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5)).map((c) => c.id));
}
