import { expect, test } from "bun:test";
import { gridSlots, inside } from "./lasso";

const triangle = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }];

test("inside tells the interior of a loop from the outside", () => {
  expect(inside(triangle, { x: 2, y: 2 })).toBe(true);
  expect(inside(triangle, { x: 8, y: 8 })).toBe(false);
  expect(inside(triangle, { x: -1, y: 5 })).toBe(false);
});

test("gridSlots lays n members out roughly square", () => {
  const s = gridSlots(5, { x: 100, y: 50 }, 360, 200, 40);
  expect(s).toHaveLength(5);
  expect(s[0]).toEqual({ x: 100, y: 50 });
  expect(s[3]).toEqual({ x: 100, y: 290 }); // 3 columns: the 4th starts row 2
});
