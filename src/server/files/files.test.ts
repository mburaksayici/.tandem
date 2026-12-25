import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertConversation } from "../agent/store";
import { openDb } from "../store/db";
import { existsSync, readFileSync } from "node:fs";
import { fileManager, files, relToFolders, resolvePath, revealer, terminalScript, windowsForm } from ".";

const root = mkdtempSync(join(tmpdir(), "tandem-files-"));
const [a, b] = [join(root, "a"), join(root, "b")];
mkdirSync(join(a, "src"), { recursive: true });
mkdirSync(b);
writeFileSync(join(b, "shot.png"), "png");
writeFileSync(join(b, ".env"), "SECRET=1");

test("relative paths start at the first folder that has them; absolute and ~ as given", () => {
  expect(resolvePath("src", [a, b])).toEqual({ path: join(a, "src"), kind: "folder" });
  expect(resolvePath("shot.png", [a, b])).toEqual({ path: join(b, "shot.png"), kind: "file" });
  expect(resolvePath(`file://${join(b, "shot.png")}`, [])?.path).toBe(join(b, "shot.png"));
  expect(resolvePath("~/b/shot.png", [], root)?.path).toBe(join(b, "shot.png"));
  expect(resolvePath("nope.ts", [a, b])).toBeNull();
});

test("a partial path is searched for inside the folders, git or not", () => {
  const repo = join(root, "repo");
  mkdirSync(join(repo, "src/ui/diff"), { recursive: true });
  mkdirSync(join(repo, "node_modules/x/diff"), { recursive: true });
  writeFileSync(join(repo, "src/ui/diff/Page.tsx"), "");
  writeFileSync(join(repo, "node_modules/x/diff/Page.tsx"), "");
  expect(resolvePath("diff/Page.tsx", [a, repo])).toEqual({ path: join(repo, "src/ui/diff/Page.tsx"), kind: "file" });
  expect(resolvePath("ui/diff", [repo])).toEqual({ path: join(repo, "src/ui/diff"), kind: "folder" });
  expect(resolvePath("../elsewhere/diff/Page.tsx", [repo])).toBeNull(); // a `..` path is taken as written, never searched
  Bun.spawnSync(["git", "init", "-q", repo]);
  writeFileSync(join(repo, ".gitignore"), "ignored/\n");
  mkdirSync(join(repo, "ignored/diff"), { recursive: true });
  writeFileSync(join(repo, "ignored/diff/Page.tsx"), "");
  expect(resolvePath("diff/Page.tsx", [repo])?.path).toBe(join(repo, "src/ui/diff/Page.tsx"));
});

test("Windows paths: file URLs, markdown-safe drives and Git Bash's /c/", () => {
  expect(windowsForm("file:///C:/Users/me/a%20b.ts", "win32")).toBe("C:/Users/me/a b.ts");
  expect(windowsForm("/C:/x/y.ts", "win32")).toBe("C:/x/y.ts");
  expect(windowsForm("/c/Users/me", "win32")).toBe("C:/Users/me");
  expect(windowsForm("/c/Users/me", "darwin")).toBe("/c/Users/me"); // a real folder named c, elsewhere
  expect(windowsForm("C:\\x\\y.ts", "win32")).toBe("C:\\x\\y.ts");
});

test("folders open in each OS's file manager; a macOS bundle is revealed, never launched", () => {
  expect(fileManager("/x/proj", "darwin")).toEqual(["open", "/x/proj"]);
  expect(fileManager("/x/Foo.app", "darwin")).toEqual(["open", "-R", "/x/Foo.app"]);
  expect(fileManager("C:\\x", "win32")).toEqual(["explorer.exe", "C:\\x"]);
  expect(fileManager("/x", "linux")).toEqual(["xdg-open", "/x"]);
});

test("raw serves media from the conversation's folders, and nothing else", async () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('fb', 'p', ?, 'b', 0, NULL)", [b]);
  const conv = insertConversation(db, { panelId: "p", agent: "claude", agentSessionId: null, title: "t", summary: "", state: "idle", status: "open", folderIds: ["fb"], x: 0, y: 0, isApp: false, closedAt: null });
  const raw = files({ db, dataDir: root, emit: () => {} }).find((r) => r.key === "GET /api/files/raw")!;
  const get = async (path: string) => {
    try { return await raw.handler({ params: {}, body: undefined, url: new URL(`http://x/?${new URLSearchParams({ convId: conv.id, path })}`) }) as Response; }
    catch (err) { return (err as { status: number }).status; }
  };
  const res = await get("shot.png");
  expect(res instanceof Response && res.headers.get("content-type")).toBe("image/png");
  expect(await get(".env")).toBe(415);
  expect(await get("missing.gif")).toBe(404);
});

test("reveal selects the file in each OS's file manager; relative paths come from the folder that holds them", () => {
  expect(revealer("/x/a.ts", "darwin")).toEqual(["open", "-R", "/x/a.ts"]);
  expect(revealer("C:\\x\\a.ts", "win32")).toEqual(["explorer.exe", "/select,C:\\x\\a.ts"]);
  expect(revealer("/x/a.ts", "linux")).toEqual(["xdg-open", "/x"]);
  expect(relToFolders(join(b, "shot.png"), [a, b])).toBe("shot.png");
  expect(relToFolders("/elsewhere/x", [a, b])).toBeNull();
});

test("run in terminal: the command goes in a script for each OS, never on a command line", () => {
  const mac = terminalScript("/w/it's here", "bun test", "bash", "darwin");
  expect(mac.body).toBe(`#!/usr/bin/env bash\ncd '/w/it'\\''s here' || exit 1\nbun test\nexec "\${SHELL:-/bin/bash}" -l\n`);
  expect(mac.argv("/t/x.command")).toEqual(["open", "-a", "Terminal", "/t/x.command"]);
  const bat = terminalScript("C:\\w", "npm test", "bash", "win32");
  expect(bat.ext).toBe(".bat");
  expect(bat.body).toContain('cd /d "C:\\w"');
  expect(terminalScript("C:\\w", "Get-ChildItem", "powershell", "win32").argv("f.ps1")).toContain("-NoExit");
  expect(terminalScript("/w", "ls", "sh", "linux", (bin) => bin === "konsole").argv("/t/x.sh")).toEqual(["konsole", "-e", "bash", "/t/x.sh"]);
  expect(() => terminalScript("/w", "ls", "sh", "linux", () => false)).toThrow(/No terminal app/);
});

test("save writes a new Markdown file inside the primary folder, and nothing else", async () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('fa', 'p', ?, 'a', 0, NULL)", [a]);
  const conv = insertConversation(db, { panelId: "p", agent: "claude", agentSessionId: null, title: "t", summary: "", state: "idle", status: "open", folderIds: ["fa"], x: 0, y: 0, isApp: false, closedAt: null });
  const save = files({ db, dataDir: root, emit: () => {} }).find((r) => r.key === "POST /api/files/save")!;
  const call = async (path: string) => {
    try { return await save.handler({ params: {}, body: { convId: conv.id, path, text: "# Plan" }, url: new URL("http://x") }); }
    catch (err) { return (err as { status: number }).status; }
  };
  expect(await call("plans/auth.md")).toEqual({ path: join(a, "plans/auth.md") });
  expect(readFileSync(join(a, "plans/auth.md"), "utf8")).toBe("# Plan");
  expect(await call("plans/auth.md")).toBe(409); // never overwrites
  expect(await call("../escape.md")).toBe(400);
  expect(existsSync(join(root, "escape.md"))).toBe(false);
});
