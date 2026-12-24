// The canvas "Show" filter: hides old cards from view only; nothing is closed or moved.
export const SHOWS = [
  { id: "all", label: "All conversations", short: "Show" },
  { id: "5d", label: "Active in the last 5 days", short: "Last 5 days" },
  { id: "10", label: "Latest 10 per group", short: "10 per group" },
] as const;
export type Show = (typeof SHOWS)[number]["id"];

const DAY = 86_400_000;

/** The cards on show. "10": the newest 10 of each group; loose cards count as one group. */
export function shown<C extends { id: string; featureId?: string | null; updatedAt: number }>(convs: C[], show: Show, now: number): C[] {
  if (show === "5d") return convs.filter((c) => now - c.updatedAt <= 5 * DAY);
  if (show === "all") return convs;
  const seen = new Map<string, number>();
  const keep = new Set([...convs].sort((a, b) => b.updatedAt - a.updatedAt).filter((c) => {
    const n = seen.get(c.featureId ?? "") ?? 0;
    seen.set(c.featureId ?? "", n + 1);
    return n < 10;
  }).map((c) => c.id));
  return convs.filter((c) => keep.has(c.id));
}
