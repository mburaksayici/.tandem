import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseGitLog, readCommits } from "./gitlog";

/** A real repo with one commit per [subject, unix seconds]. */
export function repoWith(commits: [string, number][]): string {
  const dir = mkdtempSync(join(tmpdir(), "tandem-tl-"));
  const git = (args: string[], env: Record<string, string> = {}) => {
    const r = Bun.spawnSync(["git", "-C", dir, ...args], { env: { ...process.env, ...env } });
    if (r.exitCode !== 0) throw new Error(r.stderr.toString());
  };
  git(["init", "-q", "-b", "main"]);
  for (const [subject, sec] of commits) {
    const date = `@${sec} +0000`;
    git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", subject], { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date });
  }
  return dir;
}

test("parseGitLog reads sha, time and subject, and skips malformed records", () => {
  const sha = "a".repeat(40);
  const out = `${sha}\x1f1700000000\x1ffix: a | b\x1e\nnot-a-sha\x1f1\x1fx\x1e\n`;
  expect(parseGitLog(out, "f1")).toEqual([{ folderId: "f1", sha, subject: "fix: a | b", ts: 1_700_000_000_000 }]);
});

test("parseGitLog of an empty log is empty", () => {
  expect(parseGitLog("", "f1")).toEqual([]);
});

test("readCommits returns only commits inside the window, newest first", async () => {
  const dir = repoWith([["before", 1_700_000_000], ["first", 1_780_000_000], ["second", 1_780_000_500], ["after", 1_790_000_000]]);
  const commits = await readCommits(dir, "f1", 1_780_000_000_000, 1_780_000_500_000);
  expect(commits.map((c) => c.subject)).toEqual(["second", "first"]);
  expect(commits[0]!.ts).toBe(1_780_000_500_000);
});

test("readCommits throws on a folder that is not a git repo", async () => {
  await expect(readCommits(mkdtempSync(join(tmpdir(), "tandem-tl-")), "f1", 0, Date.now())).rejects.toThrow("git log");
});
