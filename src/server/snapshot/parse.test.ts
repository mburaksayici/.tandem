import { expect, test } from "bun:test";
import { parseNameStatus, parseNumstat, toChangedFiles } from "./parse";

test("name-status reads add, modify, delete and type change", () => {
  expect(parseNameStatus("A\0new.ts\0M\0a b.ts\0D\0old.ts\0T\0link\0")).toEqual([
    { status: "A", path: "new.ts" },
    { status: "M", path: "a b.ts" },
    { status: "D", path: "old.ts" },
    { status: "M", path: "link" },
  ]);
});

test("name-status reads a rename with its score and both paths", () => {
  expect(parseNameStatus("R087\0src/old.ts\0src/new.ts\0")).toEqual([{ status: "R", path: "src/new.ts", oldPath: "src/old.ts" }]);
});

test("name-status treats a copy as an added file", () => {
  expect(parseNameStatus("C100\0a.ts\0b.ts\0")).toEqual([{ status: "A", path: "b.ts" }]);
});

test("numstat counts a binary file as 0/0", () => {
  expect(parseNumstat("-\t-\timg.png\0")).toEqual([{ path: "img.png", added: 0, removed: 0, binary: true }]);
});

test("numstat keeps the new path of a rename", () => {
  expect(parseNumstat("2\t1\t\0old.ts\0new.ts\0" + "5\t0\tx.ts\0")).toEqual([
    { path: "new.ts", added: 2, removed: 1, binary: false },
    { path: "x.ts", added: 5, removed: 0, binary: false },
  ]);
});

test("empty output parses to nothing", () => {
  expect(parseNameStatus("")).toEqual([]);
  expect(parseNumstat("")).toEqual([]);
});

test("toChangedFiles joins status and counts by path", () => {
  const files = toChangedFiles("f1", "R090\0a.ts\0b.ts\0D\0c.ts\0", "1\t1\t\0a.ts\0b.ts\0" + "0\t4\tc.ts\0");
  expect(files).toEqual([
    { folderId: "f1", path: "b.ts", oldPath: "a.ts", status: "R", added: 1, removed: 1, binary: false },
    { folderId: "f1", path: "c.ts", status: "D", added: 0, removed: 4, binary: false },
  ]);
});
