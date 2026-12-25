// Gitea / Forgejo (and codeberg.org) REST v1 -> shared forge types.
import { z } from "zod";
import type { CheckRun, PullDetail, PullRequest, ReviewComment, ReviewThread } from "@shared/types";
import { httpJson, quoteReply, type Credential, type Forge } from "./types";

// ---- shared with bitbucket.ts ----

/** "owner/name" -> encoded path; refuses anything else so a crafted remote can't walk to other API paths. */
export function repoPath(repo: string): string {
  const parts = repo.split("/");
  if (parts.length !== 2 || parts.some((p) => !p || p === "." || p === "..")) throw new Error(`not an owner/name repo: ${repo}`);
  return parts.map(encodeURIComponent).join("/");
}

/** A unified diff split per file (keyed by new path) into hunk text only, like GitHub's `patch`. Binary files have no hunks -> absent. */
export function splitDiff(diff: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const chunk of diff.split(/^(?=diff --git )/m)) {
    // shortcut: a path containing " b/" splits wrong; parse "+++ b/" lines if that shows up
    const path = /^diff --git a\/.+? b\/(.+)$/m.exec(chunk)?.[1];
    const hunk = chunk.indexOf("\n@@");
    if (path && hunk >= 0) out.set(path, chunk.slice(hunk + 1).replace(/\n$/, ""));
  }
  return out;
}

// StatusContext-style checks have no numeric id everywhere; a stable hash keeps React keys steady.
export const hashId = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 0) >>> 0;
export const isFailing = (c: CheckRun) => c.conclusion === "failure" || c.conclusion === "timed_out";

// ---- response schemas (trust boundary): only the fields we read ----
const zUser = z.object({ login: z.string() }).nullable().optional();
const zPull = z.object({
  number: z.number(), title: z.string(), html_url: z.string(), updated_at: z.string(),
  draft: z.boolean().optional(), user: zUser, head: z.object({ ref: z.string(), sha: z.string() }),
});
const zPullFull = zPull.extend({
  body: z.string().nullable(), state: z.string(), merged: z.boolean(), mergeable: z.boolean().nullable().optional(), merged_at: z.string().nullable().optional(),
  base: z.object({ ref: z.string() }), additions: z.number().optional(), deletions: z.number().optional(), changed_files: z.number().optional(),
  labels: z.array(z.object({ name: z.string() })).nullable().optional(),
  requested_reviewers: z.array(z.object({ login: z.string() })).nullable().optional(),
  merged_by: zUser,
});
const zStatus = z.object({ statuses: z.array(z.object({ id: z.number(), context: z.string(), status: z.string(), target_url: z.string().nullable().optional() })).nullable() });
const zComment = z.object({ id: z.number(), body: z.string(), html_url: z.string(), created_at: z.string(), user: zUser });
const zReview = z.object({
  id: z.number(), state: z.string(), body: z.string().nullable().optional(), html_url: z.string().optional(), submitted_at: z.string().nullable().optional(),
  dismissed: z.boolean().optional(), user: zUser, comments_count: z.number().optional(),
});
// position: line in the new file; original_position: in the old one (a comment on a removed line)
const zReviewComment = z.object({
  id: z.number(), body: z.string(), user: zUser, resolver: zUser, pull_request_review_id: z.number(), path: z.string(),
  position: z.number().nullable().optional(), original_position: z.number().nullable().optional(), html_url: z.string().optional(), created_at: z.string(),
});
const zCommit = z.object({
  sha: z.string(), html_url: z.string().optional(), author: zUser,
  commit: z.object({ message: z.string(), author: z.object({ name: z.string(), date: z.string() }).nullable().optional() }),
});
const zFile = z.object({ filename: z.string(), status: z.string(), additions: z.number(), deletions: z.number() });

// ---- pure mapping ----
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);
const login = (u: z.infer<typeof zUser>) => u?.login ?? "ghost";

