import { expect, test } from "bun:test";
import type { Conversation } from "@shared/types";
import { pickPanes } from "./model";

const conv = (id: string, createdAt: number, more: Partial<Conversation> = {}) =>
  ({ id, panelId: "p1", featureId: null, createdAt, updatedAt: createdAt, ...more }) as Conversation;
const ids = (cs: Conversation[]) => cs.map((c) => c.id);

const convs = [conv("a", 1), conv("b", 2, { panelId: "p2" }), conv("c", 3, { featureId: "f1" }), conv("d", 4)];

test("keeps the most recent, drawn oldest-first", () => {
  expect(ids(pickPanes(convs, { scope: "all", rank: {}, hidden: new Set(), max: 2 }))).toEqual(["c", "d"]);
});

test("an alert brings an older conversation back in, even after it was hidden and unhidden", () => {
  expect(ids(pickPanes(convs, { scope: "all", rank: { a: 99 }, hidden: new Set(["d"]), max: 2 }))).toEqual(["a", "c"]);
});

test("filters by panel or group", () => {
  expect(ids(pickPanes(convs, { scope: "panel:p1", rank: {}, hidden: new Set(), max: 5 }))).toEqual(["a", "c", "d"]);
  expect(ids(pickPanes(convs, { scope: "feature:f1", rank: {}, hidden: new Set(), max: 5 }))).toEqual(["c"]);
});
