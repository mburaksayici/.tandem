import { expect, test } from "bun:test";
import type { ChangedFile, TurnDiff } from "@shared/types";
import { diffTarget, isSafeRelPath, panelOfWorkspace, workspaceJson, workspacePath } from "./uris";

const folder = { id: "f1", path: "/work/my api", name: "api" };
const diff: TurnDiff = { convId: "c", turn: 2, files: [], before: { f1: "a".repeat(40) }, after: { f1: "b".repeat(40) } };
const file = (f: Partial<ChangedFile>): ChangedFile => ({ folderId: "f1", path: "src/x.ts", status: "M", added: 1, removed: 0, binary: false, ...f });

test("modified file: snapshot before on the left, the file on disk on the right", () => {
  const t = diffTarget(diff, folder, file({}), false);
  expect(t).toEqual({ left: `aide-snap:/f1/${"a".repeat(40)}/src/x.ts`, right: "file:///work/my%20api/src/x.ts", title: "src/x.ts (turn 2)" });
});

test("rename: left uses the old path", () => {
  expect(diffTarget(diff, folder, file({ status: "R", oldPath: "src/old name.ts" }), false).left).toEndWith("/src/old%20name.ts");
});

test("deleted file: right side is the snapshot after the turn", () => {
  expect(diffTarget(diff, folder, file({ status: "D" }), true)).toMatchObject({ right: `aide-snap:/f1/${"b".repeat(40)}/src/x.ts`, title: "api/src/x.ts (turn 2)" });
});

test("rejects paths that leave the folder", () => {
  for (const p of ["../etc/passwd", "/etc/passwd", "a/../../b", "a//b", "", "a\\..\\b"]) expect(isSafeRelPath(p)).toBe(false);
  expect(isSafeRelPath("src/.env.local")).toBe(true);
  expect(() => diffTarget(diff, folder, file({ path: "../x" }), false)).toThrow("unsafe path");
});

test("a folder the turn did not snapshot is an error", () => {
  expect(() => diffTarget(diff, { ...folder, id: "f2" }, file({ folderId: "f2" }), false)).toThrow("no snapshot");
});

test("workspace lists the panel's folders and follows AIDE's theme", () => {
  const ws = workspaceJson([folder], "light");
  expect(ws.folders).toEqual([{ path: "/work/my api", name: "api" }]);
  expect(ws.settings["workbench.colorTheme"]).toBe("Default Light Modern");
});

test("a window's panel comes from its workspace file, only inside our workspaces dir", () => {
  expect(panelOfWorkspace("/d/ws", workspacePath("/d/ws", "p-1"))).toBe("p-1");
  expect(panelOfWorkspace("/d/ws", "/elsewhere/p-1.code-workspace")).toBeNull();
  expect(panelOfWorkspace("/d/ws", undefined)).toBeNull();
});
