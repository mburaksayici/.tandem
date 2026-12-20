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
  { id: 4, threadContext: { filePath: "/src/cart.ts" }, comments: [{ id: 1, author: { displayName: "Bob" }, content: "nit", publishedDate: "2026-01-01T12:00:00Z", commentType: "text" }] },
] };

test("snapshot maps an approved PR with its build and a failed default-branch build", async () => {
  const calls: Call[] = [];
  const az = createAzure(fakeFetch([
    ["/threads", threads],
    ["/pullrequests?", { value: [pr()] }],
    ["reasonFilter=pullRequest", { value: [build(5, "succeeded", "refs/pull/7/merge")] }],
    ["branchName=refs%2Fheads%2Fmain", { value: [build(9, "failed", "refs/heads/main"), build(8, "succeeded", "refs/heads/main")] }],
    ["/git/repositories/web?", { id: "r1", defaultBranch: "refs/heads/main" }],
  ], calls));
  const s = await az.snapshot(ref, cred);
  expect(s.defaultBranch).toBe("main");
  expect(s.pulls[0]).toMatchObject({ number: 7, branch: "cart", reviewDecision: "approved", url: "https://dev.azure.com/acme/shop/_git/web/pullrequest/7" });
  expect(s.pulls[0]!.checks.map((c) => c.conclusion)).toEqual(["success"]);
  expect(s.pulls[0]!.comments).toMatchObject([{ author: "Bob", body: "nit", path: "src/cart.ts" }]);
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
