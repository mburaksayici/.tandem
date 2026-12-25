import { expect, test } from "bun:test";
import { createBitbucket, mapStatus } from "./bitbucket";

const ref = { forge: "bitbucket" as const, host: "bitbucket.org", repo: "acme/app" };
const cred = { token: "t0k", username: "ann@example.com" };
const R = "https://api.bitbucket.org/2.0/repositories/acme/app";
const ann = { display_name: "Ann", nickname: "ann" };

function fakeFetch(routes: Record<string, unknown>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const body = routes[url];
    if (body === undefined) return new Response(JSON.stringify({ type: "error", error: { message: "nope" } }), { status: 404 });
    if (body === 401) return new Response("", { status: 401 });
    return new Response(typeof body === "string" ? body : JSON.stringify(body));
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const pull = {
  id: 7, title: "Fix", updated_on: "2026-01-02T00:00:00Z", author: ann, links: { html: { href: "https://bitbucket.org/acme/app/pull-requests/7" } },
  source: { branch: { name: "fix" }, commit: { hash: "abc123" } },
  participants: [{ user: { nickname: "bob" }, role: "REVIEWER", approved: true, state: "approved" }],
};

test("snapshot maps a PR with a failing and a passing status, its review decision, and deployments", async () => {
  const { fn } = fakeFetch({
    [`${R}/pullrequests?state=OPEN&pagelen=20&sort=-updated_on&fields=%2Bvalues.participants`]: { values: [pull] },
    [R]: { mainbranch: { name: "main" } },
    [`${R}/commit/abc123/statuses?pagelen=50`]: { values: [
      { key: "build", name: "Build", state: "SUCCESSFUL", url: "https://ci/1" },
      { key: "test", state: "FAILED" },
    ] },
    [`${R}/pullrequests/7/comments?pagelen=20&sort=-created_on`]: { values: [
      { id: 1, content: { raw: "nit" }, inline: { path: "a.ts", from: null, to: 4 }, user: ann, created_on: "2026-01-01T00:00:00Z" },
      { id: 2, content: { raw: "gone" }, user: ann, created_on: "2026-01-01T00:00:00Z", deleted: true },
      { id: 3, content: { raw: "done" }, inline: { path: "b.ts", to: 1 }, user: ann, created_on: "2026-01-01T00:00:00Z", resolution: { type: "comment_resolution" } },
    ] },
    [`${R}/refs/branches/main`]: { target: { hash: "def" } },
    [`${R}/commit/def/statuses?pagelen=50`]: { values: [{ key: "test", state: "FAILED" }, { key: "lint", state: "INPROGRESS" }] },
    [`${R}/deployments/?sort=-state.started_on&pagelen=10`]: { values: [
      { uuid: "{d1}", environment: { uuid: "{e1}" }, state: { name: "COMPLETED", status: { name: "SUCCESSFUL" }, started_on: "2026-01-01T00:00:00Z" }, release: { name: "#12" },
        deployable: { name: "#12", commit: { hash: "abc123full" }, pipeline: { uuid: "{p12}" } } },
      { uuid: "{d2}", environment: { uuid: "{e1}" }, state: { name: "IN_PROGRESS" }, deployable: { name: "#13", commit: { hash: "fff" }, pipeline: { uuid: "{p13}" } } },
    ] },
    [`${R}/environments/?pagelen=100`]: { values: [{ uuid: "{e1}", name: "Production" }] },
    [`${R}/pipelines/?sort=-created_on&pagelen=100`]: { values: [
      { uuid: "{p12}", target: { ref_type: "branch", ref_name: "main" } },
      { uuid: "{p13}", target: { ref_type: "tag", ref_name: "v1" } },
    ] },
  });
  const s = await createBitbucket(fn).snapshot(ref, cred);
  const p = s.pulls[0]!;
  expect(p).toMatchObject({ number: 7, author: "ann", branch: "fix", headSha: "abc123", reviewDecision: "approved", unresolvedThreads: 1 });
  expect(p.checks.map((c) => [c.name, c.conclusion])).toEqual([["Build", "success"], ["test", "failure"]]);
  expect(p.comments.map((c) => [c.body, c.path, c.line])).toEqual([["nit", "a.ts", 4], ["done", "b.ts", 1]]);
  expect(s.failingRunsOnDefault.map((c) => c.name)).toEqual(["test"]);
  expect(s.deployments).toMatchObject([
    { environment: "Production", state: "success", ref: "#12", sha: "abc123full", branch: "main", message: null, author: null },
    { state: "in_progress", ref: "#13", sha: "fff", branch: null }, // a tag deploy has no branch
  ]);
});

test("pull maps a merged PR and gives each file its hunk text", async () => {
  const diff = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n x\n+y\ndiff --git a/logo.png b/logo.png\nBinary files differ\n";
  const { fn } = fakeFetch({
    [`${R}/pullrequests/7`]: { ...pull, state: "MERGED", description: "why", destination: { branch: { name: "main" } } },
    [`${R}/pullrequests/7/diffstat?pagelen=100`]: { values: [
      { status: "modified", lines_added: 1, lines_removed: 0, new: { path: "a.ts" } },
      { status: "modified", lines_added: 0, lines_removed: 0, new: { path: "logo.png" } },
    ] },
    [`${R}/pullrequests/7/diff`]: diff,
    [`${R}/pullrequests/7/comments?pagelen=100`]: { values: [] },
    [`${R}/pullrequests/7/commits?pagelen=50`]: { values: [] },
    [`${R}/pullrequests/7/activity?pagelen=50`]: { values: [{ update: { state: "MERGED", date: "2026-01-03T00:00:00Z", author: ann } }] },
    [`${R}/commit/abc123/statuses?pagelen=50`]: { values: [] },
  });
  const d = await createBitbucket(fn).pull(ref, 7, cred);
  expect(d).toMatchObject({ state: "merged", base: "main", head: "fix", additions: 1, changedFiles: 2 });
  expect(d.files.map((f) => f.patch)).toEqual(["@@ -1 +1,2 @@\n x\n+y", null]);
  expect(d.timeline).toMatchObject([{ kind: "event", text: "merged this", author: "ann" }]);
});

test("sends Basic auth from email + token, and a 401 becomes 'token rejected'", async () => {
  const { fn, calls } = fakeFetch({ "https://api.bitbucket.org/2.0/user": 401 });
  await expect(createBitbucket(fn).verify("bitbucket.org", cred)).rejects.toThrow(/^token rejected$/);
  const header = (calls[0]?.init?.headers as Record<string, string>).Authorization;
  expect(header).toBe(`Basic ${btoa("ann@example.com:t0k")}`);
});

test("refuses without the account email, and refuses Bitbucket Server hosts", async () => {
  const { fn, calls } = fakeFetch({});
  await expect(createBitbucket(fn).verify("bitbucket.org", { token: "t0k" })).rejects.toThrow(/Atlassian account email/);
  await expect(createBitbucket(fn).verify("git.corp.example", cred)).rejects.toThrow(/Data Center/);
  expect(calls).toHaveLength(0);
});

test("merge maps rebase to fast_forward", async () => {
  const { fn, calls } = fakeFetch({ [`${R}/pullrequests/7/merge`]: { id: 7 } });
  await createBitbucket(fn).merge(ref, 7, "rebase", cred);
  expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ merge_strategy: "fast_forward" });
});

