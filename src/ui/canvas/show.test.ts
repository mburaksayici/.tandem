import { expect, test } from "bun:test";
import { DEFAULT_SHOW, parseShow, shown, showLabel } from "./show";

const DAY = 86_400_000, now = 100 * DAY;
const conv = (id: string, daysAgo: number, featureId: string | null = null) => ({ id, featureId, updatedAt: now - daysAgo * DAY });
const ids = (cs: { id: string }[]) => cs.map((c) => c.id);

test("last n days hides what has been quiet longer", () => {
  expect(ids(shown([conv("a", 1), conv("b", 2), conv("c", 3)], { ...DEFAULT_SHOW, kind: "days", days: 2 }, now))).toEqual(["a", "b"]);
});

test("latest n keeps the newest n across every group", () => {
  const cs = [conv("old", 9, "f1"), conv("new", 1, "f2"), conv("mid", 5)];
  expect(ids(shown(cs, { ...DEFAULT_SHOW, kind: "latest", latest: 2 }, now))).toEqual(["new", "mid"]);
});

test("n per group keeps each group's newest n; loose cards are one group", () => {
  const g = Array.from({ length: 4 }, (_, i) => conv(`g${i}`, i, "f1"));
  const loose = Array.from({ length: 3 }, (_, i) => conv(`l${i}`, i));
  expect(ids(shown([...g, ...loose], { ...DEFAULT_SHOW, kind: "group", group: 2 }, now))).toEqual(["g0", "g1", "l0", "l1"]);
});

test("all keeps everything", () => {
  const all = [conv("a", 400)];
  expect(shown(all, DEFAULT_SHOW, now)).toBe(all);
});

test("parse: old values move over, numbers are kept in range, junk is the default", () => {
  expect(parseShow("5d")).toEqual({ ...DEFAULT_SHOW, kind: "days" });
  expect(parseShow("10")).toEqual({ ...DEFAULT_SHOW, kind: "group", group: 10 });
  expect(parseShow(JSON.stringify({ kind: "latest", days: 0, latest: 2.4, group: "x" }))).toEqual({ kind: "latest", days: 1, latest: 2, group: 3 });
  expect(parseShow("{nope")).toEqual(DEFAULT_SHOW);
  expect(parseShow(null)).toEqual(DEFAULT_SHOW);
});

test("labels", () => {
  expect(showLabel({ ...DEFAULT_SHOW, kind: "days", days: 1 })).toBe("Last 1 day");
  expect(showLabel({ ...DEFAULT_SHOW, kind: "group" })).toBe("3 per group");
});
