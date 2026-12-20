// DEV ONLY. Fixture GitHub data for screenshots and UI work without a token or a GitHub remote.
// Loaded by github/Page.tsx when `import.meta.env.DEV` and the URL has `?ghfake=1` (data) or `?ghfake=token` (no token yet).
// Statuses attach to the real server's folders, so panel grouping is real.
import type { Folder, ForgeKind, Panel, RepoStatus } from "@shared/types";

const mode = new URLSearchParams(location.search).get("ghfake");
const realFetch = window.fetch.bind(window);
const MIN = 60_000;
const t = (minAgo: number) => Date.now() - minAgo * MIN;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const coderabbit = `## Walkthrough
Adds a Stripe webhook endpoint with signature checks and retries.

| File | Change |
|---|---|
| \`src/webhooks.ts\` | new handler, idempotency keys |
| \`src/billing/retry.ts\` | exponential backoff |

**Actionable comments posted: 2**`;

const HOSTS: [ForgeKind, string][] = [["github", "github.com"], ["gitlab", "gitlab.com"], ["bitbucket", "bitbucket.org"]];

function fixture(folders: Folder[]): RepoStatus[] {
  const repos = ["acme/billing-api", "acme/web", "acme/infra"];
  return folders.slice(0, 3).map((f, i): RepoStatus => {
    const repo = repos[i]!;
    const [forge, host] = HOSTS[i]!;
    const base = { folderId: f.id, forge, host, repo, fetchedAt: t(1), error: mode === "token" ? "no token" : null, pulls: [], failingRunsOnDefault: [], deployments: [] };
    if (mode === "token") return { ...base, fetchedAt: 0 };
    if (i === 1) return { ...base, error: "rate limited", fetchedAt: t(14), pulls: [{
      number: 311, title: "Dashboard: lazy-load charts", author: "dana", url: `https://github.com/${repo}/pull/311`, branch: "perf/lazy-charts",
      draft: false, reviewDecision: "approved", updatedAt: t(300),
      checks: [{ id: 9, name: "build", status: "completed", conclusion: "success", url: "", headSha: "e1" }], comments: [],
    }] };
    if (i === 2) return base;
    return {
      ...base,
      failingRunsOnDefault: [
        { id: 102, name: "e2e / checkout flow", status: "completed", conclusion: "failure", url: `https://github.com/${repo}/actions/runs/102`, headSha: "a3f9c21d" },
        { id: 103, name: "deploy-preview", status: "completed", conclusion: "timed_out", url: `https://github.com/${repo}/actions/runs/103`, headSha: "a3f9c21d" },
      ],
      pulls: [
        {
          number: 42, title: "Add billing webhooks with signature verification", author: "alice", url: `https://github.com/${repo}/pull/42`,
          branch: "feat/webhooks", draft: false, reviewDecision: "changes_requested", updatedAt: t(25),
          checks: [
            { id: 201, name: "test", status: "completed", conclusion: "failure", url: "", headSha: "b2" },
            { id: 202, name: "lint", status: "in_progress", conclusion: null, url: "", headSha: "b2" },
            { id: 203, name: "build", status: "completed", conclusion: "success", url: "", headSha: "b2" },
            { id: 204, name: "typecheck", status: "completed", conclusion: "success", url: "", headSha: "b2" },
          ],
          comments: [
            { id: 301, author: "coderabbitai", isBot: true, body: coderabbit, path: null, url: `https://github.com/${repo}/pull/42#issuecomment-301`, createdAt: t(90) },
            { id: 302, author: "codecov[bot]", isBot: true, body: "Coverage **81.4%** (−0.6%) compared to `main`.", path: null, url: `https://github.com/${repo}/pull/42#issuecomment-302`, createdAt: t(85) },
            { id: 501, author: "bob", isBot: false, body: "Validate the signature **before** parsing the body, otherwise a forged payload reaches `JSON.parse`.", path: "src/webhooks.ts", url: `https://github.com/${repo}/pull/42#discussion_r501`, createdAt: t(40) },
          ],
        },
        {
          number: 44, title: "Retry failed invoice emails", author: "carol", url: `https://github.com/${repo}/pull/44`, branch: "fix/invoice-retry",
          draft: false, reviewDecision: "review_required", updatedAt: t(70),
          checks: [{ id: 210, name: "test", status: "completed", conclusion: "success", url: "", headSha: "c1" }, { id: 211, name: "lint", status: "completed", conclusion: "success", url: "", headSha: "c1" }],
          comments: [{ id: 402, author: "copilot-pull-request-reviewer", isBot: true, body: "Copilot reviewed 3 of 3 changed files and generated 1 comment.", path: null, url: `https://github.com/${repo}/pull/44#pullrequestreview-402`, createdAt: t(65) }],
        },
        { number: 43, title: "WIP: docs for the webhook API", author: "alice", url: `https://github.com/${repo}/pull/43`, branch: "docs/webhooks", draft: true, reviewDecision: null, updatedAt: t(1500), checks: [], comments: [] },
      ],
      deployments: [
        { id: 1, environment: "production", state: "success", ref: "v2.14.0", url: "https://billing.acme.dev", createdAt: t(180) },
        { id: 2, environment: "staging", state: "failure", ref: "main", url: null, createdAt: t(35) },
        { id: 3, environment: "preview-pr-42", state: "in_progress", ref: "feat/webhooks", url: null, createdAt: t(4) },
      ],
    };
  });
}

let statuses: Promise<RepoStatus[]> | null = null;
async function load(): Promise<RepoStatus[]> {
  const headers = { Authorization: "Bearer dev" };
  const base = "http://127.0.0.1:7420";
  const panels = (await (await realFetch(`${base}/api/panels`, { headers })).json()) as Panel[];
  const folders = (await Promise.all(panels.map(async (p) => (await realFetch(`${base}/api/panels/${p.id}/folders`, { headers })).json()))).flat() as Folder[];
  return fixture(folders);
}

window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? "GET";
  if (url.pathname === "/api/repos" && method === "GET") return json(await (statuses ??= load()));
  return realFetch(input, init);
}) as typeof fetch;
