import { expect, test } from "bun:test";
import { beyond, nearest } from "./arrows";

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

test("a control in the same row beats a wide box a pixel above it", () => {
  const pick = { left: 1174, top: 852, width: 115, height: 30 }, box = { left: 1077, top: 815, width: 346, height: 36 }, mic = { left: 1297, top: 851, width: 32, height: 32 };
  expect(nearest(pick, [box, mic], "ArrowRight")).toBe(1);
});

test("a small button under a full-width item is not to its left", () => {
  expect(nearest({ left: 0, top: 0, width: 200, height: 40 }, [{ left: 10, top: 300, width: 30, height: 30 }], "ArrowLeft")).toBe(-1);
});

test("regions meet only at their seams: up and down never cross between the sidebar and the page", () => {
  expect(beyond("page", "ArrowLeft")).toBe("sidebar");
  expect(beyond("topbar", "ArrowLeft")).toBe("sidebar");
  expect(beyond("sidebar", "ArrowRight")).toBe("page");
  expect(beyond("page", "ArrowUp")).toBe("topbar");
  expect(beyond("sidebar", "ArrowUp")).toBe("topbar");
  expect(beyond("topbar", "ArrowDown")).toBe("below");
  expect(beyond("page", "ArrowDown")).toBeNull();
  expect(beyond("sidebar", "ArrowDown")).toBeNull();
  expect(beyond("page", "ArrowRight")).toBeNull();
  expect(beyond("sidebar", "ArrowLeft")).toBeNull();
});
