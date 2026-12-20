import { expect, test } from "bun:test";
import type { CheckRun, Deployment, PullRequest } from "@shared/types";
import type { RepoSnapshot } from "./types";
import { ciChanges } from "./notify";

const check = (name: string, conclusion: CheckRun["conclusion"], headSha = "s1"): CheckRun =>
  ({ id: 1, name, status: conclusion ? "completed" : "in_progress", conclusion, url: "", headSha });
const pr = (checks: CheckRun[]): PullRequest =>
  ({ number: 7, title: "t", author: "a", url: "", branch: "feat/x", draft: false, reviewDecision: null, checks, comments: [], updatedAt: 0 });
const deploy = (state: Deployment["state"]): Deployment => ({ id: 9, environment: "prod", state, ref: "main", url: null, createdAt: 0 });
const snap = (o: Partial<RepoSnapshot> = {}): RepoSnapshot =>
  ({ forge: "github", host: "github.com", repo: "acme/api", defaultBranch: "main", pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt: 0, ...o });
const changes = (prev: RepoSnapshot | undefined, next: RepoSnapshot) => ciChanges(prev, next, "f1");

test("first poll is a baseline: no notifications", () => {
  expect(changes(undefined, snap({ failingRunsOnDefault: [check("e2e", "failure")], deployments: [deploy("failure")] }))).toEqual([]);
});

test("a PR check that turned red notifies once, linking to the PR", () => {
  const prev = snap({ pulls: [pr([check("test", null)])] });
  const next = snap({ pulls: [pr([check("test", "failure")])] });
  expect(changes(prev, next)).toEqual([
    { type: "notify", kind: "ci-failed", convId: null, title: "CI failed: acme/api", body: "test on PR #7 (feat/x)", link: "#/repos/f1/pull/7" },
  ]);
  expect(changes(next, next)).toEqual([]);
});

test("a new default-branch failure names the branch", () => {
  const next = snap({ failingRunsOnDefault: [check("e2e", "timed_out")] });
  expect(changes(snap(), next).map((n) => n.body)).toEqual(["e2e on main"]);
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
