import { expect, test } from "bun:test";
import type { TimelineEntry } from "@shared/types";
import { axisTicks, cardSize, DAY, layoutTimeline, OTHER_LANE, sameConversationLinks } from "./layout";

const T0 = new Date(2026, 5, 1).getTime();
const e = (id: string, day: number, folderIds: string[], convId: string | null = id): TimelineEntry =>
  ({ id, panelId: "p", convId, ts: T0 + day * DAY, title: id, paragraph: "", folderIds, commits: [] });

test("x follows time and each entry sits in the lowest lane it touches", () => {
  const { placed, lanes } = layoutTimeline([e("a", 10, ["b", "gone", "a"])], ["a", "b"], 5, T0);
  expect(placed[0]).toMatchObject({ x: 50, lane: "b", lanes: ["a", "b"] });
  expect(lanes.map((l) => l.id)).toEqual(["a", "b"]);
});

test("cards that would overlap in a lane stack onto the next track; a free track is reused", () => {
  const w = cardSize(5).w; // 248px = ~50 days at 5px/day
  const { placed, lanes } = layoutTimeline([e("a", 0, ["f"]), e("b", 10, ["f"]), e("c", 60, ["f"])], ["f"], 5, T0);
  expect(placed.map((p) => p.track)).toEqual([0, 1, 0]);
  expect(placed[2]!.cardX).toBeGreaterThanOrEqual(placed[0]!.cardX + w);
  expect(lanes[0]!.tracks).toBe(2);
});

test("lanes stack vertically and a taller lane pushes the next one down", () => {
  const { lanes, height } = layoutTimeline([e("a", 0, ["f"]), e("b", 1, ["f"])], ["f", "g"], 5, T0);
  expect(lanes[1]!.top).toBe(lanes[0]!.height);
  expect(lanes[0]!.height).toBeGreaterThan(lanes[1]!.height);
  expect(height).toBe(lanes[0]!.height + lanes[1]!.height);
});

test("cards never overlap within a lane", () => {
  const entries = Array.from({ length: 30 }, (_, i) => e(`e${i}`, (i * 7) % 40, ["f"]));
  const { placed } = layoutTimeline(entries, ["f"], 20, T0);
  const { w, h } = cardSize(20);
  for (const a of placed) for (const b of placed) {
    if (a === b) continue;
    const overlap = a.cardX < b.cardX + w && b.cardX < a.cardX + w && a.cardY < b.cardY + h && b.cardY < a.cardY + h;
    expect(overlap).toBe(false);
  }
});

test("an entry whose folders were all removed goes to an extra lane", () => {
  const { placed, lanes } = layoutTimeline([e("a", 0, ["gone"])], ["f"], 5, T0);
  expect(placed[0]!.lane).toBe(OTHER_LANE);
  expect(lanes.map((l) => l.id)).toEqual(["f", OTHER_LANE]);
});

test("consecutive entries of one conversation are linked in time order", () => {
  const { placed } = layoutTimeline([e("b", 5, ["f"], "c1"), e("x", 3, ["f"], "c2"), e("a", 1, ["f"], "c1"), e("c", 9, ["f"], "c1")], ["f"], 5, T0);
  expect(sameConversationLinks(placed).map(([a, b]) => `${a.entry.id}>${b.entry.id}`)).toEqual(["a>b", "b>c"]);
});

test("axis ticks: months when zoomed out, then Mondays, then every day", () => {
  const months = axisTicks(T0, T0 + 90 * DAY, 3);
  expect(months.map((t) => t.label)).toEqual(["Jun", "Jul", "Aug"]);
  const weeks = axisTicks(T0, T0 + 20 * DAY, 20);
  expect(weeks.filter((t) => !t.major).every((t) => new Date(t.ts).getDay() === 1)).toBe(true);
  expect(axisTicks(T0, T0 + 6.5 * DAY, 60).map((t) => t.label)).toEqual(["Jun 2026", "3", "4", "5", "6", "7"]); // the 2nd would crowd the month
});

test("a week tick right after a month tick is dropped so labels never overlap", () => {
  const ticks = axisTicks(new Date(2026, 9, 20).getTime(), new Date(2026, 10, 20).getTime(), 20); // Mon Nov 2 is 1 day after Nov 1
  expect(ticks.some((t) => !t.major && new Date(t.ts).getMonth() === 10 && new Date(t.ts).getDate() === 2)).toBe(false);
  expect(ticks.some((t) => !t.major && new Date(t.ts).getDate() === 9)).toBe(true);
});
