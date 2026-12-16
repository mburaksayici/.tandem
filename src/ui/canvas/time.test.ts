import { expect, test } from "bun:test";
import { ago } from "./time";

const now = Date.UTC(2026, 11, 16, 12);
test("under a minute is now", () => expect(ago(now - 59_000, now)).toBe("now"));
test("minutes, hours and days", () => {
  expect(ago(now - 5 * 60_000, now)).toBe("5m");
  expect(ago(now - 3 * 3_600_000, now)).toBe("3h");
  expect(ago(now - 2 * 86_400_000, now)).toBe("2d");
});
test("a week or more is a date", () => expect(ago(now - 8 * 86_400_000, now)).toMatch(/Dec/));
