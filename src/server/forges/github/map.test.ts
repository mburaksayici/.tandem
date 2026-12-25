import { expect, test } from "bun:test";
import fixture from "./fixtures/repo.json";
import { mapRepo, zRepoResponse } from "./map";

const snap = () => mapRepo({ forge: "github", host: "github.com", repo: "acme/api" }, zRepoResponse.parse(fixture).data!.repository!, 1000);

test("fixture passes the response schema", () => {
  expect(zRepoResponse.safeParse(fixture).success).toBe(true);
});

test("default branch keeps only failing checks", () => {
  const s = snap();
  expect(s.defaultBranch).toBe("main");
  expect(s.failingRunsOnDefault).toEqual([
    { id: 102, name: "e2e", status: "completed", conclusion: "failure", url: "https://github.com/acme/api/runs/102", headSha: "aaaa111" },
  ]);
});

test("pull request maps branch, draft, review decision and checks", () => {
  const [pr, draft] = snap().pulls;
  expect(pr).toMatchObject({ number: 42, author: "alice", branch: "feat/webhooks", draft: false, reviewDecision: "changes_requested", updatedAt: Date.parse("2026-12-15T10:00:00Z") });
  expect(pr!.checks.map((c) => [c.name, c.status, c.conclusion, c.headSha])).toEqual([
    ["test", "completed", "failure", "bbbb222"],
    ["lint", "in_progress", null, "bbbb222"],
    ["sonarcloud", "completed", "failure", "bbbb222"],
  ]);
  expect(pr).toMatchObject({ headSha: "bbbb2220000", unresolvedThreads: 1 });
  expect(draft).toMatchObject({ author: "ghost", draft: true, reviewDecision: null, checks: [], headSha: "", unresolvedThreads: 0 });
});

test("comments merge issue, review and inline comments, newest first, bots flagged, empty approvals dropped", () => {
  const comments = snap().pulls[0]!.comments;
  expect(comments.map((c) => [c.author, c.isBot, c.path])).toEqual([
    ["bob", false, "src/webhooks.ts"],
    ["copilot-pull-request-reviewer", true, null],
    ["codecov[bot]", true, null],
    ["coderabbitai", true, null],
  ]);
});

test("deployments use the latest status, else the deployment state", () => {
  expect(snap().deployments).toEqual([
    { id: 901, environment: "production", state: "success", ref: "main", sha: "aaaa1110000", branch: "main", message: "Ship webhooks (#40)", author: "alice", url: "https://api.acme.dev", createdAt: Date.parse("2026-12-15T08:00:00Z") },
    { id: 902, environment: "preview", state: "in_progress", ref: "bbbb222", sha: "bbbb2220000", branch: null, message: null, author: null, url: null, createdAt: Date.parse("2026-12-15T09:00:00Z") },
  ]);
});

test("status context ids are stable across polls", () => {
  expect(snap().pulls[0]!.checks[2]!.id).toBe(snap().pulls[0]!.checks[2]!.id);
});
