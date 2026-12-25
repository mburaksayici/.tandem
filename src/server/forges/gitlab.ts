// GitLab (gitlab.com and self-hosted) over REST v4: merge requests, pipeline jobs, notes, deployments.
import { z } from "zod";
import type { CheckRun, Deployment, PullDetail, PullRequest, RepoRef, ReviewComment, ReviewThread } from "@shared/types";
import { httpJson, logTail, type Credential, type Forge, type RepoSnapshot } from "./types";

// ---- response schemas (trust boundary): only the fields we read ----
const zUser = z.object({ username: z.string(), bot: z.boolean().optional() }).nullable().optional();
const zMr = z.object({
  iid: z.number(), title: z.string(), web_url: z.string(), source_branch: z.string(), target_branch: z.string(),
  draft: z.boolean().optional(), work_in_progress: z.boolean().optional(), author: zUser, updated_at: z.string(), sha: z.string().nullable(),
  detailed_merge_status: z.string().optional(), merge_status: z.string().optional(),
});
const zMrDetail = zMr.extend({
  description: z.string().nullable(), state: z.string(), has_conflicts: z.boolean().optional(),
  reviewers: z.array(z.object({ username: z.string() })).optional(), labels: z.array(z.string()).optional(),
});
const zPipelines = z.array(z.object({ id: z.number(), sha: z.string() }));
const zJobs = z.array(z.object({ id: z.number(), name: z.string(), status: z.string(), web_url: z.string(), allow_failure: z.boolean().optional() }));
const zNotes = z.array(z.object({
  id: z.number(), body: z.string(), system: z.boolean(), author: zUser, created_at: z.string(),
  resolvable: z.boolean().optional(), resolved: z.boolean().optional(),
  position: z.object({ new_path: z.string().nullable().optional(), new_line: z.number().nullable().optional() }).nullable().optional(),
}));
const zDiscussions = z.array(z.object({ id: z.string(), notes: zNotes }));
const zDeployments = z.array(z.object({
  id: z.number(), status: z.string(), ref: z.string(), sha: z.string().nullable().optional(), tag: z.boolean().optional(), created_at: z.string(),
  environment: z.object({ name: z.string(), external_url: z.string().nullable().optional() }).nullable().optional(),
  deployable: z.object({ commit: z.object({ title: z.string(), author_name: z.string() }).nullable().optional() }).nullable().optional(),
  user: zUser,
}));
const zDiffs = z.array(z.object({
  old_path: z.string(), new_path: z.string(), diff: z.string(),
  new_file: z.boolean(), renamed_file: z.boolean(), deleted_file: z.boolean(),
}));
const zCommits = z.array(z.object({ title: z.string(), author_name: z.string(), created_at: z.string(), web_url: z.string().optional() }));
const zApprovals = z.object({ approved: z.boolean().optional(), approved_by: z.array(z.object({ user: zUser })).optional() });

type Mr = z.infer<typeof zMr>;
type Note = z.infer<typeof zNotes>[number];
type Discussion = z.infer<typeof zDiscussions>[number];

const ms = (iso: string) => Date.parse(iso);
const login = (u: z.infer<typeof zUser>) => u?.username ?? "ghost";
// Project and group access tokens act as users named project_<id>_bot[_<hash>].
const isBot = (u: z.infer<typeof zUser>) => !!u?.bot || /_bot(_[0-9a-f]+)?$/.test(u?.username ?? "");

function checkOf(j: z.infer<typeof zJobs>[number], headSha: string): CheckRun {
  const s = j.status; // created pending running success failed canceled skipped manual scheduled waiting_for_resource preparing
  const done = ["success", "failed", "canceled", "skipped", "manual"].includes(s);
  const conclusion = !done ? null
    : s === "failed" ? (j.allow_failure ? "neutral" : "failure") // allowed failures are warnings in GitLab
    : s === "canceled" ? "cancelled" : s === "manual" ? "action_required" : s === "skipped" ? "skipped" : "success";
  return { id: j.id, name: j.name, status: done ? "completed" : s === "running" ? "in_progress" : "queued", conclusion, url: j.web_url, headSha };
}

const commentOf = (n: Note, mrUrl: string): ReviewComment => ({
  id: n.id, author: login(n.author), isBot: isBot(n.author), body: n.body,
  path: n.position?.new_path ?? null, line: n.position?.new_line ?? null, url: `${mrUrl}#note_${n.id}`, createdAt: ms(n.created_at),
});
const commentsOf = (notes: Note[], mrUrl: string) =>
  notes.filter((n) => !n.system && n.body.trim()).map((n) => commentOf(n, mrUrl)).sort((a, b) => b.createdAt - a.createdAt);
const unresolved = (ds: Discussion[]) => ds.filter((d) => d.notes.some((n) => n.resolvable && !n.resolved)).length;

