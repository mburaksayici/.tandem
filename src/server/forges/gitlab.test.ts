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
    return new Response(JSON.stringify(key ? routes[key] : { message: "404 Not Found" }), { status: key ? status : 404 });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

test("snapshot maps an MR's failing and passing jobs, skips system notes, maps a deployment", async () => {
  const { fetchFn } = fake({
    [`${P}/merge_requests?`]: [mr],
    [`${P}/merge_requests/7/pipelines`]: [{ id: 50, sha: "abc" }],
    [`${P}/pipelines/50/jobs`]: [
      { id: 1, name: "test", status: "failed", web_url: "j1" },
      { id: 2, name: "lint", status: "success", web_url: "j2" },
    ],
    [`${P}/merge_requests/7/notes`]: [
      { id: 9, body: "nit: rename", system: false, author: { username: "hal" }, created_at: "2026-12-03T16:00:00Z", position: { new_path: "a.ts" } },
      { id: 10, body: "added 1 commit", system: true, author: { username: "dana" }, created_at: "2026-12-03T16:30:00Z" },
    ],
    [`${P}/deployments`]: [{ id: 3, status: "failed", ref: "main", created_at: "2026-12-03T15:00:00Z", environment: { name: "prod", external_url: "https://api.acme.dev" } }],
    [`${P}/pipelines?ref=main`]: [],
    [P]: { default_branch: "main" },
  });
  const s = await createGitLab(fetchFn).snapshot(ref, cred);
  const pr = s.pulls[0]!;
  expect(pr.checks.map((c) => `${c.name}:${c.status}:${c.conclusion}:${c.headSha}`)).toEqual(["test:completed:failure:abc", "lint:completed:success:abc"]);
  expect(pr.comments.map((c) => `${c.author}:${c.path}:${c.url}`)).toEqual([`hal:a.ts:${mr.web_url}#note_9`]);
  expect(s.deployments).toEqual([{ id: 3, environment: "prod", state: "failure", ref: "main", url: "https://api.acme.dev", createdAt: Date.parse("2026-12-03T15:00:00Z") }]);
  expect(s.defaultBranch).toBe("main");
});

test("pull maps a merged MR and counts +/- lines from the diffs", async () => {
  const { fetchFn } = fake({
    [`${P}/merge_requests/7/diffs`]: [
      { old_path: "a.ts", new_path: "a.ts", diff: "@@ -1,2 +1,2 @@\n-old\n+new\n+more\n ctx\n", new_file: false, renamed_file: false, deleted_file: false },
      { old_path: "logo.png", new_path: "logo.png", diff: "", new_file: true, renamed_file: false, deleted_file: false },
    ],
    [`${P}/merge_requests/7/notes`]: [],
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
