import { expect, test } from "bun:test";
import { diffHash, parseDiffHash } from "./route";

test("reads conversation and turn", () => {
  expect(parseDiffHash(diffHash("c-1", 3))).toEqual({ convId: "c-1", turn: 3 });
});

test("a missing or bad turn means the latest", () => {
  expect(parseDiffHash("#/diff/c-1")).toEqual({ convId: "c-1", turn: null });
  expect(parseDiffHash("#/diff/c-1/x")).toEqual({ convId: "c-1", turn: null });
});

test("no conversation, or another section, is no route", () => {
  expect(parseDiffHash("#/diff")).toBeNull();
  expect(parseDiffHash("#/canvas/c-1/2")).toBeNull();
  expect(parseDiffHash("")).toBeNull();
});

test("head and main are the uncommitted and branch comparisons", () => {
  expect(parseDiffHash("#/diff/c1/head")).toEqual({ convId: "c1", turn: 0 });
  expect(parseDiffHash("#/diff/c1/main")).toEqual({ convId: "c1", turn: -1 });
  expect(parseDiffHash("#/diff/c1/0")).toEqual({ convId: "c1", turn: null });
});

test("a diff link may pick a file", () => {
  expect(parseDiffHash(`${diffHash("c-1", 3)}/${encodeURIComponent("f1:src/a b.ts")}`)).toEqual({ convId: "c-1", turn: 3, file: "f1:src/a b.ts" });
});
