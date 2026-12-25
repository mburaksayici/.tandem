import { expect, test } from "bun:test";
import type { CheckRun, Deployment, PullRequest } from "@shared/types";
import type { RepoSnapshot } from "./types";
import { ciChanges } from "./notify";

const check = (name: string, conclusion: CheckRun["conclusion"], headSha = "s1"): CheckRun =>
  ({ id: 1, name, status: conclusion ? "completed" : "in_progress", conclusion, url: "", headSha });
const pr = (checks: CheckRun[], o: Partial<PullRequest> = {}): PullRequest =>
  ({ number: 7, title: "t", author: "a", url: "", branch: "feat/x", headSha: "s1", draft: false, reviewDecision: null, checks, comments: [], unresolvedThreads: 0, updatedAt: 0, ...o });
const deploy = (state: Deployment["state"]): Deployment =>
  ({ id: 9, environment: "prod", state, ref: "main", sha: "abc1234ff", branch: "main", message: null, author: null, url: null, createdAt: 0 });
const snap = (o: Partial<RepoSnapshot> = {}): RepoSnapshot =>
  ({ forge: "github", host: "github.com", repo: "acme/api", defaultBranch: "main", pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt: 0, ...o });
const changes = (prev: RepoSnapshot | undefined, next: RepoSnapshot) => ciChanges(prev, next, "f1", { now: 5 });

test("first poll is a baseline: no notifications", () => {
  expect(changes(undefined, snap({ failingRunsOnDefault: [check("e2e", "failure")], deployments: [deploy("failure")] }))).toEqual([]);
});

test("a PR check that turned red notifies once, linking to the PR", () => {
  const prev = snap({ pulls: [pr([check("test", null)])] });
  const next = snap({ pulls: [pr([check("test", "failure")])] });
  expect(changes(prev, next)).toEqual([
    { type: "notify", kind: "ci-failed", convId: null, title: "CI failed: acme/api", body: "test on PR #7 (feat/x)", link: "#/repos/f1/pull/7", repo: "acme/api", at: 5 },
  ]);
  expect(changes(next, next)).toEqual([]);
});

test("a new default-branch failure names the branch", () => {
  const next = snap({ failingRunsOnDefault: [check("e2e", "timed_out")] });
  expect(changes(snap(), next).map((n) => n.body)).toEqual(["e2e on main (s1)"]);
});

test("the same check failing on a new commit is a new failure", () => {
  const prev = snap({ failingRunsOnDefault: [check("e2e", "failure", "s1")] });
  const next = snap({ failingRunsOnDefault: [check("e2e", "failure", "s2")] });
  expect(changes(prev, next)).toHaveLength(1);
});

test("PR checks turning all green notify once; cancelled never notifies", () => {
  const running = snap({ pulls: [pr([check("a", null), check("b", "success")])] });
  const green = snap({ pulls: [pr([check("a", "skipped"), check("b", "success")])] });
  expect(changes(running, green).map((n) => [n.kind, n.body])).toEqual([["ci-passed", "PR #7 t"]]);
  expect(changes(green, green)).toEqual([]);
  expect(changes(running, snap({ pulls: [pr([check("a", "cancelled")])] }))).toEqual([]);
});

test("a deploy landing or failing notifies on the change only", () => {
  expect(changes(snap({ deployments: [deploy("in_progress")] }), snap({ deployments: [deploy("success")] })).map((n) => n.title)).toEqual(["Deployed: acme/api"]);
  expect(changes(snap(), snap({ deployments: [deploy("error")] })).map((n) => n.kind)).toEqual(["ci-failed"]);
  expect(changes(snap({ deployments: [deploy("success")] }), snap({ deployments: [deploy("success")] }))).toEqual([]);
});

const comment = (id: number, author: string) => ({ id, author, isBot: false, body: "x", path: null, line: null, url: "", createdAt: 0 });

test("new PR comments notify once per author, never your own, carrying the PR's conversation", () => {
  const prev = snap({ pulls: [pr([], { comments: [comment(1, "bob")] })] });
  const next = snap({ pulls: [pr([], { convId: "c9", comments: [comment(4, "coderabbitai"), comment(3, "coderabbitai"), comment(2, "me"), comment(1, "bob")] })] });
  const out = ciChanges(prev, next, "f1", { me: ["ME"], now: 5 });
  expect(out.map((n) => [n.kind, n.title, n.body, n.convId])).toEqual([["comment", "coderabbitai commented: acme/api", "2 comments on PR #7 t", "c9"]]);
});

test("a default-branch failure finds the conversation behind its commit", () => {
  const next = snap({ failingRunsOnDefault: [check("e2e", "failure", "s2")] });
  expect(ciChanges(snap(), next, "f1", { bySha: (sha) => (sha === "s2" ? "c1" : null) })[0]!.convId).toBe("c1");
});
