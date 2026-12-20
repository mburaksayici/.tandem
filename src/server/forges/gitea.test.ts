import { expect, test } from "bun:test";
import { createGitea } from "./gitea";

const ref = { forge: "gitea" as const, host: "codeberg.org", repo: "acme/app" };
const cred = { token: "t0k" };
const user = { login: "ann" };
const R = "https://codeberg.org/api/v1/repos/acme/app";

type Route = (init?: RequestInit) => { status?: number; body: unknown };
function fakeFetch(routes: Record<string, Route | unknown>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = routes[url];
    if (r === undefined) return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
    const { status = 200, body } = typeof r === "function" ? (r as Route)(init) : { body: r };
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const pull = { number: 4, title: "Add login", html_url: "https://codeberg.org/acme/app/pulls/4", updated_at: "2026-01-02T00:00:00Z", user, head: { ref: "login", sha: "abc" } };

test("snapshot maps an open PR with a failing and a passing status, and failing default-branch statuses", async () => {
  const { fn } = fakeFetch({
    [`${R}/pulls?state=open&sort=recentupdate&limit=20`]: [pull],
    [R]: { default_branch: "main" },
    [`${R}/commits/abc/status`]: { statuses: [
      { id: 1, context: "ci/build", status: "success", target_url: "https://ci/1" },
      { id: 2, context: "ci/test", status: "failure" },
    ] },
    [`${R}/issues/4/comments`]: [{ id: 9, body: "looks good", html_url: "u", created_at: "2026-01-01T00:00:00Z", user }],
    [`${R}/branches/main`]: { commit: { id: "def" } },
    [`${R}/commits/def/status`]: { statuses: [{ id: 3, context: "ci/test", status: "error" }, { id: 4, context: "lint", status: "success" }] },
  });
  const s = await createGitea(fn).snapshot(ref, cred);
  const p = s.pulls[0]!;
  expect(p).toMatchObject({ number: 4, author: "ann", branch: "login", draft: false });
  expect(p.checks.map((c) => [c.name, c.conclusion])).toEqual([["ci/build", "success"], ["ci/test", "failure"]]);
  expect(p.comments[0]?.body).toBe("looks good");
  expect(s.failingRunsOnDefault.map((c) => c.name)).toEqual(["ci/test"]);
  expect(s.deployments).toEqual([]);
});

test("pull maps a merged PR and fills patches from the split .diff", async () => {
  const diff = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n";
  const { fn } = fakeFetch({
    [`${R}/pulls/4`]: { ...pull, body: "why", state: "closed", merged: true, mergeable: false, merged_at: "2026-01-03T00:00:00Z", base: { ref: "main" } },
    [`${R}/pulls/4/files?limit=50`]: [{ filename: "a.ts", status: "modified", additions: 1, deletions: 1 }],
    [`${R}/pulls/4.diff`]: diff,
    [`${R}/issues/4/comments`]: [],
    [`${R}/pulls/4/reviews`]: [{ id: 5, state: "APPROVED", user: { login: "bob" }, submitted_at: "2026-01-02T00:00:00Z" }],
    [`${R}/pulls/4/commits?limit=50`]: [],
    [`${R}/commits/abc/status`]: { statuses: null },
  });
  const d = await createGitea(fn).pull(ref, 4, cred);
  expect(d).toMatchObject({ state: "merged", mergeable: "unknown", reviewDecision: "approved", additions: 1, changedFiles: 1 });
  expect(d.files[0]?.patch).toBe("@@ -1 +1 @@\n-x\n+y");
  expect(d.timeline.map((e) => e.text)).toEqual(["approved", "merged this"]);
});

test("a 401 becomes 'token rejected' and the token is sent as a token header", async () => {
  const { fn, calls } = fakeFetch({ "https://codeberg.org/api/v1/user": () => ({ status: 401, body: { message: "bad" } }) });
  await expect(createGitea(fn).verify("codeberg.org", cred)).rejects.toThrow(/^token rejected$/);
  expect((calls[0]?.init?.headers as Record<string, string>).Authorization).toBe("token t0k");
});

test("merge posts the chosen method as Do", async () => {
  const { fn, calls } = fakeFetch({ [`${R}/pulls/4/merge`]: "" });
  await createGitea(fn).merge(ref, 4, "rebase", cred);
  expect(calls[0]?.init?.method).toBe("POST");
  expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ Do: "rebase" });
});

test("a repo that is not owner/name is refused before any request", async () => {
  const { fn, calls } = fakeFetch({});
  await expect(createGitea(fn).snapshot({ ...ref, repo: "acme/../admin" }, cred)).rejects.toThrow(/owner\/name/);
  expect(calls).toHaveLength(0);
});
