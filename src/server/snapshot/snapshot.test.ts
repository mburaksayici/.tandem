import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ServerEvent } from "@shared/api";
import type { ServerCtx } from "../ctx";
import { openDb } from "../store/db";
import { compareToRepo, diffSnapshots, readSnapshotFile, recordTurnDiff, snapshots, takeSnapshot } from "./index";

const tmps: string[] = [];
afterEach(() => { for (const d of tmps.splice(0)) rmSync(d, { recursive: true, force: true }); });

function setup() {
  const root = mkdtempSync(join(tmpdir(), "tandem-snap-"));
  tmps.push(root);
  const dir = join(root, "work");
  mkdirSync(dir);
  const events: ServerEvent[] = [];
  const ctx: ServerCtx = { db: openDb(":memory:"), dataDir: join(root, "data"), emit: (e) => events.push(e) };
  const folder = { id: "f1", path: dir };
  const write = (p: string, data: string | Uint8Array) => { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), data); };
  const text = async (sha: string, p: string) => { const b = await readSnapshotFile(ctx, "f1", sha, p); return b && new TextDecoder().decode(b); };
  return { ctx, dir, folder, events, write, text };
}

const sh = (cwd: string, ...args: string[]) => Bun.spawnSync(["git", ...args], { cwd }).stdout.toString();
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n") + "\n";

test("non-git folder: diff reports added, modified, deleted, renamed and binary files", async () => {
  const { ctx, folder, write, dir } = setup();
  write("keep.ts", "a\nb\n");
  write("gone.ts", "x\n");
  write("old.ts", lines(20));
  const before = await takeSnapshot(ctx, folder);

  write("keep.ts", "a\nB\nc\n");
  unlinkSync(join(dir, "gone.ts"));
  renameSync(join(dir, "old.ts"), join(dir, "new.ts"));
  write("img.png", new Uint8Array([0x89, 0x50, 0, 1, 2, 0]));
  write("src/added.ts", "1\n2\n");
  const after = await takeSnapshot(ctx, folder);

  const files = await diffSnapshots(ctx, folder, before, after);
  const byPath = Object.fromEntries(files.map((f) => [f.path, f]));
  expect(byPath["keep.ts"]).toMatchObject({ status: "M", added: 2, removed: 1 });
  expect(byPath["gone.ts"]).toMatchObject({ status: "D", removed: 1 });
  expect(byPath["new.ts"]).toMatchObject({ status: "R", added: 0, removed: 0 });
  expect(byPath["img.png"]).toMatchObject({ status: "A", binary: true, added: 0, removed: 0 });
  expect(byPath["src/added.ts"]).toMatchObject({ folderId: "f1", status: "A", added: 2 });
  expect(files).toHaveLength(5);
});

test("unchanged tree returns the same sha", async () => {
  const { ctx, folder, write } = setup();
  write("a.txt", "hi\n");
  const first = await takeSnapshot(ctx, folder);
  expect(await takeSnapshot(ctx, folder)).toBe(first);
});

test("an empty folder snapshots fine", async () => {
  const { ctx, folder } = setup();
  expect(await takeSnapshot(ctx, folder)).toMatch(/^[0-9a-f]{40}$/);
});

