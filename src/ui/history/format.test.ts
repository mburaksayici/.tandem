import { expect, test } from "bun:test";
import { ageLabel, snippetParts } from "./format";

test("snippet splits into plain and marked runs, decoding escaped text", () => {
  expect(snippetParts("a &#60;b&#62; <mark>stripe</mark> c")).toEqual([
    { text: "a <b> ", hit: false }, { text: "stripe", hit: true }, { text: " c", hit: false },
  ]);
});

test("an unbalanced mark stays plain text", () => {
  expect(snippetParts("x <mark>y")).toEqual([{ text: "x <mark>y", hit: false }]);
});

test("age reads like a person would say it", () => {
  const now = Date.UTC(2026, 11, 16);
  expect(ageLabel(now - 30_000, now)).toBe("just now");
  expect(ageLabel(now - 864e5, now)).toBe("yesterday");
  expect(ageLabel(now - 23 * 36e5, now)).toBe("yesterday");
  expect(ageLabel(now - 150 * 864e5, now)).toBe("5 months ago");
});