export function mapStatus(s: z.infer<typeof zStatus>["statuses"], headSha: string): CheckRun[] {
  return (s ?? []).map((st) => {
    const state = st.status.toLowerCase(); // pending | success | error | failure | warning
    const done = state !== "pending";
    return {
      id: st.id, name: st.context, status: done ? "completed" : "queued", headSha, url: st.target_url ?? "",
      conclusion: !done ? null : state === "success" ? "success" : state === "warning" ? "neutral" : "failure",
    };
  });
}

const mapComment = (c: z.infer<typeof zComment>): ReviewComment => ({
  id: c.id, author: login(c.user), isBot: /\[bot\]$/.test(login(c.user)), body: c.body, path: null, line: null, url: c.html_url, createdAt: ms(c.created_at),
});

const single = (id: string, c: ReviewComment): ReviewThread => ({ id, path: null, line: null, resolved: false, resolvable: false, comments: [c] });

/** Inline comments grouped by (path, line), as Gitea's own UI groups a conversation. Resolved when anyone resolved it. */
function inlineThreads(comments: z.infer<typeof zReviewComment>[], prUrl: string): ReviewThread[] {
  const byPlace = new Map<string, ReviewThread>();
  for (const c of [...comments].sort((a, b) => ms(a.created_at) - ms(b.created_at))) {
    if (!c.body.trim()) continue;
    const line = c.position || c.original_position || null;
    const key = `${c.path}\0${line}`;
    const t = byPlace.get(key) ?? { id: `r:${c.pull_request_review_id}:${c.id}`, path: c.path, line, resolved: false, resolvable: false, comments: [] };
    t.resolved ||= !!c.resolver;
    t.comments.push({ id: c.id, author: login(c.user), isBot: /\[bot\]$/.test(login(c.user)), body: c.body, path: c.path, line, url: c.html_url ?? prUrl, createdAt: ms(c.created_at) });
    byPlace.set(key, t);
  }
  return [...byPlace.values()];
}

function decision(reviews: z.infer<typeof zReview>[], requested: number): PullRequest["reviewDecision"] {
  const latest = new Map<string, string>(); // reviews come oldest first; last word per reviewer counts
  for (const r of reviews) if (!r.dismissed && (r.state === "APPROVED" || r.state === "REQUEST_CHANGES")) latest.set(login(r.user), r.state);
  const states = [...latest.values()];
  return states.includes("REQUEST_CHANGES") ? "changes_requested" : states.includes("APPROVED") ? "approved" : requested ? "review_required" : null;
}

const REVIEW_WORDS: Record<string, string> = { APPROVED: "approved", REQUEST_CHANGES: "requested changes", COMMENT: "reviewed" };