test("git folder: its .git and git status are untouched, its .gitignore is honoured", async () => {
  const { ctx, folder, dir, write, text } = setup();
  sh(dir, "init", "-q");
  write(".gitignore", "secret.txt\n");
  write("a.ts", "1\n");
  write("secret.txt", "pw\n");
  sh(dir, "add", "-A");
  sh(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  write("a.ts", "2\n"); // an uncommitted user edit
  const gitFiles = () => readdirSync(join(dir, ".git"), { recursive: true }).map(String).sort()
    .map((p) => { const s = statSync(join(dir, ".git", p)); return `${p}:${s.size}:${s.mtimeMs}`; });
  const status = () => sh(dir, "--no-optional-locks", "status", "--porcelain");
  const [filesBefore, statusBefore] = [gitFiles(), status()];

  const sha = await takeSnapshot(ctx, folder);

  expect(gitFiles()).toEqual(filesBefore);
  expect(status()).toBe(statusBefore);
  expect(await text(sha, "a.ts")).toBe("2\n");
  expect(await text(sha, "secret.txt")).toBeNull();
  expect(await text(sha, ".git/HEAD")).toBeNull();
});

test("default excludes and files over 5 MB are left out", async () => {
  const { ctx, folder, write, text } = setup();
  write("src/a.ts", "ok\n");
  write("node_modules/x/index.js", "dep\n");
  write("app/dist/bundle.js", "built\n");
  write("debug.log", "log\n");
  write("huge.bin", new Uint8Array(5 * 1024 * 1024 + 1));
  const sha = await takeSnapshot(ctx, folder);
  expect(await text(sha, "src/a.ts")).toBe("ok\n");
  for (const p of ["node_modules/x/index.js", "app/dist/bundle.js", "debug.log", "huge.bin"]) expect(await text(sha, p)).toBeNull();
});

test("concurrent snapshots of one folder are serialized", async () => {
  const { ctx, folder, write } = setup();
  for (let i = 0; i < 50; i++) write(`f${i}.txt`, `${i}\n`);
  const shas = await Promise.all(Array.from({ length: 6 }, () => takeSnapshot(ctx, folder)));
  expect(new Set(shas).size).toBe(1);
});

test("recordTurnDiff stores, emits and serves the turn's diff", async () => {
  const { ctx, folder, write, events } = setup();
  ctx.db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  ctx.db.run("INSERT INTO conversations (id, panel_id, created_at, updated_at) VALUES ('c', 'p', 0, 0)");
  write("a.ts", "1\n");
  const before = { f1: await takeSnapshot(ctx, folder) };
  write("a.ts", "2\n");

  const diff = await recordTurnDiff(ctx, "c", 1, [folder], before);

  expect(diff.files).toEqual([{ folderId: "f1", path: "a.ts", status: "M", added: 1, removed: 1, binary: false }]);
  expect(events).toEqual([{ type: "turn.diff", diff }]);
  const handler = snapshots(ctx)[0]!.handler;
  expect(await handler({ params: { id: "c" }, body: undefined as never, url: new URL("http://x") })).toEqual([diff]);
});

test("compareToRepo: vs last commit and vs the branch it forked from", async () => {
  const { ctx, folder, write, dir } = setup();
  const g = (...a: string[]) => sh(dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a);
  g("init", "-q", "-b", "main");
  write("a.txt", "one\n"); g("add", "."); g("commit", "-qm", "base");
  g("checkout", "-qb", "feature");
  write("b.txt", "two\n"); g("add", "."); g("commit", "-qm", "feat");
  write("a.txt", "one\nedit\n"); // uncommitted

  const head = await compareToRepo(ctx, folder, "head");
  expect(head!.files.map((f) => `${f.status}:${f.path}`)).toEqual(["M:a.txt"]);
  const main = await compareToRepo(ctx, folder, "main");
  expect(main!.label).toBe("main");
  expect(main!.files.map((f) => `${f.status}:${f.path}`).sort()).toEqual(["A:b.txt", "M:a.txt"]);
  expect(await readSnapshotFile(ctx, "f1", main!.base, "a.txt").then((b) => new TextDecoder().decode(b!))).toBe("one\n");
});

test("compareToRepo: brings one commit into the shadow repo, not the history, also for the next commit", async () => {
  const { ctx, folder, write, dir } = setup();
  const g = (...a: string[]) => sh(dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a);
  g("init", "-q", "-b", "main");
  for (const n of ["1", "2", "3"]) { write("a.txt", `${n}\n`); g("add", "."); g("commit", "-qm", n); }
  write("b.txt", "new\n");
  const [one, two] = await Promise.all([compareToRepo(ctx, folder, "head"), compareToRepo(ctx, folder, "main")]); // together: both need the same fetch
  expect([one, two].map((c) => c!.files.map((f) => `${f.status}:${f.path}`))).toEqual([["A:b.txt"], ["A:b.txt"]]);
  const count = (sha: string) => sh(dir, "--git-dir", join(ctx.dataDir, "snap", "f1.git"), "rev-list", "--count", sha).trim();
  expect(count(one!.base)).toBe("1");
  g("add", "."); g("commit", "-qm", "4"); unlinkSync(join(dir, "a.txt"));
  const next = await compareToRepo(ctx, folder, "head");
  expect(next!.files.map((f) => `${f.status}:${f.path}`)).toEqual(["D:a.txt"]);
});

test("compareToRepo: null without a repo or a main branch", async () => {
  const { ctx, folder, write } = setup();
  write("a.txt", "x");
  expect(await compareToRepo(ctx, folder, "head")).toBeNull();
  expect(await compareToRepo(ctx, folder, "main")).toBeNull();
});

test("diff file: before from the snapshot, after from disk; only files the diff lists", async () => {
  const { ctx, folder, write, dir } = setup();
  ctx.db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  ctx.db.run("INSERT INTO conversations (id, panel_id, created_at, updated_at) VALUES ('c', 'p', 0, 0)");
  ctx.db.run(`INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('f1', 'p', '${dir}', 'w', 0, NULL)`);
  write("a.ts", "1\n");
  write("gone.ts", "x\n");
  const before = { f1: await takeSnapshot(ctx, folder) };
  write("a.ts", "2\n");
  unlinkSync(join(dir, "gone.ts"));
  await recordTurnDiff(ctx, "c", 1, [folder], before);
  write("a.ts", "3\n"); // edited after the turn: the right side is the file as it is now

  const file = snapshots(ctx).find((r) => r.key === "GET /api/conversations/:id/diffs/:turn/file")!.handler;
  const get = (path: string) => file({ params: { id: "c", turn: "1" }, body: undefined as never, url: new URL(`http://x?folderId=f1&path=${path}`) });
  expect(await get("a.ts")).toEqual({ before: "1\n", after: "3\n" });
  expect(await get("gone.ts")).toEqual({ before: "x\n", after: "" });
  await expect(get("../etc/passwd")).rejects.toThrow("did not change");
});

test("diff raw: both sides of a changed image as bytes; media only", async () => {
  const { ctx, folder, write, dir } = setup();
  ctx.db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  ctx.db.run("INSERT INTO conversations (id, panel_id, created_at, updated_at) VALUES ('c', 'p', 0, 0)");
  ctx.db.run(`INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('f1', 'p', '${dir}', 'w', 0, NULL)`);
  write("shot.png", new Uint8Array([1, 0, 2]));
  write("a.ts", "1\n");
  const before = { f1: await takeSnapshot(ctx, folder) };
  write("shot.png", new Uint8Array([3, 0, 4]));
  write("new.png", new Uint8Array([5]));
  write("a.ts", "2\n");
  await recordTurnDiff(ctx, "c", 1, [folder], before);

  const raw = snapshots(ctx).find((r) => r.key === "GET /api/conversations/:id/diffs/:turn/raw")!.handler;
  const get = (path: string, side: string) => raw({ params: { id: "c", turn: "1" }, body: undefined as never, url: new URL(`http://x?folderId=f1&path=${path}&side=${side}`) }) as Promise<Response>;
  const bytes = async (r: Promise<Response>) => [...new Uint8Array(await (await r).arrayBuffer())];
  expect(await bytes(get("shot.png", "before"))).toEqual([1, 0, 2]);
  expect(await bytes(get("shot.png", "after"))).toEqual([3, 0, 4]);
  expect((await get("shot.png", "after")).headers.get("content-type")).toBe("image/png");
  await expect(get("new.png", "before")).rejects.toThrow("did not exist before");
  await expect(get("a.ts", "after")).rejects.toThrow("only images");
});
