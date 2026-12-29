import { expect, test } from "bun:test";
import { arrange, gridSlots, inside, viewAt } from "./lasso";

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

test("arrange puts the newest block top-left, its newest card first, and wraps rows", () => {
  const cell = { w: 100, h: 50, gap: 10, side: 20, top: 40, between: 30 };
  const at = arrange([{ ids: ["a", "b", "c"], boxed: true }, { ids: ["d"], boxed: false }, { ids: ["e"], boxed: true }], cell, 2);
  expect(at.get("a")).toEqual({ x: 20, y: 40 }); // inside the frame
  expect(at.get("b")).toEqual({ x: 130, y: 40 });
  expect(at.get("c")).toEqual({ x: 20, y: 100 });
  expect(at.get("d")).toEqual({ x: 280, y: 0 }); // the frame is 250 wide, then the gap
  expect(at.get("e")!.y).toBeGreaterThan(100); // no room left on the first row
});

test("a view that cannot show every card centres on the one that matters, and stops at the outer cards", () => {
  const all = { x: 0, y: 0, width: 4000, height: 300 }, view = { width: 1000, height: 600 }, pad = { top: 0, right: 50, bottom: 0, left: 50 };
  expect(viewAt(all, { x: 2000, y: 100 }, view, 1, pad)).toEqual({ x: -1500, y: 0, zoom: 1 }); // the card is mid-screen; all rows fit, so from the top
  expect(viewAt(all, { x: 100, y: 100 }, view, 1, pad).x).toBe(50);
  expect(viewAt(all, { x: 3900, y: 100 }, view, 1, pad).x).toBe(-3050);
});
