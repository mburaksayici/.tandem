import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangedFile, Id, TurnDiff } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { toChangedFiles } from "./parse";

/*
 * Shadow-git snapshots: each folder gets its own repo at <dataDir>/snap/<folderId>.git, used with
 * `--git-dir=<snap> --work-tree=<folder>`. Git only reads the folder; index and objects live in <snap>.
 * The folder's own .git is never touched (git always skips `.git` entries), its .gitignore files apply.
 */

type FolderRef = { id: Id; path: string };

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const DEFAULT_EXCLUDES = [
  "node_modules", ".git", ".venv", "venv", "__pycache__", "dist", "build", "out", ".next",
  "target", ".turbo", ".cache", "coverage", "*.log", ".DS_Store",
];
// Store exact bytes: no LFS/clean filters, no eol conversion from the user's global config.
const ATTRIBUTES = "* -filter -text\n";
const SHA = /^[0-9a-f]{40,64}$/;

// Drop inherited GIT_DIR, GIT_INDEX_FILE etc. so nothing points git at the user's repo; English errors so we can match them.
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))), LC_ALL: "C" };

async function run(args: string[], cwd?: string) {
  const p = Bun.spawn(["git", ...args], { cwd, env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).bytes(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

async function git(args: string[], cwd?: string): Promise<string> {
  const r = await run(args, cwd);
  if (r.code !== 0) throw new Error(`[snapshot] git ${args.join(" ")} failed (${r.code}): ${r.err.trim()}`);
  return new TextDecoder().decode(r.out);
}

export const snapshotDir = (ctx: ServerCtx, folderId: Id): string => join(ctx.dataDir, "snap", `${folderId}.git`);

// One snapshot at a time per folder: two conversations may share a folder, and they share its index.
const queues = new Map<Id, Promise<unknown>>();
function serial<T>(folderId: Id, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(folderId) ?? Promise.resolve()).catch(() => {}).then(fn); // the error reached its own caller
  queues.set(folderId, next);
  return next;
}

async function ensureRepo(snap: string) {
  if (existsSync(join(snap, "HEAD"))) return;
  mkdirSync(snap, { recursive: true });
  await git(["init", "-q", "--bare", snap]);
  // looseCompression 1 is git's own default; a user's global core.compression=9 nearly doubles first-snapshot time.
  const config = { "user.name": "tandem", "user.email": "tandem@localhost", "commit.gpgsign": "false", "core.autocrlf": "false", "core.looseCompression": "1" };
  for (const [k, v] of Object.entries(config)) await git(["--git-dir", snap, "config", k, v]);
  mkdirSync(join(snap, "info"), { recursive: true });
  writeFileSync(join(snap, "info", "exclude"), DEFAULT_EXCLUDES.join("\n") + "\n");
  writeFileSync(join(snap, "info", "attributes"), ATTRIBUTES);
}

/** Commit the folder's current state into its shadow repo. Returns the previous HEAD if nothing changed. */
export function takeSnapshot(ctx: ServerCtx, folder: FolderRef): Promise<string> {
  return serial(folder.id, async () => {
    if (!statSync(folder.path, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`[snapshot] folder missing: ${folder.path}`);
    const snap = snapshotDir(ctx, folder.id);
    await ensureRepo(snap);
    const g = (...args: string[]) => git(["--git-dir", snap, "--work-tree", folder.path, ...args], folder.path);

    // shortcut: git has no max-file-size setting, so new/modified files over 5 MB are left out by pathspec;
    // a tracked file that grows past 5 MB keeps its last small version. Upgrade if users snapshot media folders.
    const changed = (await g("ls-files", "-z", "-o", "-m", "--exclude-standard")).split("\0").filter(Boolean);
    const tooBig = changed.filter((p) => (statSync(join(folder.path, p), { throwIfNoEntry: false })?.size ?? 0) > MAX_FILE_BYTES);
    if (changed.length) await g("add", "-A", "--", ".", ...tooBig.map((p) => `:(exclude,literal)${p}`));

    const [tree, head] = await Promise.all([g("write-tree"), run(["--git-dir", snap, "rev-parse", "HEAD", "HEAD^{tree}"])]);
    // A fresh repo has no HEAD yet, so rev-parse fails and the first commit has no parent.
    const [parent, parentTree] = head.code === 0 ? new TextDecoder().decode(head.out).split("\n") : [];
    if (parent && parentTree === tree.trim()) return parent;

    const sha = (await g("commit-tree", tree.trim(), ...(parent ? ["-p", parent] : []), "-m", `snapshot ${new Date().toISOString()}`)).trim();
    await g("update-ref", "HEAD", sha);
    return sha;
  });
}

/** Files changed in one folder between two snapshots. Renames are detected (-M). */
export async function diffSnapshots(ctx: ServerCtx, folder: FolderRef, beforeSha: string, afterSha: string): Promise<ChangedFile[]> {
  if (beforeSha === afterSha) return [];
  const base = ["--git-dir", snapshotDir(ctx, folder.id), "diff", "-z", "-M", beforeSha, afterSha];
  const [nameStatus, numstat] = await Promise.all([git([...base, "--name-status"]), git([...base, "--numstat"])]);
  return toChangedFiles(folder.id, nameStatus, numstat);
}

/** Snapshot every folder before a turn starts. */
export async function beforeTurnSnapshots(ctx: ServerCtx, folders: FolderRef[]): Promise<Record<Id, string>> {
  const shas = await Promise.all(folders.map((f) => takeSnapshot(ctx, f)));
  return Object.fromEntries(folders.map((f, i) => [f.id, shas[i]!]));
}

/**
 * Snapshot every folder after a turn, diff against `before`, store and emit the TurnDiff.
 * Always stored and emitted, even when empty: the UI gets one diff per turn live and on reload alike.
 */
export async function recordTurnDiff(
  ctx: ServerCtx, convId: Id, turn: number, folders: FolderRef[], before: Record<Id, string>,
): Promise<TurnDiff> {
  const after = await beforeTurnSnapshots(ctx, folders);
  // A folder connected mid-turn has no "before"; it shows no changes this turn.
  const perFolder = await Promise.all(folders.map((f) => (before[f.id] ? diffSnapshots(ctx, f, before[f.id]!, after[f.id]!) : [])));
  const diff: TurnDiff = { convId, turn, files: perFolder.flat(), before, after };
  ctx.db.query("INSERT OR REPLACE INTO turn_diffs (conv_id, turn, json) VALUES (?, ?, ?)").run(convId, turn, JSON.stringify(diff));
  ctx.emit({ type: "turn.diff", diff });
  return diff;
}

/** A file's bytes at a snapshot, or null if it isn't in that snapshot. */
export async function readSnapshotFile(ctx: ServerCtx, folderId: Id, sha: string, path: string): Promise<Uint8Array | null> {
  if (!SHA.test(sha)) throw new Error(`[snapshot] not a sha: ${sha}`);
  const r = await run(["--git-dir", snapshotDir(ctx, folderId), "cat-file", "blob", `${sha}:${path}`]);
  if (r.code === 0) return r.out;
  if (/does not exist|exists on disk, but not in|not a valid object name/i.test(r.err)) return null;
  throw new Error(`[snapshot] read ${path}@${sha} failed: ${r.err.trim()}`);
}

export type CompareScope = "head" | "main";
const BASE_CANDIDATES = ["origin/HEAD", "main", "master", "origin/main", "origin/master"];

/**
 * The folder's working tree against its own repo: its last commit ("head"), or the commit it forked from main/master ("main").
 * The base is fetched into the shadow repo so the VS Code extension reads it like any snapshot. Null if the folder has no such base.
 * shortcut: the snapshot skips node_modules/dist/build etc. and files over 5 MB, so a repo that tracks those shows them deleted; upgrade if that bites.
 */
export async function compareToRepo(ctx: ServerCtx, folder: FolderRef, scope: CompareScope): Promise<{ base: string; after: string; label: string; files: ChangedFile[] } | null> {
  const repo = (args: string[]) => run(args, folder.path).then((r) => (r.code === 0 ? new TextDecoder().decode(r.out).trim() : null));
  let ref = "HEAD", label = "last commit";
  if (scope === "main") {
    for (const c of BASE_CANDIDATES) {
      if (await repo(["rev-parse", "--verify", "-q", `${c}^{commit}`])) { ref = c; label = (await repo(["rev-parse", "--abbrev-ref", c]))!.replace(/^origin\//, ""); break; }
    }
    if (ref === "HEAD") return null;
  }
  const base = scope === "main" ? await repo(["merge-base", "HEAD", ref]) : await repo(["rev-parse", "--verify", "-q", "HEAD^{commit}"]);
  if (!base || !SHA.test(base)) return null;
  const after = await takeSnapshot(ctx, folder);
  const snap = snapshotDir(ctx, folder.id);
  await serial(folder.id, async () => { // two fetches at once would fight over git's shallow.lock
    if ((await run(["--git-dir", snap, "cat-file", "-e", `${base}^{commit}`])).code === 0) return;
    await git(["--git-dir", snap, "fetch", "-q", "--no-tags", "--depth=1", folder.path, base]); // the diff needs this commit's files, not the repo's history
    await git(["--git-dir", snap, "update-ref", `refs/tandem/base/${base}`, base]); // keeps it from gc
  });
  return { base, after, label, files: await diffSnapshots(ctx, folder, base, after) };
}
