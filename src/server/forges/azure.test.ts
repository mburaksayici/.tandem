import { expect, test } from "bun:test";
import { createAzure } from "./azure";

const ref = { forge: "azure" as const, host: "dev.azure.com", repo: "acme/shop/web" };
const cred = { token: "pat" };
type Call = { url: string; init?: RequestInit };

/** Routes by URL substring, first match wins; records every call. */
function fakeFetch(routes: [string, unknown][], calls: Call[] = []) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const hit = routes.find(([part]) => url.includes(part));
    return hit ? Response.json(hit[1]) : new Response("{}", { status: 404 });
  }) as typeof fetch;
}

const pr = (over: object = {}) => ({
  pullRequestId: 7, title: "Add cart", status: "active", createdBy: { displayName: "Ada" }, creationDate: "2026-01-01T00:00:00Z",
  sourceRefName: "refs/heads/cart", targetRefName: "refs/heads/main", mergeStatus: "succeeded",
  reviewers: [{ displayName: "Bob", vote: 10 }], lastMergeSourceCommit: { commitId: "abc" }, repository: { id: "r1" }, ...over,
});
const build = (id: number, result: string, sourceBranch: string) =>
  ({ id, status: "completed", result, sourceBranch, sourceVersion: "abc", definition: { id: 1, name: "ci" } });
const threads = { value: [
  { id: 3, lastUpdatedDate: "2026-01-02T00:00:00Z", comments: [{ id: 1, author: { displayName: "Ada" }, content: "Ada voted 10", publishedDate: "2026-01-02T00:00:00Z", commentType: "system" }] },
  { id: 4, status: "active", threadContext: { filePath: "/src/cart.ts", rightFileStart: { line: 12 } }, comments: [{ id: 1, author: { displayName: "Bob" }, content: "nit", publishedDate: "2026-01-01T12:00:00Z", commentType: "text" }] },
] };

const snapshotRoutes: [string, unknown][] = [
  ["/threads", threads],
  ["/pullrequests?", { value: [pr()] }],
  ["reasonFilter=pullRequest", { value: [build(5, "succeeded", "refs/pull/7/merge")] }],
  ["branchName=refs%2Fheads%2Fmain", { value: [build(9, "failed", "refs/heads/main"), build(8, "succeeded", "refs/heads/main")] }],
  ["/git/repositories/web?", { id: "r1", defaultBranch: "refs/heads/main" }],
];

test("snapshot maps an approved PR with its build and a failed default-branch build", async () => {
  const calls: Call[] = [];
  const az = createAzure(fakeFetch(snapshotRoutes, calls));
  const s = await az.snapshot(ref, cred);
  expect(s.defaultBranch).toBe("main");
  expect(s.pulls[0]).toMatchObject({ number: 7, branch: "cart", reviewDecision: "approved", url: "https://dev.azure.com/acme/shop/_git/web/pullrequest/7" });
  expect(s.pulls[0]!.checks.map((c) => c.conclusion)).toEqual(["success"]);
  expect(s.pulls[0]).toMatchObject({ headSha: "abc", unresolvedThreads: 1 });
  expect(s.pulls[0]!.comments).toMatchObject([{ author: "Bob", body: "nit", path: "src/cart.ts", line: 12 }]);
  expect(s.deployments).toEqual([]); // no Environment access (404) is no deployments, not an error
  expect(s.failingRunsOnDefault.map((c) => c.id)).toEqual([9]);
  expect(calls.every((c) => c.url.includes("api-version=7.1"))).toBe(true);
});

test("pull maps a completed PR to merged with its files", async () => {
  const az = createAzure(fakeFetch([
    ["/iterations/2/changes", { changeEntries: [{ changeType: "add", item: { path: "/src/cart.ts" } }] }],
    ["/iterations", { value: [{ id: 1 }, { id: 2 }] }],
    ["/commits", { value: [{ commitId: "abc", comment: "add cart\n\nbody", author: { name: "Ada", date: "2026-01-01T06:00:00Z" } }] }],
    ["/threads", threads],
    ["/build/builds", { value: [] }],
    ["/pullrequests/7", pr({ status: "completed", closedDate: "2026-01-03T00:00:00Z" })],
  ]));
  const p = await az.pull(ref, 7, cred);
  expect(p).toMatchObject({ state: "merged", base: "main", head: "cart", headSha: "abc", mergeable: "mergeable", changedFiles: 1 });
  expect(p.files).toEqual([{ path: "src/cart.ts", status: "added", additions: 0, deletions: 0, patch: null }]);
  expect(p.timeline.map((e) => e.kind)).toEqual(["commit", "comment", "event", "event"]);
  expect(p.threads).toMatchObject([{ id: "4", path: "src/cart.ts", line: 12, resolved: false, resolvable: true, comments: [{ body: "nit" }] }]);
});