export function mapPullDetail(
  repo: string, p: z.infer<typeof zPullFull>, files: z.infer<typeof zFile>[], patches: Map<string, string>, checks: CheckRun[],
  comments: z.infer<typeof zComment>[], reviews: z.infer<typeof zReview>[], commits: z.infer<typeof zCommit>[],
  inline: z.infer<typeof zReviewComment>[] = [],
): PullDetail {
  const requested = (p.requested_reviewers ?? []).map((r) => r.login);
  const submitted = reviews.filter((r) => r.state !== "PENDING" && r.state !== "REQUEST_REVIEW");
  const reviewComments = submitted.filter((r) => r.body?.trim()).map((r): ReviewComment => ({
    id: r.id, author: login(r.user), isBot: false, body: r.body!, path: null, line: null, url: r.html_url ?? p.html_url, createdAt: ms(r.submitted_at),
  }));
  const threads = [
    ...comments.filter((c) => c.body.trim()).map((c) => single(`c:${c.id}`, mapComment(c))),
    ...reviewComments.map((c) => single(`r:${c.id}`, c)),
    ...inlineThreads(inline, p.html_url),
  ].sort((a, b) => b.comments.at(-1)!.createdAt - a.comments.at(-1)!.createdAt);
  const timeline: PullDetail["timeline"] = [
    ...commits.map((c) => ({ kind: "commit" as const, text: c.commit.message.split("\n")[0] ?? "", author: c.author?.login ?? c.commit.author?.name ?? "unknown", url: c.html_url ?? null, at: ms(c.commit.author?.date) })),
    ...comments.map((c) => ({ kind: "comment" as const, text: c.body, author: login(c.user), url: c.html_url, at: ms(c.created_at) })),
    ...submitted.map((r) => {
      const verb = REVIEW_WORDS[r.state] ?? "reviewed";
      return { kind: "review" as const, text: r.body?.trim() ? `${verb}: ${r.body}` : verb, author: login(r.user), url: r.html_url ?? null, at: ms(r.submitted_at) };
    }),
    ...(p.merged && p.merged_at ? [{ kind: "event" as const, text: "merged this", author: login(p.merged_by), url: null, at: ms(p.merged_at) }] : []),
  ];
  const open = p.state === "open";
  return {
    repo, number: p.number, title: p.title, url: p.html_url, author: login(p.user),
    state: p.merged ? "merged" : !open ? "closed" : p.draft ? "draft" : "open",
    body: p.body ?? "", base: p.base.ref, head: p.head.ref, headSha: p.head.sha,
    additions: p.additions ?? files.reduce((n, f) => n + f.additions, 0),
    deletions: p.deletions ?? files.reduce((n, f) => n + f.deletions, 0),
    changedFiles: p.changed_files ?? files.length,
    // Gitea's mergeable is a plain boolean, and false on closed PRs too
    mergeable: p.mergeable ? "mergeable" : open && p.mergeable === false ? "conflicting" : "unknown",
    reviewDecision: decision(reviews, requested.length),
    reviewers: [...new Set([...submitted.map((r) => login(r.user)), ...requested])],
    labels: (p.labels ?? []).map((l) => l.name),
    checks,
    threads,
    timeline: timeline.sort((a, b) => a.at - b.at),
    files: files.map((f) => ({ path: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: patches.get(f.filename) ?? null })),
    updatedAt: ms(p.updated_at),
  };
}

