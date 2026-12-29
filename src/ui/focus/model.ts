import type { Conversation } from "@shared/types";

/** Which conversations Focus draws from: every project, one panel, or one lassoed group. */
export type Scope = "all" | `panel:${string}` | `feature:${string}`;

export type Grid = { cols: number; rows: number };
export const GRID_MAX = 8;

/** Until the user picks a layout: one row of panes wide enough to read (400px is about 45 characters), five at most. */
export const autoGrid = (width: number): Grid => ({ cols: Math.min(5, Math.max(1, Math.floor(width / 400))), rows: 1 });

/** The layout the user picked: "3x2" (columns x rows), or the old plain pane count. Null when they never did. */
export function parseGrid(s: string | null): Grid | null {
  const m = /^(\d+)(?:x(\d+))?$/.exec(s ?? "");
  const fit = (n: number) => Math.min(GRID_MAX, Math.max(1, n));
  return m ? { cols: fit(+m[1]!), rows: fit(+(m[2] ?? 1)) } : null;
}

/**
 * Arrow travel in a row-major grid `cols` wide with `count` panes. Left or right past the row's edge turns
 * the page (`turn` -1 or 1) and lands on the same row's far side; up and down stop at edges.
 */
export function move(i: number, key: string, cols: number, count: number): { i: number; turn: -1 | 0 | 1 } {
  const row = i - (i % cols);
  if (key === "ArrowLeft") return i % cols ? { i: i - 1, turn: 0 } : { i: row + cols - 1, turn: -1 };
  if (key === "ArrowRight") return i % cols < cols - 1 && i + 1 < count ? { i: i + 1, turn: 0 } : { i: row, turn: 1 };
  const next = { ArrowUp: i - cols, ArrowDown: i + cols }[key];
  return { i: next !== undefined && next >= 0 && next < count ? next : i, turn: 0 };
}

const inScope = (c: Conversation, scope: Scope) =>
  scope === "all" || (scope.startsWith("panel:") ? c.panelId === scope.slice(6) : c.featureId === scope.slice(8));

/**
 * The panes to show: page `page` (0 is the newest) of `max` at a time, in scope and not hidden, latest first.
 * `talking`, the conversation the user last talked in, is always first: nothing that happens elsewhere moves it.
 * `elsewhere` holds the conversations on the other pages.
 * `rank` is the activity time each pane is ordered by, frozen so panes stay put while you work; unranked ones use `updatedAt`.
 */
export function pickPanes(convs: Conversation[], o: { scope: Scope; rank: Record<string, number>; hidden: Set<string>; max: number; page?: number; talking?: string | null }) {
  const at = (c: Conversation) => c.id === o.talking ? Infinity : o.rank[c.id] ?? c.updatedAt;
  const all = convs.filter((c) => inScope(c, o.scope) && !o.hidden.has(c.id)).sort((a, b) => at(b) - at(a));
  const pages = Math.max(1, Math.ceil(all.length / o.max));
  const page = Math.min(o.page ?? 0, pages - 1);
  const panes = all.slice(page * o.max, (page + 1) * o.max);
  return { panes, elsewhere: all.filter((c) => !panes.includes(c)), page, pages };
}
