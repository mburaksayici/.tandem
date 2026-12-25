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
      headSha: "e1", draft: false, reviewDecision: "approved", updatedAt: t(300), unresolvedThreads: 0,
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
          branch: "feat/webhooks", headSha: "b2", draft: false, reviewDecision: "changes_requested", updatedAt: t(25), unresolvedThreads: 2,
          checks: [
            { id: 201, name: "test", status: "completed", conclusion: "failure", url: "", headSha: "b2" },
            { id: 202, name: "lint", status: "in_progress", conclusion: null, url: "", headSha: "b2" },
            { id: 203, name: "build", status: "completed", conclusion: "success", url: "", headSha: "b2" },
            { id: 204, name: "typecheck", status: "completed", conclusion: "success", url: "", headSha: "b2" },
          ],
          comments: [
            { id: 301, author: "coderabbitai", isBot: true, body: coderabbit, path: null, line: null, url: `https://github.com/${repo}/pull/42#issuecomment-301`, createdAt: t(90) },
            { id: 302, author: "codecov[bot]", isBot: true, body: "Coverage **81.4%** (−0.6%) compared to `main`.", path: null, line: null, url: `https://github.com/${repo}/pull/42#issuecomment-302`, createdAt: t(85) },
            { id: 501, author: "bob", isBot: false, body: "Validate the signature **before** parsing the body, otherwise a forged payload reaches `JSON.parse`.", path: "src/webhooks.ts", line: null, url: `https://github.com/${repo}/pull/42#discussion_r501`, createdAt: t(40) },
          ],
        },
        {
          number: 44, title: "Retry failed invoice emails", author: "carol", url: `https://github.com/${repo}/pull/44`, branch: "fix/invoice-retry", headSha: "c1",
          draft: false, reviewDecision: "review_required", updatedAt: t(70), unresolvedThreads: 0,
          checks: [{ id: 210, name: "test", status: "completed", conclusion: "success", url: "", headSha: "c1" }, { id: 211, name: "lint", status: "completed", conclusion: "success", url: "", headSha: "c1" }],
          comments: [{ id: 402, author: "copilot-pull-request-reviewer", isBot: true, body: "Copilot reviewed 3 of 3 changed files and generated 1 comment.", path: null, line: null, url: `https://github.com/${repo}/pull/44#pullrequestreview-402`, createdAt: t(65) }],
        },
        { number: 43, title: "WIP: docs for the webhook API", author: "alice", url: `https://github.com/${repo}/pull/43`, branch: "docs/webhooks", headSha: "", draft: true, reviewDecision: null, updatedAt: t(1500), checks: [], comments: [], unresolvedThreads: 0 },
      ],
      deployments: [
        { id: 1, environment: "production", state: "success", ref: "v2.14.0", sha: "9f8e7d6c5b4a", branch: null, message: "Release v2.14.0 (#40)", author: "alice", behind: 3, pull: 40, url: "https://billing.acme.dev", createdAt: t(180) },
        { id: 4, environment: "production", state: "success", ref: "v2.13.2", sha: "1a2b3c4d5e6f", branch: null, message: "Release v2.13.2", author: "alice", url: "https://billing.acme.dev", createdAt: t(4000) },
        { id: 2, environment: "staging", state: "failure", ref: "main", sha: "a3f9c21d00", branch: "main", message: "Retry failed invoice emails (#44)", author: "carol", behind: 0, pull: 44, url: null, createdAt: t(35) },
        { id: 3, environment: "preview-pr-42", state: "in_progress", ref: "feat/webhooks", sha: "b2b2b2b2", branch: "feat/webhooks", message: "Verify signatures first", author: "alice", url: null, createdAt: t(4) },
      ],
    };
  });
}

