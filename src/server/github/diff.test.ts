import { expect, test } from "bun:test";
import type { CheckRun, PullRequest } from "@shared/types";
import { newFailures } from "./diff";
import type { RepoSnapshot } from "./map";

const check = (name: string, conclusion: CheckRun["conclusion"], headSha = "s1"): CheckRun =>
  ({ id: 1, name, status: conclusion ? "completed" : "in_progress", conclusion, url: "", headSha });
const pr = (checks: CheckRun[]): PullRequest =>
  ({ number: 7, title: "t", author: "a", url: "", branch: "feat/x", draft: false, reviewDecision: null, checks, comments: [], updatedAt: 0 });
const snap = (o: Partial<RepoSnapshot> = {}): RepoSnapshot =>
  ({ repo: "acme/api", defaultBranch: "main", pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt: 0, ...o });

test("first poll is a baseline: no notifications", () => {
  expect(newFailures(undefined, snap({ failingRunsOnDefault: [check("e2e", "failure")] }))).toEqual([]);
});

test("a PR check that turned red notifies once", () => {
  const prev = snap({ pulls: [pr([check("test", null)])] });
  const next = snap({ pulls: [pr([check("test", "failure")])] });
  expect(newFailures(prev, next)).toEqual([
    { type: "notify", kind: "ci-failed", convId: null, title: "CI failed: acme/api", body: "test on PR #7 (feat/x)" },
  ]);
  expect(newFailures(next, next)).toEqual([]);
});

test("a new default-branch failure names the branch", () => {
  const next = snap({ failingRunsOnDefault: [check("e2e", "timed_out")] });
  expect(newFailures(snap(), next).map((n) => n.body)).toEqual(["e2e on main"]);
});

test("the same check failing on a new commit is a new failure", () => {
  const prev = snap({ failingRunsOnDefault: [check("e2e", "failure", "s1")] });
  const next = snap({ failingRunsOnDefault: [check("e2e", "failure", "s2")] });
  expect(newFailures(prev, next)).toHaveLength(1);
});

test("cancelled and successful checks never notify", () => {
  const next = snap({ pulls: [pr([check("a", "cancelled"), check("b", "success")])] });
  expect(newFailures(snap(), next)).toEqual([]);
});
