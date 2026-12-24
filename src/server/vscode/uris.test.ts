import { expect, test } from "bun:test";
import type { ChangedFile, TurnDiff } from "@shared/types";
import { win32 } from "node:path";
import { colorCustomizations, diffTarget, gitWhere, inFolder, isSafeRelPath, panelOfWorkspace, parseTokens, workspaceJson, workspacePath } from "./uris";

const folder = { id: "f1", path: "/work/my api", name: "api" };
const diff: TurnDiff = { convId: "c", turn: 2, files: [], before: { f1: "a".repeat(40) }, after: { f1: "b".repeat(40) } };
const file = (f: Partial<ChangedFile>): ChangedFile => ({ folderId: "f1", path: "src/x.ts", status: "M", added: 1, removed: 0, binary: false, ...f });

test("modified file: snapshot before on the left, the file on disk on the right", () => {
  const t = diffTarget(diff, folder, file({}), false);
  expect(t).toEqual({ left: `tandem-snap:/f1/${"a".repeat(40)}/src/x.ts`, right: "file:///work/my%20api/src/x.ts", resource: "file:///work/my%20api/src/x.ts", deleted: false, title: "src/x.ts (turn 2)" });
});

test("rename: left uses the old path", () => {
  expect(diffTarget(diff, folder, file({ status: "R", oldPath: "src/old name.ts" }), false).left).toEndWith("/src/old%20name.ts");
});

test("deleted file: right side is the snapshot after the turn", () => {
  expect(diffTarget(diff, folder, file({ status: "D" }), true)).toMatchObject({ right: `tandem-snap:/f1/${"b".repeat(40)}/src/x.ts`, resource: "file:///work/my%20api/src/x.ts", deleted: true, title: "api/src/x.ts (turn 2)" });
});

test("rejects paths that leave the folder", () => {
  for (const p of ["../etc/passwd", "/etc/passwd", "a/../../b", "a//b", "", "a\\..\\b"]) expect(isSafeRelPath(p)).toBe(false);
  expect(isSafeRelPath("src/.env.local")).toBe(true);
  expect(() => diffTarget(diff, folder, file({ path: "../x" }), false)).toThrow("unsafe path");
});

test("a folder the turn did not snapshot is an error", () => {
  expect(() => diffTarget(diff, { ...folder, id: "f2" }, file({ folderId: "f2" }), false)).toThrow("no snapshot");
});

test("workspace lists the panel's folders and follows tandem's theme", () => {
  const ws = workspaceJson([folder], "light");
  expect(ws.folders).toEqual([{ path: "/work/my api", name: "api" }]);
  expect(ws.settings["workbench.colorTheme"]).toBe("Light Modern");
});

test("a window's panel comes from its workspace file, only inside our workspaces dir", () => {
  expect(panelOfWorkspace("/d/ws", workspacePath("/d/ws", "p-1"))).toBe("p-1");
  expect(panelOfWorkspace("/d/ws", "/elsewhere/p-1/tandem.code-workspace")).toBeNull();
  expect(panelOfWorkspace("/d/ws", undefined)).toBeNull();
});

test("VS Code is painted in tandem's colours; only known tokens with hex values get through", () => {
  const tokens = parseTokens(JSON.stringify({ bg: "#0e0f12", accent: "red; }", evil: "#fff", border: "#262a31" }));
  expect(tokens).toEqual({ bg: "#0e0f12", border: "#262a31" });
  const paint = workspaceJson([folder], "dark", tokens).settings["workbench.colorCustomizations"];
  expect(paint["editor.background"]).toBe("#0e0f12");
  expect(paint["sideBar.border"]).toBe("#262a31");
  expect(paint["button.background"]).toBeUndefined();
  expect(parseTokens("not json")).toEqual({});
  // VS Code's sidebar takes tandem's sidebar colour when the UI sends it, else the surface
  expect(colorCustomizations({ "bg-app": "#0e0f12", surface: "#191a1f" })["sideBar.background"]).toBe("#0e0f12");
  expect(colorCustomizations({ surface: "#191a1f" })["sideBar.background"]).toBe("#191a1f");
  // diffs wear tandem's green and red, see-through; a colour that can't take an alpha is left to VS Code
  expect(colorCustomizations({ ok: "#4cc38a", err: "#f00" })).toEqual({
    "diffEditor.insertedLineBackground": "#4cc38a1a", "diffEditor.insertedTextBackground": "#4cc38a26",
  });
});

test("a reference names a linked worktree by its name, a normal checkout by its branch", () => {
  expect(gitWhere("main\n.git\n.git\n/work/api\n", "/work/api")).toBe("branch main");
  expect(gitWhere("feat\n/work/api/.git/worktrees/api-feat\n/work/api/.git\n/work/api-feat\n", "/work/api-feat/src")).toBe("worktree api-feat");
  expect(gitWhere("HEAD\n.git\n.git\n/work/api\n", "/work/api")).toBeNull();
  expect(gitWhere("", "/tmp")).toBeNull(); // not a repo: git printed nothing on stdout
});

test("a selection is referenced relative to the panel folder it is in, never outside them", () => {
  expect(inFolder([{ path: "/work/web" }, folder], "/work/my api/app/models.py")?.rel).toBe("app/models.py");
  expect(inFolder([folder], "/work/my api/../secrets.txt")).toBeNull();
  expect(inFolder([folder], "/etc/passwd")).toBeNull();
});

test("Windows: a selection's path and a window's workspace match despite backslashes and drive-letter case", () => {
  expect(inFolder([{ path: "C:\\work\\api" }], "c:\\work\\api\\app\\models.py", win32)?.rel).toBe("app/models.py");
  expect(inFolder([{ path: "C:\\work\\api" }], "D:\\work\\api\\x.py", win32)).toBeNull();
  expect(inFolder([{ path: "C:\\work\\api" }], "C:\\work\\secrets.txt", win32)).toBeNull();
  expect(panelOfWorkspace("C:\\Users\\me\\.tandem\\workspaces", "c:\\Users\\me\\.tandem\\workspaces\\p-1\\tandem.code-workspace", win32)).toBe("p-1");
  expect(panelOfWorkspace("C:\\Users\\me\\.tandem\\workspaces", "c:\\elsewhere\\p-1\\tandem.code-workspace", win32)).toBeNull();
});
