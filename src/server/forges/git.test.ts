import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addWorktree, behindBy, branchOf, commitInfo, isBranchName } from "./git";

const env = { ...process.env, GIT_AUTHOR_NAME: "Dana", GIT_AUTHOR_EMAIL: "d@x", GIT_COMMITTER_NAME: "Dana", GIT_COMMITTER_EMAIL: "d@x" };
async function sh(dir: string, ...args: string[]) {
  const p = Bun.spawn(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe", env });
  const out = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error(await new Response(p.stderr).text());
  return out.trim();
}

test("a PR branch from origin becomes a worktree once; commit facts and behind-count come from local git", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "wt-"));
  const origin = join(tmp, "origin.git"), dir = join(tmp, "clone");
  await sh(tmp, "init", "-q", "--bare", "-b", "main", origin);
  await sh(tmp, "clone", "-q", origin, dir);
  await sh(dir, "commit", "-q", "--allow-empty", "-m", "base");
  const base = await sh(dir, "rev-parse", "HEAD");
  await sh(dir, "push", "-q", "origin", "main");
  await sh(dir, "push", "-q", "origin", "main:refs/heads/feat/x");
  await sh(dir, "commit", "-q", "--allow-empty", "-m", "next");
  await sh(dir, "push", "-q", "origin", "main");
  await sh(dir, "fetch", "-q");

  const path = await addWorktree(dir, "feat/x", join(tmp, "wts"), "api-12");
  expect(await branchOf(path)).toBe("feat/x");
  expect(await addWorktree(dir, "feat/x", join(tmp, "wts"), "api-12")).toBe(path); // the same PR again: reused
  await expect(addWorktree(dir, "--upload-pack=evil", join(tmp, "wts"), "x")).rejects.toThrow("can't check out");
  expect(await commitInfo(dir, base)).toEqual({ message: "base", author: "Dana" });
  expect(await behindBy(dir, base, "main")).toBe(1);
  expect(await commitInfo(dir, "not-a-sha")).toBeNull();
});

test("branch names that could become git options or escape a folder are refused", () => {
  expect(isBranchName("feat/login-2")).toBe(true);
  expect(["-x", "a..b", "x.lock", "a b", ""].map(isBranchName)).toEqual([false, false, false, false, false]);
});
