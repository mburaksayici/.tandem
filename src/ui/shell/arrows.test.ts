import { expect, test } from "bun:test";
import { nearest } from "./arrows";

const r = (left: number, top: number) => ({ left, top, width: 100, height: 100 });

test("arrows pick the closest rect that way, preferring the same row or column", () => {
  const grid = [r(0, 0), r(200, 0), r(400, 0), r(0, 200), r(200, 200)];
  expect(nearest(r(0, 0), grid, "ArrowRight")).toBe(1);
  expect(nearest(r(200, 0), grid, "ArrowDown")).toBe(4);
  expect(nearest(r(400, 0), grid, "ArrowLeft")).toBe(1);
  expect(nearest(r(0, 200), grid, "ArrowUp")).toBe(0);
});

test("nothing that way is -1, so the caller can leave for the sidebar", () => {
  expect(nearest(r(0, 0), [r(200, 0), r(0, 200)], "ArrowLeft")).toBe(-1);
  expect(nearest(r(0, 0), [r(200, 0)], "ArrowUp")).toBe(-1);
});

test("a wide row below counts as straight down, however far its centre lies sideways", () => {
  const button = r(0, 0), row = { left: 0, top: 200, width: 1000, height: 50 }, beside = r(300, 150);
  expect(nearest(button, [row, beside], "ArrowDown")).toBe(0);
});

test("a small button under a full-width item is not to its left", () => {
  expect(nearest({ left: 0, top: 0, width: 200, height: 40 }, [{ left: 10, top: 300, width: 30, height: 30 }], "ArrowLeft")).toBe(-1);
});
