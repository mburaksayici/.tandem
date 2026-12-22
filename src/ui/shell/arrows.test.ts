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