/** Every discussion is a thread, top-level notes too (GitLab replies to those by turning them into a thread). */
const threadsOf = (ds: Discussion[], mrUrl: string): ReviewThread[] => ds.flatMap((d): ReviewThread[] => {
  const comments = commentsOf(d.notes, mrUrl).reverse();
  if (!comments.length) return []; // system-only discussions ("added 1 commit")
  const resolvable = d.notes.filter((n) => n.resolvable);
  return [{ id: d.id, path: comments[0]!.path, line: comments[0]!.line, resolvable: resolvable.length > 0, resolved: resolvable.length > 0 && resolvable.every((n) => n.resolved), comments }];
}).sort((a, b) => b.comments.at(-1)!.createdAt - a.comments.at(-1)!.createdAt);

const DEPLOY_STATES: Record<string, Deployment["state"]> = {
  success: "success", failed: "failure", running: "in_progress", created: "queued", blocked: "pending", canceled: "inactive", skipped: "inactive",
};

/** + and - lines inside the hunks of one file's diff. */
function countLines(diff: string): { additions: number; deletions: number } {
  let additions = 0, deletions = 0, inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line.startsWith("+")) additions++;
    else if (inHunk && line.startsWith("-")) deletions++;
  }
  return { additions, deletions };
}

const isDraft = (m: Mr) => !!(m.draft ?? m.work_in_progress);
const mergeableOf = (m: z.infer<typeof zMrDetail>): PullDetail["mergeable"] => {
  const s = m.detailed_merge_status ?? m.merge_status;
  return m.has_conflicts || s === "conflict" || s === "cannot_be_merged" ? "conflicting" : s === "mergeable" || s === "can_be_merged" ? "mergeable" : "unknown";
};

