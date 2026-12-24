import { expect, test } from "bun:test";

(globalThis as { window?: unknown }).window ??= {}; // lib/api reads the shell's port from it
const { tidyShown } = await import("./Features");

test("tidy packs what is on show, newest first, and keeps hidden cards clear of it", () => {
  const card = (id: string, updatedAt: number, featureId: string | null = null) => ({ id, updatedAt, featureId, x: 7, y: 7 });
  const convs = [card("old", 1, "g"), card("a", 3, "g"), card("b", 5), card("c", 2)];
  const at = new Map(tidyShown(convs, new Set(["a", "b", "c"]), 200, 1.6).map((c) => [c.id, c]));
  expect(at.size).toBe(4);
  expect([at.get("b")!.x, at.get("b")!.y]).toEqual([0, 0]); // the newest leads
  expect(at.get("c")!.x).toBeGreaterThan(0); // its block's next card, not a pile
  expect(at.get("old")!.y).toBeGreaterThan(Math.max(...["a", "b", "c"].map((id) => at.get(id)!.y)) + 200);
});