test("pull groups replies under their root comment; only inline roots are resolvable", async () => {
  const c = (id: number, at: string, extra: object = {}) => ({ id, content: { raw: `c${id}` }, user: ann, created_on: `2026-01-0${at}T00:00:00Z`, ...extra });
  const { fn } = fakeFetch({
    [`${R}/pullrequests/7`]: { ...pull, state: "OPEN", destination: { branch: { name: "main" } } },
    [`${R}/pullrequests/7/diffstat?pagelen=100`]: { values: [] },
    [`${R}/pullrequests/7/diff`]: "",
    [`${R}/pullrequests/7/comments?pagelen=100`]: { values: [
      c(1, "1", { inline: { path: "a.ts", to: 3 }, resolution: { type: "comment_resolution" } }),
      c(2, "2"),
      c(3, "4", { parent: { id: 1 } }),
      c(4, "5", { parent: { id: 3 } }), // a reply to a reply still lands in thread 1
    ] },
    [`${R}/pullrequests/7/commits?pagelen=50`]: { values: [] },
    [`${R}/pullrequests/7/activity?pagelen=50`]: { values: [] },
    [`${R}/commit/abc123/statuses?pagelen=50`]: { values: [] },
  });
  const d = await createBitbucket(fn).pull(ref, 7, cred);
  expect(d.threads.map((t) => [t.id, t.path, t.line, t.resolvable, t.resolved, t.comments.map((x) => x.id)])).toEqual([
    ["1", "a.ts", 3, true, true, [1, 3, 4]],
    ["2", null, null, false, false, [2]],
  ]);
});

test("reply posts a child comment and resolve hits the comment's resolve endpoint", async () => {
  const { fn, calls } = fakeFetch({ [`${R}/pullrequests/7/comments`]: { id: 9 }, [`${R}/pullrequests/7/comments/5/resolve`]: { type: "comment_resolution" } });
  const bb = createBitbucket(fn);
  await bb.reply(ref, 7, "5", "fixed", cred);
  await bb.resolve(ref, 7, "5", cred);
  expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ content: { raw: "fixed" }, parent: { id: 5 } });
  expect([calls[1]?.url, calls[1]?.init?.method]).toEqual([`${R}/pullrequests/7/comments/5/resolve`, "POST"]);
});

test("a Pipelines status is identified by its build number, and checkLog reads the failed step's log", async () => {
  const { fn } = fakeFetch({
    [`${R}/pipelines/42/steps/?pagelen=100`]: { values: [
      { uuid: "{s1}", state: { result: { name: "SUCCESSFUL" } } },
      { uuid: "{s2}", state: { result: { name: "FAILED" } } },
    ] },
    [`${R}/pipelines/42/steps/${encodeURIComponent("{s2}")}/log`]: "\x1b[31mnpm ERR!\x1b[0m boom\r\n\n",
  });
  expect(mapStatus({ key: "{x}", state: "FAILED", url: "https://bitbucket.org/acme/app/pipelines/results/42" }, "abc").id).toBe(42);
  expect(mapStatus({ key: "{x}", state: "FAILED", url: "https://bitbucket.org/acme/app/addon/pipelines/home#!/results/42" }, "abc").id).toBe(42);
  expect(await createBitbucket(fn).checkLog(ref, 42, cred)).toBe("npm ERR! boom");
});

test("checkLog on a status that isn't a Pipelines build says so", async () => {
  const { fn } = fakeFetch({});
  await expect(createBitbucket(fn).checkLog(ref, 123456789, cred)).rejects.toThrow(/isn't a Pipelines build/);
});
