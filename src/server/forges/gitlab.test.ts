import { expect, test } from "bun:test";
import { createGitLab } from "./gitlab";

const ref = { forge: "gitlab" as const, host: "gitlab.example.com", repo: "acme/web/api" };
const cred = { token: "glpat-secret" };
const P = "/api/v4/projects/acme%2Fweb%2Fapi";
const mr = {
  iid: 7, title: "Add login", web_url: "https://gitlab.example.com/acme/web/api/-/merge_requests/7", source_branch: "login", target_branch: "main",
  draft: false, author: { username: "dana" }, updated_at: "2026-12-03T17:00:00Z", sha: "abc", detailed_merge_status: "mergeable",
};

/** Fake fetch: routes by path+query, records every call. */
function fake(routes: Record<string, unknown>, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const u = new URL(url);
    const key = Object.keys(routes).find((k) => (u.pathname + u.search).startsWith(k));
    const body = key ? routes[key] : { message: "404 Not Found" };
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: key ? status : 404 });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const note = (id: number, body: string, extra: object = {}) => ({ id, body, system: false, author: { username: "hal" }, created_at: `2026-12-03T16:0${id % 10}:00Z`, ...extra });

test("snapshot maps an MR's failing and passing jobs, skips system notes, counts open threads, maps a deployment", async () => {
  const { fetchFn } = fake({
    [`${P}/merge_requests?`]: [mr],
    [`${P}/merge_requests/7/pipelines`]: [{ id: 50, sha: "abc" }],
    [`${P}/pipelines/50/jobs`]: [
      { id: 1, name: "test", status: "failed", web_url: "j1" },
      { id: 2, name: "lint", status: "success", web_url: "j2" },
    ],
    [`${P}/merge_requests/7/discussions`]: [
      { id: "d1", notes: [note(9, "nit: rename", { resolvable: true, resolved: false, position: { new_path: "a.ts", new_line: 12 } })] },
      { id: "d2", notes: [{ id: 10, body: "added 1 commit", system: true, author: { username: "dana" }, created_at: "2026-12-03T16:30:00Z" }] },
    ],
    [`${P}/deployments`]: [{
      id: 3, status: "failed", ref: "main", sha: "abc123", tag: false, created_at: "2026-12-03T15:00:00Z", environment: { name: "prod", external_url: "https://api.acme.dev" },
      deployable: { commit: { title: "Add login", author_name: "Dana" } }, user: { username: "deployer" },
    }],
    [`${P}/pipelines?ref=main`]: [],
    [P]: { default_branch: "main" },
  });
  const s = await createGitLab(fetchFn).snapshot(ref, cred);
  const pr = s.pulls[0]!;
  expect(pr.checks.map((c) => `${c.name}:${c.status}:${c.conclusion}:${c.headSha}`)).toEqual(["test:completed:failure:abc", "lint:completed:success:abc"]);
  expect(pr.comments.map((c) => `${c.author}:${c.path}:${c.line}:${c.url}`)).toEqual([`hal:a.ts:12:${mr.web_url}#note_9`]);
  expect([pr.headSha, pr.unresolvedThreads]).toEqual(["abc", 1]);
  expect(s.deployments).toEqual([{
    id: 3, environment: "prod", state: "failure", ref: "main", sha: "abc123", branch: "main", message: "Add login", author: "Dana",
    url: "https://api.acme.dev", createdAt: Date.parse("2026-12-03T15:00:00Z"),
  }]);
  expect(s.defaultBranch).toBe("main");
});

test("a deployed tag has no branch and falls back to the deployer when the commit is unknown", async () => {
  const { fetchFn } = fake({
    [`${P}/merge_requests?`]: [],
    [`${P}/deployments`]: [{ id: 4, status: "success", ref: "v1.2.0", sha: "def", tag: true, created_at: "2026-12-03T15:00:00Z", deployable: null, user: { username: "ops" } }],
    [`${P}/pipelines?ref=main`]: [],
    [P]: { default_branch: "main" },
  });
  const [d] = (await createGitLab(fetchFn).snapshot(ref, cred)).deployments;
  expect(d).toMatchObject({ ref: "v1.2.0", sha: "def", branch: null, message: null, author: "ops" });
});

test("pull turns discussions into threads, newest activity first, and drops system-only ones", async () => {
  const { fetchFn } = fake({
    [`${P}/merge_requests/7/diffs`]: [],
    [`${P}/merge_requests/7/notes`]: [],
    [`${P}/merge_requests/7/discussions`]: [
      { id: "aa", notes: [note(1, "fix this", { resolvable: true, resolved: true, position: { new_path: "a.ts", new_line: 3 } }), note(4, "done", { resolvable: true, resolved: true })] },
      { id: "bb", notes: [note(2, "nice work")] },
      { id: "cc", notes: [{ ...note(5, "merged"), system: true }] },
    ],
    [`${P}/merge_requests/7/commits`]: [],
    [`${P}/merge_requests/7/approvals`]: {},
    [`${P}/merge_requests/7/pipelines`]: [],
    [`${P}/merge_requests/7`]: { ...mr, state: "opened", description: null },
  });
  const d = await createGitLab(fetchFn).pull(ref, 7, cred);
  expect(d.threads.map((t) => [t.id, t.path, t.line, t.resolvable, t.resolved, t.comments.map((c) => c.body).join("|")])).toEqual([
    ["aa", "a.ts", 3, true, true, "fix this|done"],
    ["bb", null, null, false, false, "nice work"],
  ]);
});

