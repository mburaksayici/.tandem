// Local git for code-host work: what a folder has checked out, commit facts the host didn't send, worktrees and pushes on a PR branch.
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** `git -C dir ...`: trimmed stdout, or null when git fails. Never through a shell; LC_ALL=C keeps messages parseable. */
export async function git(dir: string, args: string[], timeout = 15_000): Promise<string | null> {
  const proc = Bun.spawn(["git", "-C", dir, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" } });
  const out = await new Response(proc.stdout).text();
  return (await proc.exited) === 0 ? out.trim() : null;
}

/** Like `git` but throws git's own message, for writes the user asked for. */
export async function gitOrThrow(dir: string, args: string[], timeout = 120_000): Promise<string> {
  const proc = Bun.spawn(["git", "-C", dir, ...args], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout, env: { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" } });
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  if ((await proc.exited) !== 0) throw new Error(err.trim().split("\n").slice(-3).join(" ") || `git ${args[0]} failed`);
  return out.trim();
}

export const headOf = (dir: string) => git(dir, ["rev-parse", "HEAD"]);
export const branchOf = async (dir: string) => { const b = await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]); return b && b !== "HEAD" ? b : null; };

/** Commits reachable from HEAD but not from `since` (newest first, at most 50); all of them when the repo had no commit before. */
export async function newCommits(dir: string, since: string | null): Promise<string[]> {
  const out = await git(dir, ["rev-list", "--max-count=50", since ? `${since}..HEAD` : "HEAD"]);
  return out ? out.split("\n").filter(Boolean) : [];
}

/** Subject and author of a commit the folder has, or null when it was never fetched. */
export async function commitInfo(dir: string, sha: string): Promise<{ message: string; author: string } | null> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) return null;
  const out = await git(dir, ["show", "-s", "--format=%s%x00%an", `${sha}^{commit}`]);
  if (!out) return null;
  const [message = "", author = ""] = out.split("\0");
  return { message, author };
}

/** How many commits the remote default branch has that `sha` doesn't; null when either is unknown locally. */
export async function behindBy(dir: string, sha: string, defaultBranch: string): Promise<number | null> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha) || !defaultBranch) return null;
  // shortcut: as fresh as the folder's last fetch; tandem doesn't fetch on every poll
  const n = await git(dir, ["rev-list", "--count", `${sha}..origin/${defaultBranch}`]);
  return n === null ? null : Number(n);
}

/** Safe branch names only: they become git arguments and folder names. */
export const isBranchName = (b: string) => /^[\w][\w./-]{0,200}$/.test(b) && !b.includes("..") && !b.endsWith(".lock");

/**
 * A worktree of `dir`'s repo on `branch`, under `root`: reuses the local branch when there is one (so local commits survive),
 * else makes it from origin. Returns the worktree path.
 */
export async function addWorktree(dir: string, branch: string, root: string, name: string): Promise<string> {
  if (!isBranchName(branch)) throw new Error(`can't check out branch "${branch}"`);
  mkdirSync(root, { recursive: true });
  const path = join(root, name.replace(/[^\w.-]+/g, "-"));
  if (existsSync(join(path, ".git"))) return path; // made earlier for the same PR
  await gitOrThrow(dir, ["fetch", "origin", branch]).catch((err: Error) => { throw new Error(`the PR's branch isn't on origin (a fork?): ${err.message}`); });
  const local = await git(dir, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]);
  await gitOrThrow(dir, local ? ["worktree", "add", path, branch] : ["worktree", "add", "-b", branch, path, `origin/${branch}`]);
  return path;
}