let statuses: Promise<RepoStatus[]> | null = null;
async function load(): Promise<RepoStatus[]> {
  const headers = { Authorization: `Bearer ${window.__TANDEM__?.token ?? "dev"}` };
  const base = `http://127.0.0.1:${window.__TANDEM__?.port ?? 7420}`;
  const panels = (await (await realFetch(`${base}/api/panels`, { headers })).json()) as Panel[];
  const folders = (await Promise.all(panels.map(async (p) => (await realFetch(`${base}/api/panels/${p.id}/folders`, { headers })).json()))).flat() as Folder[];
  return fixture(folders);
}

window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? "GET";
  if (url.pathname === "/api/repos" && method === "GET") return json(await (statuses ??= load()));
  const pr = /^\/api\/repos\/([\w-]+)\/pulls\/(\d+)$/.exec(url.pathname);
  if (pr && method === "GET") return json(pullDetail(Number(pr[2])));
  return realFetch(input, init);
}) as typeof fetch;

const rabbit = (text: string, hint: string) => `_⚠️ Potential issue_\n\n${text}\n\n<details>\n<summary>🤖 Prompt for AI Agents</summary>\n\n\`\`\`\n${hint}\n\`\`\`\n\n</details>`;

/** One PR in full with review threads: two open bot threads, a human one, a resolved one and a top-level comment. */
function pullDetail(number: number) {
  const repo = "acme/billing-api";
  const c = (id: number, author: string, isBot: boolean, body: string, path: string | null, line: number | null, ago: number) =>
    ({ id, author, isBot, body, path, line, url: `https://github.com/${repo}/pull/${number}#discussion_r${id}`, createdAt: t(ago) });
  return {
    repo, number, title: "Add billing webhooks with signature verification", url: `https://github.com/${repo}/pull/${number}`, author: "alice",
    state: "open", body: "Adds `/webhooks/stripe` with signature checks and idempotent retries.", base: "main", head: "feat/webhooks", headSha: "b2b2b2b2",
    additions: 412, deletions: 37, changedFiles: 9, mergeable: "mergeable", reviewDecision: "changes_requested", reviewers: ["bob", "coderabbitai"], labels: ["billing"],
    checks: [
      { id: 201, name: "test", status: "completed", conclusion: "failure", url: "", headSha: "b2b2b2b2" },
      { id: 203, name: "build", status: "completed", conclusion: "success", url: "", headSha: "b2b2b2b2" },
    ],
    threads: [
      { id: "PRRT_1", path: "src/webhooks.ts", line: 48, resolved: false, resolvable: true, comments: [c(601, "coderabbitai", true, rabbit("**The signature is checked after `JSON.parse`.** A forged payload reaches the parser first.", "In src/webhooks.ts around line 48, verify the Stripe signature on the raw body before parsing it."), "src/webhooks.ts", 48, 50)] },
      { id: "PRRT_2", path: "src/billing/retry.ts", line: 12, resolved: false, resolvable: true, comments: [c(602, "coderabbitai", true, rabbit("**Retries never stop** when the API keeps returning 500.", "In src/billing/retry.ts line 12, cap retries at 5 with exponential backoff."), "src/billing/retry.ts", 12, 49)] },
      { id: "PRRT_3", path: "src/webhooks.ts", line: 90, resolved: false, resolvable: true, comments: [c(603, "bob", false, "Could this reuse `idempotencyKey()` from billing?", "src/webhooks.ts", 90, 30), c(604, "alice", false, "Good call, will do.", "src/webhooks.ts", 90, 20)] },
      { id: "PRRT_4", path: "src/webhooks.ts", line: 3, resolved: true, resolvable: true, comments: [c(605, "coderabbitai", true, "🧹 Nitpick: unused import.", "src/webhooks.ts", 3, 200)] },
      { id: "c:301", path: null, line: null, resolved: false, resolvable: false, comments: [c(301, "codecov[bot]", true, "Coverage **81.4%** (−0.6%) compared to `main`.", null, null, 85)] },
    ],
    timeline: [], files: [], updatedAt: t(20), forge: "github", host: "github.com", convId: null,
  };
}
