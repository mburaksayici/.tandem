import { expect, test } from "bun:test";
import { createBitbucket } from "./bitbucket";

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
      { id: 1, content: { raw: "nit" }, inline: { path: "a.ts" }, user: ann, created_on: "2026-01-01T00:00:00Z" },
      { id: 2, content: { raw: "gone" }, user: ann, created_on: "2026-01-01T00:00:00Z", deleted: true },
    ] },
    [`${R}/refs/branches/main`]: { target: { hash: "def" } },
    [`${R}/commit/def/statuses?pagelen=50`]: { values: [{ key: "test", state: "FAILED" }, { key: "lint", state: "INPROGRESS" }] },
    [`${R}/deployments/?sort=-state.started_on&pagelen=10`]: { values: [
      { uuid: "{d1}", environment: { uuid: "{e1}" }, state: { name: "COMPLETED", status: { name: "SUCCESSFUL" }, started_on: "2026-01-01T00:00:00Z" }, release: { name: "#12" } },
    ] },
    [`${R}/environments/?pagelen=100`]: { values: [{ uuid: "{e1}", name: "Production" }] },
  });
  const s = await createBitbucket(fn).snapshot(ref, cred);
  const p = s.pulls[0]!;
  expect(p).toMatchObject({ number: 7, author: "ann", branch: "fix", reviewDecision: "approved" });
  expect(p.checks.map((c) => [c.name, c.conclusion])).toEqual([["Build", "success"], ["test", "failure"]]);
  expect(p.comments.map((c) => [c.body, c.path])).toEqual([["nit", "a.ts"]]);
  expect(s.failingRunsOnDefault.map((c) => c.name)).toEqual(["test"]);
  expect(s.deployments).toMatchObject([{ environment: "Production", state: "success", ref: "#12" }]);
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