test("snapshot maps environment deployments to their build's commit, skipping other repos' builds", async () => {
  const deployBuild = (id: number, sourceBranch: string, repo: string) => ({
    ...build(id, "succeeded", sourceBranch), sourceVersion: `sha${id}`, repository: { id: repo },
    requestedFor: { displayName: "Ada" }, triggerInfo: { "ci.message": "ship it\n\nbody" },
  });
  const az = createAzure(fakeFetch([
    ["/environments/1/environmentdeploymentrecords", { value: [
      { id: 11, owner: { id: 21 }, result: "succeeded", startTime: "2026-01-02T00:00:00Z" },
      { id: 12, owner: { id: 22 }, result: "failed", startTime: "2026-01-03T00:00:00Z" },
    ] }],
    ["/environments/2/environmentdeploymentrecords", { value: [{ id: 13, owner: { id: 23 }, startTime: "2026-01-04T00:00:00Z" }] }],
    ["/distributedtask/environments?", { value: [{ id: 1, name: "prod" }, { id: 2, name: "staging" }] }],
    ["buildIds=21,22,23", { value: [deployBuild(21, "refs/heads/main", "r1"), deployBuild(22, "refs/tags/v1", "r1"), deployBuild(23, "refs/heads/main", "other")] }],
    ...snapshotRoutes,
  ]));
  const s = await az.snapshot(ref, cred);
  expect(s.deployments).toEqual([
    { id: 12, environment: "prod", state: "failure", ref: "v1", sha: "sha22", branch: null, message: "ship it", author: "Ada",
      url: "https://dev.azure.com/acme/shop/_build/results?buildId=22", createdAt: Date.parse("2026-01-03T00:00:00Z") },
    expect.objectContaining({ id: 11, ref: "main", branch: "main", sha: "sha21", state: "success" }),
  ]);
});

test("reply posts to the thread and resolve marks it fixed", async () => {
  const calls: Call[] = [];
  const az = createAzure(fakeFetch([["/threads/4", {}]], calls));
  await az.reply(ref, 7, "4", "done", cred);
  await az.resolve(ref, 7, "4", cred);
  expect(calls.map((c) => [c.init?.method, new URL(c.url).pathname])).toEqual([
    ["POST", "/acme/shop/_apis/git/repositories/web/pullRequests/7/threads/4/comments"],
    ["PATCH", "/acme/shop/_apis/git/repositories/web/pullRequests/7/threads/4"],
  ]);
  expect(calls.map((c) => JSON.parse(String(c.init!.body)))).toEqual([{ parentCommentId: 1, content: "done", commentType: 1 }, { status: 2 }]);
});

test("checkLog returns the failed step's log without timestamps", async () => {
  const az = createAzure(fakeFetch([
    ["/build/builds/5/timeline", { records: [
      { type: "Task", result: "succeeded", log: { id: 2 } }, { type: "Task", result: "failed", log: { id: 3 } }, { type: "Job", result: "failed", log: { id: 9 } },
    ] }],
    ["/build/builds/5/logs/3", { count: 2, value: ["2026-01-01T00:00:00.1234567Z npm test", "2026-01-01T00:00:01.0000000Z \x1b[31mFAIL\x1b[0m cart"] }],
  ]));
  expect(await az.checkLog(ref, 5, cred)).toBe("npm test\nFAIL cart");
});

test("a bad PAT's 203 HTML sign-in page is token rejected", async () => {
  const html = (async () => new Response("<html>Sign in</html>", { status: 203 })) as unknown as typeof fetch;
  await expect(createAzure(html).snapshot(ref, cred)).rejects.toThrow(/^token rejected$/);
});

test("merge completes the PR with the strategy and its last source commit", async () => {
  const calls: Call[] = [];
  const az = createAzure(fakeFetch([["/pullrequests/7", pr()]], calls));
  await az.merge(ref, 7, "merge", cred);
  const patch = calls.find((c) => c.init?.method === "PATCH")!;
  expect(JSON.parse(String(patch.init!.body))).toEqual({
    status: "completed", lastMergeSourceCommit: { commitId: "abc" }, completionOptions: { mergeStrategy: "noFastForward" },
  });
  expect((patch.init!.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa(":pat")}`);
});