test("reply posts into the discussion, resolve PUTs resolved=true, a non-hex thread id is refused", async () => {
  const { fetchFn, calls } = fake({ [`${P}/merge_requests/7/discussions/ab12`]: {} });
  const gl = createGitLab(fetchFn);
  await gl.reply(ref, 7, "ab12", "fixed", cred);
  await gl.resolve(ref, 7, "ab12", cred);
  expect(calls.map((c) => `${c.init!.method} ${new URL(c.url).pathname}${new URL(c.url).search}`)).toEqual([
    `POST ${P}/merge_requests/7/discussions/ab12/notes`, `PUT ${P}/merge_requests/7/discussions/ab12?resolved=true`,
  ]);
  expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ body: "fixed" });
  await expect(gl.reply(ref, 7, "../../x", "hi", cred)).rejects.toThrow(/unknown thread/);
  expect(calls).toHaveLength(2);
});

test("checkLog returns the tail of a job's plain-text trace without colour codes", async () => {
  const { fetchFn } = fake({ [`${P}/jobs/42/trace`]: "\x1b[32m$ bun test\x1b[0m\r\n1 fail\n\n" });
  expect(await createGitLab(fetchFn).checkLog(ref, 42, cred)).toBe("$ bun test\n1 fail");
});

test("pull maps a merged MR and counts +/- lines from the diffs", async () => {
  const { fetchFn } = fake({
    [`${P}/merge_requests/7/diffs`]: [
      { old_path: "a.ts", new_path: "a.ts", diff: "@@ -1,2 +1,2 @@\n-old\n+new\n+more\n ctx\n", new_file: false, renamed_file: false, deleted_file: false },
      { old_path: "logo.png", new_path: "logo.png", diff: "", new_file: true, renamed_file: false, deleted_file: false },
    ],
    [`${P}/merge_requests/7/notes`]: [],
    [`${P}/merge_requests/7/discussions`]: [],
    [`${P}/merge_requests/7/commits`]: [{ title: "add login", author_name: "Dana", created_at: "2026-12-03T14:00:00Z" }],
    [`${P}/merge_requests/7/approvals`]: { approved: true, approved_by: [{ user: { username: "hal" } }] },
    [`${P}/merge_requests/7/pipelines`]: [],
    [`${P}/merge_requests/7`]: { ...mr, state: "merged", description: "Adds login", reviewers: [{ username: "hal" }], labels: ["auth"] },
  });
  const d = await createGitLab(fetchFn).pull(ref, 7, cred);
  expect(d.state).toBe("merged");
  expect([d.additions, d.deletions, d.changedFiles]).toEqual([2, 1, 2]);
  expect(d.files[1]).toEqual({ path: "logo.png", status: "added", additions: 0, deletions: 0, patch: null });
  expect(d.reviewDecision).toBe("approved");
  expect(d.reviewers).toEqual(["hal"]);
});

test("a 401 becomes 'token rejected' and the token is sent as PRIVATE-TOKEN", async () => {
  const { fetchFn, calls } = fake({ "/api/v4/user": { message: "401 Unauthorized" } }, 401);
  await expect(createGitLab(fetchFn).verify("gitlab.com", cred)).rejects.toThrow(/^token rejected$/);
  expect((calls[0]!.init!.headers as Record<string, string>)["PRIVATE-TOKEN"]).toBe("glpat-secret");
});

test("merge sends the squash flag; rebase is refused without a request", async () => {
  const { fetchFn, calls } = fake({ [`${P}/merge_requests/7/merge`]: { state: "merged" } });
  const gl = createGitLab(fetchFn);
  await gl.merge(ref, 7, "squash", cred);
  expect(calls[0]!.init!.method).toBe("PUT");
  expect(JSON.parse(String(calls[0]!.init!.body))).toEqual({ squash: true });
  await expect(gl.merge(ref, 7, "rebase", cred)).rejects.toThrow(/squash or merge/);
  expect(calls).toHaveLength(1);
});

test("a host with a path or user part is refused before any request", async () => {
  const { fetchFn, calls } = fake({});
  await expect(createGitLab(fetchFn).verify("gitlab.com@evil.example", cred)).rejects.toThrow(/invalid host/);
  expect(calls).toHaveLength(0);
});
