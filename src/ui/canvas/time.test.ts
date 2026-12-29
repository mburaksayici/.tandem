import { expect, test } from "bun:test";
import { ago, latest, since } from "./time";

const now = Date.UTC(2026, 11, 16, 12);
test("under a minute is now", () => expect(ago(now - 59_000, now)).toBe("now"));
test("minutes, hours and days", () => {
  expect(ago(now - 5 * 60_000, now)).toBe("5m");
  expect(ago(now - 3 * 3_600_000, now)).toBe("3h");
  expect(ago(now - 2 * 86_400_000, now)).toBe("2d");
});
test("a week or more is a date", () => expect(ago(now - 8 * 86_400_000, now)).toMatch(/Dec/));

test("in a sentence the age reads as English", () =>
  expect([0, 5 * 60_000, 8 * 86_400_000].map((d) => since(now - d, now))).toEqual(["just now", "5m ago", "Dec 8"]));

const at = (id: string, minAgo: number) => ({ id, updatedAt: now - minAgo * 60_000 });
test("latest: everything active in the last 10 minutes", () =>
  expect([...latest([at("a", 2), at("b", 9), at("c", 11), at("d", 60)], now)]).toEqual(["a", "b"]));
test("latest: the 5 most recent when nothing is that fresh", () =>
  expect([...latest(["f", "a", "b", "c", "d", "e"].map((id, i) => at(id, 20 + i)), now)].sort()).toEqual(["a", "b", "c", "d", "f"]));
