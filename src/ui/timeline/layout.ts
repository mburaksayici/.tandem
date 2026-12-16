// Pure layout of the git-graph timeline: lanes, x from time, collision stacking within a lane, axis ticks.
import type { Id, Ms, TimelineEntry } from "@shared/types";

export const DAY = 864e5;
export const OTHER_LANE = "other"; // entries whose folders are all gone from the panel

export interface CardSize { w: number; h: number }
/** Compact cards (title + meta) when zoomed out, full ones (with the paragraph) from this scale up. */
export const FULL_FROM_PX_PER_DAY = 14;
export const cardSize = (pxPerDay: number): CardSize => (pxPerDay < FULL_FROM_PX_PER_DAY ? { w: 260, h: 98 } : { w: 340, h: 156 });

/** Vertical rhythm of a lane: the branch rail near its top, then rows ("tracks") of cards under it. */
export const LANE = { rail: 36, firstTrack: 58, gap: 12, bottom: 24, cardLead: 14 } as const;

export interface LaneBox { id: Id; top: number; height: number; railY: number; tracks: number }
export interface Placed {
  entry: TimelineEntry;
  lane: Id; // the lane the card sits in: the lowest one it touches
  lanes: Id[]; // every lane it touches, in lane order (more than one = a merge node)
  x: number; // the dot, in px from `origin`
  cardX: number;
  cardY: number;
  track: number;
}
export interface Layout { lanes: LaneBox[]; placed: Placed[]; height: number; origin: Ms }

/**
 * Lanes in `laneIds` order (plus OTHER_LANE if needed). Each entry sits in the lowest lane it touches;
 * its card takes the lowest track of that lane that is free at its x, so cards never overlap.
 */
export function layoutTimeline(entries: TimelineEntry[], laneIds: Id[], pxPerDay: number, origin: Ms): Layout {
  const size = cardSize(pxPerDay);
  const order = new Map(laneIds.map((id, i) => [id, i]));
  const sorted = [...entries].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
  const trackEnds = new Map<Id, number[]>(); // lane -> right edge of the last card on each track
  const rows = sorted.map((entry) => {
    const known = entry.folderIds.filter((id) => order.has(id)).sort((a, b) => order.get(a)! - order.get(b)!);
    const lanes = known.length ? known : [OTHER_LANE];
    const home = lanes.at(-1)!; // the lowest lane: merge lines from the lanes above come down into the card's dot
    const x = ((entry.ts - origin) / DAY) * pxPerDay;
    const cardX = x - LANE.cardLead;
    const ends = trackEnds.get(home) ?? [];
    let track = ends.findIndex((end) => end + LANE.gap <= cardX);
    if (track < 0) track = ends.length;
    ends[track] = cardX + size.w;
    trackEnds.set(home, ends);
    return { entry, lane: home, lanes, x, cardX, track };
  });

  const ids = rows.some((r) => r.lane === OTHER_LANE || r.lanes.includes(OTHER_LANE)) ? [...laneIds, OTHER_LANE] : laneIds;
  let top = 0;
  const lanes = ids.map((id) => {
    const tracks = Math.max(1, trackEnds.get(id)?.length ?? 0);
    const box = { id, top, height: LANE.firstTrack + tracks * (size.h + LANE.gap) - LANE.gap + LANE.bottom, railY: top + LANE.rail, tracks };
    top += box.height;
    return box;
  });
  const byId = new Map(lanes.map((l) => [l.id, l]));
  const placed = rows.map((r) => ({ ...r, cardY: byId.get(r.lane)!.top + LANE.firstTrack + r.track * (size.h + LANE.gap) }));
  return { lanes, placed, height: top, origin };
}

/** Pairs of consecutive entries from the same conversation (drawn as a dashed edge). */
export function sameConversationLinks(placed: Placed[]): [Placed, Placed][] {
  const last = new Map<Id, Placed>();
  const links: [Placed, Placed][] = [];
  for (const p of [...placed].sort((a, b) => a.entry.ts - b.entry.ts)) {
    const id = p.entry.convId;
    if (!id) continue;
    const prev = last.get(id);
    if (prev) links.push([prev, p]);
    last.set(id, p);
  }
  return links;
}

export type Scale = "months" | "weeks" | "days";
export const scaleOf = (pxPerDay: number): Scale => (pxPerDay < 10 ? "months" : pxPerDay < 40 ? "weeks" : "days");

export interface Tick { ts: Ms; label: string; major: boolean }

const startOfDay = (ts: Ms) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d; };

/** Axis ticks between `from` and `to` (local time). Months are major; weeks or days are minor, by zoom. */
export function axisTicks(from: Ms, to: Ms, pxPerDay: number): Tick[] {
  const scale = scaleOf(pxPerDay);
  const ticks: Tick[] = [];
  const d = startOfDay(from);
  d.setDate(1);
  for (const m = new Date(d); m.getTime() <= to; m.setMonth(m.getMonth() + 1)) {
    const label = m.toLocaleDateString("en", m.getMonth() === 0 || scale !== "months" ? { month: "short", year: "numeric" } : { month: "short" });
    if (m.getTime() >= from) ticks.push({ ts: m.getTime(), label, major: true });
  }
  if (scale === "months") return ticks;
  const day = startOfDay(from);
  if (scale === "weeks") day.setDate(day.getDate() - ((day.getDay() + 6) % 7)); // back to Monday
  for (; day.getTime() <= to; day.setDate(day.getDate() + (scale === "weeks" ? 7 : 1))) {
    if (day.getTime() < from) continue;
    const label = scale === "weeks"
      ? day.toLocaleDateString("en", { month: "short", day: "numeric" })
      : pxPerDay < 90 ? String(day.getDate()) : `${day.toLocaleDateString("en", { weekday: "short" })} ${day.getDate()}`;
    ticks.push({ ts: day.getTime(), label, major: false });
  }
  // a minor label too close after a month label would print over it
  const months = ticks.filter((t) => t.major);
  return ticks.filter((t) => t.major || !months.some((m) => t.ts >= m.ts && ((t.ts - m.ts) / DAY) * pxPerDay < 90))
    .sort((a, b) => a.ts - b.ts);
}
