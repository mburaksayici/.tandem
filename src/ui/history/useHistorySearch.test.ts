import { expect, test } from "bun:test";

(globalThis as { window?: unknown }).window ??= {}; // lib/api reads the shell's port from it
const { longEnough } = await import("./useHistorySearch");

test("search starts at three letters over all words, two where scripts write words that short", () => {
  expect(["a", "ab", "a b", "--a--", ""].map(longEnough)).toEqual([false, false, false, false, false]);
  expect(["abc", "fix ui", "ab 1", "検索", "검색"].map(longEnough)).toEqual([true, true, true, true, true]);
});