// ---- the forge ----
export function createGitea(fetchFn: typeof fetch = fetch): Forge {
  const LABEL = "Gitea";
  async function call<T extends z.ZodTypeAny>(schema: T, host: string, cred: Credential, path: string, init: Parameters<typeof httpJson>[3] = {}): Promise<z.infer<T>> {
    const body = await httpJson(fetchFn, LABEL, `https://${host}/api/v1${path}`, { ...init, headers: { Authorization: `token ${cred.token}`, ...init.headers } });
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new Error(`${LABEL}: unexpected response from ${path.split("?")[0]}`);
    return parsed.data;
  }

  return {
    kind: "gitea", label: "Gitea / Forgejo", defaultHost: null,

    async verify(host, cred) {
      return (await call(z.object({ login: z.string() }), host, cred, "/user")).login;
    },

    async snapshot(ref, cred) {
      const r = `/repos/${repoPath(ref.repo)}`;
      const get = <T extends z.ZodTypeAny>(schema: T, path: string) => call(schema, ref.host, cred, `${r}${path}`);
      const [pulls, repo] = await Promise.all([
        get(z.array(zPull), "/pulls?state=open&sort=recentupdate&limit=20"),
        get(z.object({ default_branch: z.string() }), ""),
      ]);
      const branchPath = repo.default_branch.split("/").map(encodeURIComponent).join("/");
      const [mapped, failing] = await Promise.all([
        Promise.all(pulls.map(async (p): Promise<PullRequest> => {
          const [status, comments] = await Promise.all([
            get(zStatus, `/commits/${p.head.sha}/status`),
            get(z.array(zComment), `/issues/${p.number}/comments`),
          ]);
          return {
            number: p.number, title: p.title, author: login(p.user), url: p.html_url, branch: p.head.ref, headSha: p.head.sha, draft: p.draft ?? false,
            reviewDecision: null, // shortcut: needs one more call per PR (/reviews); fetch it if the list should show approvals
            checks: mapStatus(status.statuses, p.head.sha),
            comments: comments.filter((c) => c.body.trim()).map(mapComment).sort((a, b) => b.createdAt - a.createdAt),
            unresolvedThreads: 0, // Gitea has no API to resolve, so nothing here is "open" for tandem to act on
            updatedAt: ms(p.updated_at),
          };
        })),
        repo.default_branch // empty on a repo with no commits yet
          ? get(z.object({ commit: z.object({ id: z.string() }) }), `/branches/${branchPath}`)
            .then((b) => get(zStatus, `/commits/${b.commit.id}/status`).then((s) => mapStatus(s.statuses, b.commit.id).filter(isFailing)))
          : [],
      ]);
      return { forge: "gitea", host: ref.host, repo: ref.repo, defaultBranch: repo.default_branch, pulls: mapped, failingRunsOnDefault: failing, deployments: [], fetchedAt: Date.now() };
    },

    async pull(ref, number, cred) {
      const r = `/repos/${repoPath(ref.repo)}`;
      const get = <T extends z.ZodTypeAny>(schema: T, path: string) => call(schema, ref.host, cred, `${r}${path}`);
      // /files has no patch text; the whole .diff, split per file, fills it in
      const [p, files, diff, comments, reviews, commits] = await Promise.all([
        get(zPullFull, `/pulls/${number}`),
        // shortcut: first page of files/commits only (server max, usually 50); page through if PRs that big show up
        get(z.array(zFile), `/pulls/${number}/files?limit=50`),
        get(z.string(), `/pulls/${number}.diff`).catch(() => ""), // a huge or unavailable diff only costs the patches
        get(z.array(zComment), `/issues/${number}/comments`),
        get(z.array(zReview), `/pulls/${number}/reviews`),
        get(z.array(zCommit), `/pulls/${number}/commits?limit=50`),
      ]);
      const [status, inline] = await Promise.all([
        get(zStatus, `/commits/${p.head.sha}/status`),
        Promise.all(reviews.filter((v) => (v.comments_count ?? 1) > 0).map((v) => get(z.array(zReviewComment), `/pulls/${number}/reviews/${v.id}/comments`))),
      ]);
      return mapPullDetail(ref.repo, p, files, splitDiff(diff), mapStatus(status.statuses, p.head.sha), comments, reviews, commits, inline.flat());
    },

    async merge(ref, number, method, cred) {
      await call(z.unknown(), ref.host, cred, `/repos/${repoPath(ref.repo)}/pulls/${number}/merge`, { method: "POST", json: { Do: method } });
    },

    async comment(ref, number, body, cred) {
      await call(z.unknown(), ref.host, cred, `/repos/${repoPath(ref.repo)}/issues/${number}/comments`, { method: "POST", json: { body } });
    },

    // Gitea has no API to reply inside a review conversation, so every reply is a PR comment quoting the thread's first comment.
    async reply(ref, number, threadId, body, cred) {
      const r = `/repos/${repoPath(ref.repo)}`;
      const m = /^(?:c:(\d+)|r:(\d+)(?::(\d+))?)$/.exec(threadId); // c:<comment> | r:<review> | r:<review>:<inline comment>
      if (!m) throw new Error(`${LABEL}: unknown thread "${threadId}"`);
      const quoted = m[1] ? (await call(zComment, ref.host, cred, `${r}/issues/comments/${m[1]}`)).body
        : !m[3] ? (await call(zReview, ref.host, cred, `${r}/pulls/${number}/reviews/${m[2]}`)).body ?? ""
        : (await call(z.array(zReviewComment), ref.host, cred, `${r}/pulls/${number}/reviews/${m[2]}/comments`)).find((c) => c.id === Number(m[3]))?.body;
      if (quoted === undefined) throw new Error(`${LABEL}: that comment is gone`);
      await call(z.unknown(), ref.host, cred, `${r}/issues/${number}/comments`, { method: "POST", json: { body: quoteReply(quoted, body) } });
    },

    async resolve() {
      throw new Error(`${LABEL} can't resolve threads`);
    },

    async checkLog() {
      // shortcut: checks are commit statuses, whose id is not an Actions job id; map Actions jobs (/actions/jobs/{id}/logs, Gitea >= 1.24) if users ask.
      throw new Error(`${LABEL}: open the log on the web`);
    },
  };
}
