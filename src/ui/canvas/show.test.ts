import { expect, test } from "bun:test";
import { shown } from "./show";

const DAY = 86_400_000, now = 100 * DAY;
const conv = (id: string, daysAgo: number, featureId: string | null = null) => ({ id, featureId, updatedAt: now - daysAgo * DAY });

test("5 days hides what has been quiet longer", () => {
  expect(shown([conv("a", 1), conv("b", 5), conv("c", 6)], "5d", now).map((c) => c.id)).toEqual(["a", "b"]);
});

test("10 per group keeps each group's newest 10; loose cards are one group", () => {
  const g = Array.from({ length: 12 }, (_, i) => conv(`g${i}`, i, "f1"));
  const loose = Array.from({ length: 11 }, (_, i) => conv(`l${i}`, i));
  const out = shown([...g, ...loose], "10", now).map((c) => c.id);
  expect(out).toHaveLength(20);
  expect(out).not.toContain("g10");
  expect(out).not.toContain("l10");
});

test("all keeps everything", () => {
  const all = [conv("a", 400)];
  expect(shown(all, "all", now)).toBe(all);
});
