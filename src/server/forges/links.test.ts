import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db";
import { createLinks, prFromMessage, prsIn } from "./links";
import type { RepoSnapshot } from "./types";

const gh = { forge: "github" as const, host: "github.com", repo: "acme/api" };

test("prsIn: only PR links on this repo, every host's URL shape", () => {
  const text = "opened https://github.com/acme/api/pull/12 and https://github.com/other/api/pull/9, see https://github.com/acme/api/pull/12#x";
  expect(prsIn(text, gh)).toEqual([12]);
  expect(prsIn("https://gitlab.example.com/g/sub/p/-/merge_requests/4", { forge: "gitlab", host: "gitlab.example.com", repo: "g/sub/p" })).toEqual([4]);
  expect(prsIn("https://dev.azure.com/o/p/_git/r/pullrequest/31", { forge: "azure", host: "dev.azure.com", repo: "o/p/r" })).toEqual([31]);
  expect(prsIn("https://bitbucket.org/ws/r/pull-requests/2", { forge: "bitbucket", host: "bitbucket.org", repo: "ws/r" })).toEqual([2]);
});

test("prFromMessage: squash and merge commits of every host", () => {
  expect(prFromMessage("Fix login (#12)")).toBe(12);
  expect(prFromMessage("Merge pull request #7 from acme/feat")).toBe(7);
  expect(prFromMessage("Merge branch 'x' into 'main'\n\nSee merge request g/p!5")).toBe(5);
  expect(prFromMessage("Merged PR 31: Add webhooks")).toBe(31);
  expect(prFromMessage("Merged in feat (pull request #3)")).toBe(3);
  expect(prFromMessage("plain commit")).toBeNull();
});

async function sh(dir: string, ...args: string[]) {
  const p = Bun.spawn(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const out = await new Response(p.stdout).text();
  if ((await p.exited) !== 0) throw new Error(await new Response(p.stderr).text());
  return out.trim();
}

test("a turn's commits and branch link CI, its PR and a later deploy back to the conversation", async () => {
  const dir = mkdtempSync(join(tmpdir(), "links-"));
  await sh(dir, "init", "-q", "-b", "main");
  await sh(dir, "commit", "-q", "--allow-empty", "-m", "base");
  const db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p', 'P', 0, 0)");
  db.run("INSERT INTO conversations (id, panel_id, created_at, updated_at) VALUES ('c1', 'p', 0, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, remote_url) VALUES ('f1', 'p', ?, 'api', 1, 'git@github.com:acme/api.git')", [dir]);
  db.run("INSERT INTO messages (id, conv_id, turn, role, text, raw, ts) VALUES ('m', 'c1', 1, 'assistant', '', 'Created https://github.com/acme/api/pull/40', 0)");
  const links = createLinks(db);
  const folders = [{ id: "f1", path: dir }];

  const before = await links.heads(folders);
  await sh(dir, "checkout", "-q", "-b", "feat/x");
  await sh(dir, "commit", "-q", "--allow-empty", "-m", "work");
  const sha = await sh(dir, "rev-parse", "HEAD");
  await links.recordTurn("c1", 1, folders, before);

  expect(links.bySha(gh, sha)).toBe("c1");
  const snap: RepoSnapshot = {
    ...gh, defaultBranch: "main", fetchedAt: 0, failingRunsOnDefault: [],
    pulls: [{ number: 41, title: "t", author: "a", url: "", branch: "feat/x", headSha: "other", draft: false, reviewDecision: null, checks: [], comments: [], unresolvedThreads: 0, updatedAt: 0 }],
    deployments: [{ id: 1, environment: "prod", state: "success", ref: "main", sha: "squashed", branch: "main", message: "Work (#41)", author: null, url: null, createdAt: 0 }],
  };
  const out = links.annotate(gh, snap);
  expect(out.pulls[0]!.convId).toBe("c1"); // by branch
  expect(out.deployments[0]).toMatchObject({ pull: 41, convId: "c1" }); // squash commit -> PR #41, remembered when the PR matched
  expect(links.find("github:github.com:acme/api", "pr", "40")).toBe("c1"); // the printed PR link
  expect(links.bySha(gh, "unknown")).toBeNull();
});
