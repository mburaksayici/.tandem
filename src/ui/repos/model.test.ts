import { expect, test } from "bun:test";
import type { CheckRun, Deployment, Folder, ForgeKind, PullRequest, RepoStatus } from "@shared/types";
import { checkSummary, ciOverview, groupRepos, inbox, lanes, parsePrHash, pullState, signInNeeded, since } from "./model";

const check = (status: CheckRun["status"], conclusion: CheckRun["conclusion"]): CheckRun => ({ id: 1, name: "c", status, conclusion, url: "", headSha: "" });
const status = (folderId: string, repo: string, fetchedAt = 0, error: string | null = null, forge: ForgeKind = "github"): RepoStatus =>
  ({ folderId, forge, host: `${forge}.com`, repo, pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt, error });
const folder = (id: string, panelId: string): Folder => ({ id, panelId, path: `/${id}`, name: id, isGit: true, remote: null });

test("check summary counts skipped as passing and in-progress as pending", () => {
  const checks = [check("completed", "success"), check("completed", "skipped"), check("completed", "timed_out"), check("in_progress", null)];
  expect(checkSummary(checks)).toEqual({ pass: 2, fail: 1, pending: 1 });
});

test("repos shared by two folders appear once, with the active panel's first", () => {
  const groups = groupRepos(
    [status("f1", "acme/zeta"), status("f2", "acme/api", 5), status("f3", "acme/api", 9)],
    [folder("f1", "p1"), folder("f2", "p2"), folder("f3", "p2")],
    "p1",
  );
  expect(groups.map((g) => [g.repo, g.folders.length, g.inActivePanel])).toEqual([["acme/zeta", 1, true], ["acme/api", 2, false]]);
  expect(groups[1]!.status.folderId).toBe("f3"); // newest fetch wins
});

test("sign-in needed: one entry per host, rejected flagged; other errors don't count", () => {
  expect(signInNeeded([status("a", "o/r", 0, "no token"), status("b", "o/s", 0, "no token"), status("c", "g/x", 0, "token rejected", "gitlab"), status("d", "o/t", 0, "rate limited")]))
    .toEqual([{ forge: "github", host: "github.com", rejected: false }, { forge: "gitlab", host: "gitlab.com", rejected: true }]);
});

test("the same repo name on two hosts stays two repos", () => {
  expect(groupRepos([status("a", "o/r", 1), status("b", "o/r", 1, null, "gitlab")], [], undefined).map((g) => g.key)).toEqual(["github:github.com:o/r", "gitlab:gitlab.com:o/r"]);
});

test("since reads naturally for recent and old times", () => {
  const now = Date.UTC(2026, 11, 16);
  expect(since(now - 5 * 60_000, now)).toBe("5m ago");
  expect(since(now, now)).toBe("just now");
  expect(since(now - 30 * 864e5, now)).toMatch(/^on /);
});

test("PR hash parses folder and number; anything else is null", () => {
  expect(parsePrHash("#/repos/3f2a-9c/pull/76")).toEqual({ folderId: "3f2a-9c", number: 76 });
  expect(parsePrHash("#/repos")).toBeNull();
  expect(parsePrHash("#/repos/f1/pull/7x")).toBeNull();
});

test("CI overview counts a repo shared by two folders once", () => {
  const s = { ...status("f1", "acme/api"), failingRunsOnDefault: [check("completed", "failure")],
    pulls: [{ number: 7, title: "t", author: "a", url: "", branch: "b", headSha: "", draft: false, reviewDecision: null, checks: [check("in_progress", null)], comments: [], unresolvedThreads: 0, updatedAt: 0 }] };
  const o = ciOverview([s, { ...s, folderId: "f2" }]);
  expect(o.failing.map((f) => f.label)).toEqual(["c on default branch"]);
  expect(o.running).toBe(1);
});

const pull = (number: number, o: Partial<PullRequest>): PullRequest =>
  ({ number, title: `pr${number}`, author: "a", url: "", branch: `b${number}`, headSha: "", draft: false, reviewDecision: null, checks: [], comments: [], unresolvedThreads: 0, updatedAt: 0, ...o });
const dep = (environment: string, state: Deployment["state"], createdAt: number): Deployment =>
  ({ id: createdAt, environment, state, ref: "main", sha: "abcdef12", branch: "main", message: null, author: null, url: null, createdAt });

test("inbox: red checks first, then open threads, failed latest deploys, then PRs ready to merge; each repo once", () => {
  const s: RepoStatus = {
    ...status("f1", "acme/api", 1),
    pulls: [
      pull(1, { reviewDecision: "approved", checks: [check("completed", "success")] }),
      pull(2, { unresolvedThreads: 3, convId: "c2" }),
      pull(3, { checks: [check("completed", "failure")] }),
      pull(4, { reviewDecision: "approved", checks: [check("in_progress", null)] }), // still running: not ready
    ],
    deployments: [dep("prod", "failure", 9), dep("prod", "success", 5), dep("staging", "failure", 3), dep("staging", "success", 8)],
  };
  expect(inbox([s, { ...s, folderId: "f2" }]).map((i) => [i.kind, i.title, i.convId])).toEqual([
    ["check", "#3 pr3", null], ["threads", "#2 pr2", "c2"], ["deploy", "Deploy to prod failed", null], ["merge", "#1 pr1", null],
  ]);
  expect(inbox([{ ...s, fetchedAt: 0 }])).toEqual([]);
});

test("lanes: one per environment, newest deploy first", () => {
  expect(lanes([dep("staging", "success", 1), dep("prod", "success", 2), dep("staging", "failure", 3)]).map((l) => [l.environment, l.list.map((d) => d.createdAt)]))
    .toEqual([["staging", [3, 1]], ["prod", [2]]]);
});

test("a pull request in a list says only its worst news", () => {
  const check = (conclusion: string) => ({ status: "completed", conclusion }) as CheckRun;
  const pr = (over: Partial<PullRequest>) => pullState({ checks: [], unresolvedThreads: 0, draft: false, reviewDecision: null, ...over } as PullRequest)?.label;
  expect(pr({ checks: [check("failure"), check("success")], unresolvedThreads: 2, draft: true })).toBe("1 check failing");
  expect(pr({ reviewDecision: "changes_requested", unresolvedThreads: 2 })).toBe("Changes requested");
  expect(pr({ reviewDecision: "approved", unresolvedThreads: 1 })).toBe("1 open review thread");
  expect(pr({ reviewDecision: "approved", checks: [check("success")] })).toBe("Approved");
  expect(pr({})).toBeUndefined();
});
