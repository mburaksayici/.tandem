import { expect, test } from "bun:test";
import type { CheckRun, Folder, GitHubRepoStatus } from "@shared/types";
import { checkSummary, groupRepos, since, tokenProblem } from "./model";

const check = (status: CheckRun["status"], conclusion: CheckRun["conclusion"]): CheckRun => ({ id: 1, name: "c", status, conclusion, url: "", headSha: "" });
const status = (folderId: string, repo: string, fetchedAt = 0, error: string | null = null): GitHubRepoStatus =>
  ({ folderId, repo, pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt, error });
const folder = (id: string, panelId: string): Folder => ({ id, panelId, path: `/${id}`, name: id, isGit: true, githubRepo: null });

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

test("token problem: rejected beats missing; none when all fine", () => {
  expect(tokenProblem([status("a", "o/r", 0, "no token"), status("b", "o/s", 0, "token rejected")])).toContain("rejected");
  expect(tokenProblem([status("a", "o/r", 0, "no token")])).toBe("");
  expect(tokenProblem([status("a", "o/r", 0, "rate limited")])).toBeNull();
});

test("since reads naturally for recent and old times", () => {
  const now = Date.UTC(2026, 11, 16);
  expect(since(now - 5 * 60_000, now)).toBe("5m ago");
  expect(since(now, now)).toBe("just now");
  expect(since(now - 30 * 864e5, now)).toMatch(/^on /);
});