export function createGitLab(fetchFn: typeof fetch = fetch): Forge {
  async function get<T extends z.ZodTypeAny>(host: string, cred: Credential, path: string, schema: T, init: RequestInit & { json?: unknown } = {}): Promise<z.infer<T>> {
    // The host comes from a git remote; keep it a bare host[:port] so the token can't be sent elsewhere.
    if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) throw new Error(`GitLab: invalid host "${host}"`);
    const body = await httpJson(fetchFn, "GitLab", `https://${host}/api/v4${path}`, { ...init, headers: { "PRIVATE-TOKEN": cred.token } });
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new Error(`GitLab: unexpected response from ${path.split("?")[0]}`);
    return parsed.data;
  }
  const project = (ref: RepoRef) => `/projects/${encodeURIComponent(ref.repo)}`;
  const discussion = (ref: RepoRef, number: number, id: string) => {
    if (!/^[0-9a-f]+$/i.test(id)) throw new Error(`GitLab: unknown thread "${id}"`); // it lands in the URL path
    return `${project(ref)}/merge_requests/${number}/discussions/${id}`;
  };

  async function jobsOf(ref: RepoRef, cred: Credential, pipelinesPath: string): Promise<CheckRun[]> {
    const [latest] = await get(ref.host, cred, `${pipelinesPath}${pipelinesPath.includes("?") ? "&" : "?"}per_page=1`, zPipelines);
    if (!latest) return [];
    const jobs = await get(ref.host, cred, `${project(ref)}/pipelines/${latest.id}/jobs?per_page=100`, zJobs);
    return jobs.map((j) => checkOf(j, latest.sha));
  }

  return {
    kind: "gitlab",
    label: "GitLab",
    defaultHost: "gitlab.com",

    async verify(host, cred) {
      return (await get(host, cred, "/user", z.object({ username: z.string() }))).username;
    },

    async snapshot(ref, cred) {
      const p = project(ref);
      const defaultFailing = async () => {
        const { default_branch } = await get(ref.host, cred, p, z.object({ default_branch: z.string().nullable() }));
        const failing = default_branch ? (await jobsOf(ref, cred, `${p}/pipelines?ref=${encodeURIComponent(default_branch)}`)).filter((c) => c.conclusion === "failure") : [];
        return { defaultBranch: default_branch ?? "", failing };
      };
      // shortcut: 2-3 requests per open MR (pipeline, jobs, discussions), ~65 per poll at 20 MRs; switch to GraphQL if rate limits bite.
      // shortcut: first 100 discussions (oldest first), so an MR with more misses its newest comments; page through if that shows up.
      const pulls = async () => Promise.all((await get(ref.host, cred, `${p}/merge_requests?state=opened&order_by=updated_at&per_page=20`, z.array(zMr))).map(async (m): Promise<PullRequest> => {
        const [checks, ds] = await Promise.all([
          jobsOf(ref, cred, `${p}/merge_requests/${m.iid}/pipelines`),
          get(ref.host, cred, `${p}/merge_requests/${m.iid}/discussions?per_page=100`, zDiscussions),
        ]);
        return {
          number: m.iid, title: m.title, author: login(m.author), url: m.web_url, branch: m.source_branch, headSha: m.sha ?? "", draft: isDraft(m),
          // shortcut: "approved" needs an approvals request per MR, so the list only knows "not approved"; the PR view fetches approvals.
          reviewDecision: m.detailed_merge_status === "not_approved" ? "review_required" : null,
          checks, comments: commentsOf(ds.flatMap((d) => d.notes), m.web_url).slice(0, 20), unresolvedThreads: unresolved(ds), updatedAt: ms(m.updated_at),
        };
      }));
      const [def, mrs, deployments] = await Promise.all([
        defaultFailing(), pulls(),
        get(ref.host, cred, `${p}/deployments?order_by=created_at&sort=desc&per_page=10`, zDeployments),
      ]);
      return {
        forge: "gitlab", host: ref.host, repo: ref.repo, fetchedAt: Date.now(), defaultBranch: def.defaultBranch,
        pulls: mrs, failingRunsOnDefault: def.failing,
        deployments: deployments.map((d) => ({
          id: d.id, environment: d.environment?.name ?? "unknown", state: DEPLOY_STATES[d.status] ?? "pending",
          ref: d.ref, sha: d.sha ?? "", branch: d.tag || d.ref === d.sha ? null : d.ref,
          message: d.deployable?.commit?.title ?? null, author: d.deployable?.commit?.author_name ?? d.user?.username ?? null,
          url: d.environment?.external_url || null, createdAt: ms(d.created_at),
        })),
      };
    },

    async pull(ref, number, cred) {
      const mr = `${project(ref)}/merge_requests/${number}`;
      const [m, diffs, notes, ds, commits, approvals, checks] = await Promise.all([
        get(ref.host, cred, mr, zMrDetail),
        // shortcut: first 100 files / notes / commits only; page through if MRs that big show up
        get(ref.host, cred, `${mr}/diffs?per_page=100`, zDiffs),
        get(ref.host, cred, `${mr}/notes?sort=asc&order_by=created_at&per_page=100`, zNotes),
        get(ref.host, cred, `${mr}/discussions?per_page=100`, zDiscussions),
        get(ref.host, cred, `${mr}/commits?per_page=100`, zCommits),
        get(ref.host, cred, `${mr}/approvals`, zApprovals),
        jobsOf(ref, cred, `${mr}/pipelines`),
      ]);
      const files = diffs.map((d) => ({
        path: d.new_path, ...countLines(d.diff), patch: d.diff || null, // empty diff: binary, too large or collapsed
        status: d.new_file ? "added" : d.deleted_file ? "removed" : d.renamed_file ? "renamed" : "modified",
      }));
      const approvedBy = (approvals.approved_by ?? []).map((a) => a.user?.username).filter((x): x is string => !!x);
      const timeline: PullDetail["timeline"] = [
        ...commits.map((c) => ({ kind: "commit" as const, text: c.title, author: c.author_name, url: c.web_url ?? null, at: ms(c.created_at) })),
        ...notes.filter((n) => !(n.system && /^added \d+ commits?/.test(n.body))) // commits are listed already
          .map((n) => n.system
            ? { kind: "event" as const, text: n.body.split("\n")[0]!, author: login(n.author), url: null, at: ms(n.created_at) }
            : { kind: "comment" as const, text: n.body, author: login(n.author), url: `${m.web_url}#note_${n.id}`, at: ms(n.created_at) }),
      ].sort((a, b) => a.at - b.at);
      return {
        repo: ref.repo, number: m.iid, title: m.title, url: m.web_url, author: login(m.author),
        state: m.state === "merged" ? "merged" : m.state === "closed" || m.state === "locked" ? "closed" : isDraft(m) ? "draft" : "open",
        body: m.description ?? "", base: m.target_branch, head: m.source_branch, headSha: m.sha ?? checks[0]?.headSha ?? "",
        additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0), changedFiles: files.length,
        mergeable: mergeableOf(m),
        reviewDecision: approvals.approved ? "approved" : m.detailed_merge_status === "not_approved" ? "review_required" : null,
        reviewers: [...new Set([...approvedBy, ...(m.reviewers ?? []).map((r) => r.username)])],
        labels: m.labels ?? [], checks, threads: threadsOf(ds, m.web_url), timeline, files, updatedAt: ms(m.updated_at),
      };
    },

    async merge(ref, number, method, cred) {
      if (method === "rebase") throw new Error("GitLab merges with the project's own merge method; pick squash or merge.");
      await get(ref.host, cred, `${project(ref)}/merge_requests/${number}/merge`, z.unknown(), { method: "PUT", json: { squash: method === "squash" } });
    },

    async comment(ref, number, body, cred) {
      await get(ref.host, cred, `${project(ref)}/merge_requests/${number}/notes`, z.unknown(), { method: "POST", json: { body } });
    },

    async reply(ref, number, threadId, body, cred) {
      await get(ref.host, cred, `${discussion(ref, number, threadId)}/notes`, z.unknown(), { method: "POST", json: { body } });
    },

    async resolve(ref, number, threadId, cred) {
      await get(ref.host, cred, `${discussion(ref, number, threadId)}?resolved=true`, z.unknown(), { method: "PUT" });
    },

    async checkLog(ref, checkId, cred) {
      // plain text; httpJson hands back the text, or parsed JSON if the log happens to be valid JSON
      const log = await get(ref.host, cred, `${project(ref)}/jobs/${checkId}/trace`, z.unknown());
      return logTail(typeof log === "string" ? log : log == null ? "" : JSON.stringify(log));
    },
  };
}
