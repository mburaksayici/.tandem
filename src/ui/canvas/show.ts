// The canvas "Show" filter: hides old cards from view only; nothing is closed or moved.
// Each kind keeps its own number, so going back to All and out again finds yours.
export const KINDS = ["all", "days", "latest", "group"] as const;
export type ShowKind = (typeof KINDS)[number];
export type Show = { kind: ShowKind; days: number; latest: number; group: number };
export const DEFAULT_SHOW: Show = { kind: "all", days: 5, latest: 10, group: 3 };
export const SHOW_MAX = 999;

const DAY = 86_400_000;
const fit = (n: unknown, d: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(SHOW_MAX, Math.max(1, Math.round(n))) : d);

/** Saved value to a Show: today's JSON, the first version's "5d" / "10", or anything else as the default. */
export function parseShow(s: string | null): Show {
  if (s === "5d") return { ...DEFAULT_SHOW, kind: "days" };
  if (s === "10") return { ...DEFAULT_SHOW, kind: "group", group: 10 };
  try {
    const o = JSON.parse(s ?? "") as Partial<Show>;
    return { kind: KINDS.includes(o.kind as ShowKind) ? o.kind! : "all", days: fit(o.days, 5), latest: fit(o.latest, 10), group: fit(o.group, 3) };
  } catch { return DEFAULT_SHOW; }
}

/** What the head's button says. */
export const showLabel = (s: Show) =>
  s.kind === "all" ? "All" : s.kind === "days" ? `Last ${s.days} day${s.days === 1 ? "" : "s"}` : s.kind === "latest" ? `Latest ${s.latest}` : `${s.group} per group`;

/** The cards on show. "group": the newest n of each group; loose cards count as one group. */
export function shown<C extends { id: string; featureId?: string | null; updatedAt: number }>(convs: C[], s: Show, now: number): C[] {
  if (s.kind === "all") return convs;
  if (s.kind === "days") return convs.filter((c) => now - c.updatedAt <= s.days * DAY);
  const newest = [...convs].sort((a, b) => b.updatedAt - a.updatedAt);
  const seen = new Map<string, number>();
  const keep = new Set((s.kind === "latest" ? newest.slice(0, s.latest) : newest.filter((c) => {
    const n = seen.get(c.featureId ?? "") ?? 0;
    seen.set(c.featureId ?? "", n + 1);
    return n < s.group;
  })).map((c) => c.id));
  return convs.filter((c) => keep.has(c.id));
}
