import { expect, test } from "bun:test";
import type { Conversation } from "@shared/types";
import { autoGrid, move, parseGrid, pickPanes } from "./model";

const conv = (id: string, createdAt: number, more: Partial<Conversation> = {}) =>
  ({ id, panelId: "p1", featureId: null, createdAt, updatedAt: createdAt, ...more }) as Conversation;
const ids = (cs: Conversation[]) => cs.map((c) => c.id);

const convs = [conv("a", 1), conv("b", 2, { panelId: "p2" }), conv("c", 3, { featureId: "f1" }), conv("d", 4)];

test("keeps the most recent, latest first", () => {
  expect(ids(pickPanes(convs, { scope: "all", rank: {}, hidden: new Set(), max: 2 }).panes)).toEqual(["d", "c"]);
  expect(ids(pickPanes([...convs, conv("e", 0, { updatedAt: 9 })], { scope: "all", rank: {}, hidden: new Set(), max: 2 }).panes)).toEqual(["e", "d"]);
});

test("a frozen rank keeps a pane in place after it updates", () => {
  expect(ids(pickPanes([...convs, conv("e", 0, { updatedAt: 9 })], { scope: "all", rank: { e: 0, d: 4 }, hidden: new Set(), max: 2 }).panes)).toEqual(["d", "c"]);
});

test("an alert brings an older conversation back in, even after it was hidden and unhidden", () => {
  expect(ids(pickPanes(convs, { scope: "all", rank: { a: 99 }, hidden: new Set(["d"]), max: 2 }).panes)).toEqual(["a", "c"]);
});

test("the conversation being talked in stays first when another comes back or starts", () => {
  const o = { scope: "all" as const, rank: { a: 99, d: 98, b: 50 }, hidden: new Set<string>(), talking: "b" };
  expect(ids(pickPanes(convs, { ...o, max: 2 }).panes)).toEqual(["b", "a"]);
  expect(ids(pickPanes(convs, { ...o, max: 1 }).panes)).toEqual(["b"]);
});

test("filters by panel or group", () => {
  expect(ids(pickPanes(convs, { scope: "panel:p1", rank: {}, hidden: new Set(), max: 5 }).panes)).toEqual(["d", "c", "a"]);
  expect(ids(pickPanes(convs, { scope: "feature:f1", rank: {}, hidden: new Set(), max: 5 }).panes)).toEqual(["c"]);
});

test("saved layouts parse and clamp; without one the panes are wide enough to read", () => {
  expect(parseGrid("3x2")).toEqual({ cols: 3, rows: 2 });
  expect(parseGrid("4")).toEqual({ cols: 4, rows: 1 });
  expect(parseGrid("20x0")).toEqual({ cols: 8, rows: 1 });
  expect(parseGrid("junk")).toBeNull();
  expect([300, 1240, 1390, 4000].map((w) => autoGrid(w).cols)).toEqual([1, 3, 3, 5]);
});

test("arrows travel the grid; up and down stop at edges and empty cells", () => {
  expect(move(0, "ArrowRight", 2, 3)).toEqual({ i: 1, turn: 0 });
  expect(move(1, "ArrowDown", 2, 3)).toEqual({ i: 1, turn: 0 }); // cell 3 is empty
  expect(move(0, "ArrowDown", 2, 3)).toEqual({ i: 2, turn: 0 });
  expect(move(2, "ArrowUp", 2, 3)).toEqual({ i: 0, turn: 0 });
});

test("left or right past a row's edge turns the page, landing on the same row", () => {
  expect(move(1, "ArrowRight", 2, 4)).toEqual({ i: 0, turn: 1 });
  expect(move(2, "ArrowRight", 2, 3)).toEqual({ i: 2, turn: 1 }); // cell 3 is empty
  expect(move(2, "ArrowLeft", 2, 4)).toEqual({ i: 3, turn: -1 });
  expect(move(0, "ArrowRight", 1, 1)).toEqual({ i: 0, turn: 1 }); // 1x1: every arrow is a new conversation
});

test("pages step through older conversations and clamp", () => {
  const o = { scope: "all" as const, rank: {}, hidden: new Set<string>(), max: 3 };
  expect(pickPanes(convs, { ...o, page: 1 })).toMatchObject({ page: 1, pages: 2 });
  expect(ids(pickPanes(convs, { ...o, page: 1 }).panes)).toEqual(["a"]);
  expect(pickPanes(convs, { ...o, page: 9 }).page).toBe(1);
});
