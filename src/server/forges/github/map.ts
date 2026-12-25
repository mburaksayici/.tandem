// Pure: GitHub GraphQL response -> shared GitHub types. One query per repo covers PRs, checks, comments and deployments.
import { z } from "zod";
import type { CheckConclusion, CheckRun, Deployment, PullRequest, RepoRef, ReviewComment } from "@shared/types";
import type { RepoSnapshot } from "../types";

export const CONTEXTS = `contexts(first: 50) { nodes { __typename
  ... on CheckRun { databaseId name status conclusion detailsUrl url }
  ... on StatusContext { context state targetUrl } } }`;
export const AUTHOR = "author { __typename login }";

export const REPO_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { ${CONTEXTS} } } } }
    pullRequests(states: OPEN, first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number title url headRefName headRefOid isDraft reviewDecision updatedAt author { login }
        commits(last: 1) { nodes { commit { oid statusCheckRollup { ${CONTEXTS} } } } }
        comments(last: 20) { nodes { databaseId body url createdAt ${AUTHOR} } }
        reviews(last: 20) { nodes { databaseId body url createdAt ${AUTHOR} } }
        reviewThreads(last: 20) { nodes { isResolved comments(last: 5) { nodes { databaseId body path line url createdAt ${AUTHOR} } } } }
      }
    }
    deployments(first: 10, orderBy: { field: CREATED_AT, direction: DESC }) {
      nodes { databaseId environment state createdAt commitOid ref { name prefix } creator { login }
        commit { messageHeadline author { name user { login } } } latestStatus { state environmentUrl logUrl } }
    }
  }
}`;

// ---- response schemas (trust boundary): only the fields we read ----
export const nodes = <T extends z.ZodTypeAny>(item: T) => z.object({ nodes: z.array(item.nullable()).nullable() }).nullable().optional();
export const zAuthor = z.object({ __typename: z.string().optional(), login: z.string() }).nullable().optional();
export const zContext = z.union([
  z.object({ __typename: z.literal("CheckRun"), databaseId: z.number(), name: z.string(), status: z.string(), conclusion: z.string().nullable(), detailsUrl: z.string().nullable().optional(), url: z.string().nullable().optional() }),
  z.object({ __typename: z.literal("StatusContext"), context: z.string(), state: z.string(), targetUrl: z.string().nullable().optional() }),
]);
export const zCommit = z.object({ oid: z.string(), statusCheckRollup: z.object({ contexts: nodes(zContext) }).nullable().optional() });
export const zComment = z.object({ databaseId: z.number().nullable(), body: z.string(), path: z.string().nullable().optional(), line: z.number().nullable().optional(), url: z.string(), createdAt: z.string(), author: zAuthor });
const zPull = z.object({
  number: z.number(), title: z.string(), url: z.string(), headRefName: z.string(), headRefOid: z.string().optional(), isDraft: z.boolean(),
  reviewDecision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]).nullable(), updatedAt: z.string(),
  author: zAuthor,
  commits: nodes(z.object({ commit: zCommit })),
  comments: nodes(zComment),
  reviews: nodes(zComment),
  reviewThreads: nodes(z.object({ isResolved: z.boolean().optional(), comments: nodes(zComment) })),
});
const zDeployment = z.object({
  databaseId: z.number().nullable(), environment: z.string().nullable(), state: z.string().nullable(), createdAt: z.string(),
  commitOid: z.string(), ref: z.object({ name: z.string(), prefix: z.string().optional() }).nullable(),
  creator: zAuthor,
  commit: z.object({ messageHeadline: z.string(), author: z.object({ name: z.string().nullable(), user: z.object({ login: z.string() }).nullable() }).nullable() }).nullable().optional(),
  latestStatus: z.object({ state: z.string(), environmentUrl: z.string().nullable().optional(), logUrl: z.string().nullable().optional() }).nullable(),
});
export const zRepoResponse = z.object({
  data: z.object({
    repository: z.object({
      defaultBranchRef: z.object({ name: z.string(), target: zCommit.partial().nullable() }).nullable(),
      pullRequests: nodes(zPull),
      deployments: nodes(zDeployment),
    }).nullable(),
  }).nullable().optional(),
  errors: z.array(z.object({ type: z.string().optional(), message: z.string() })).optional(),
});

type Ctx = z.infer<typeof zContext>;
type Comment = z.infer<typeof zComment>;
type Commit = z.infer<typeof zCommit>;
type Repo = NonNullable<NonNullable<z.infer<typeof zRepoResponse>["data"]>["repository"]>;

export const list = <T>(conn: { nodes: (T | null)[] | null } | null | undefined): T[] => (conn?.nodes ?? []).filter((n): n is T => n != null);
const ms = (iso: string) => Date.parse(iso);
// StatusContext has no numeric id; a stable hash of its name keeps React keys and diffs steady.
const hashId = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 0) >>> 0;

const CONCLUSIONS = new Set(["success", "failure", "cancelled", "skipped", "neutral", "timed_out", "action_required"]);
function conclusion(raw: string | null): CheckConclusion {
  const c = raw?.toLowerCase() ?? null;
  if (c === "startup_failure") return "failure";
  return c && CONCLUSIONS.has(c) ? (c as CheckConclusion) : c ? "neutral" : null; // e.g. STALE
}

export function mapCheck(ctx: Ctx, headSha: string): CheckRun {
  if (ctx.__typename === "CheckRun") {
    const s = ctx.status.toLowerCase();
    const status = s === "completed" || s === "in_progress" ? s : "queued"; // WAITING, PENDING, REQUESTED
    return { id: ctx.databaseId, name: ctx.name, status, conclusion: conclusion(ctx.conclusion), url: ctx.url ?? ctx.detailsUrl ?? "", headSha };
  }
  const state = ctx.state.toLowerCase(); // commit status: success | failure | error | pending | expected
  const done = state === "success" || state === "failure" || state === "error";
  return {
    id: hashId(ctx.context), name: ctx.context, status: done ? "completed" : "queued",
    conclusion: !done ? null : state === "success" ? "success" : "failure", url: ctx.targetUrl ?? "", headSha,
  };
}

export const checksOf = (commit: Partial<Commit> | null | undefined): CheckRun[] =>
  commit?.oid ? list(commit.statusCheckRollup?.contexts).map((c) => mapCheck(c, commit.oid!)) : [];

export const isFailing = (c: CheckRun) => c.conclusion === "failure" || c.conclusion === "timed_out";

export const isBot = (author: Comment["author"]) => author?.__typename === "Bot" || /\[bot\]$/.test(author?.login ?? "");

export const mapComment = (c: Comment): ReviewComment => ({
  id: c.databaseId ?? hashId(c.url), author: c.author?.login ?? "ghost", isBot: isBot(c.author),
  body: c.body, path: c.path ?? null, line: c.line ?? null, url: c.url, createdAt: ms(c.createdAt),
});

export function mapPull(p: z.infer<typeof zPull>): PullRequest {
  const raw = [...list(p.comments), ...list(p.reviews), ...list(p.reviewThreads).flatMap((t) => list(t.comments))];
  return {
    number: p.number, title: p.title, author: p.author?.login ?? "ghost", url: p.url, branch: p.headRefName, headSha: p.headRefOid ?? "", draft: p.isDraft,
    reviewDecision: p.reviewDecision ? (p.reviewDecision.toLowerCase() as PullRequest["reviewDecision"]) : null,
    checks: checksOf(list(p.commits)[0]?.commit),
    // an approval without a body is already in reviewDecision
    comments: raw.filter((c) => c.body.trim()).map(mapComment).sort((a, b) => b.createdAt - a.createdAt),
    unresolvedThreads: list(p.reviewThreads).filter((t) => t.isResolved === false).length,
    updatedAt: ms(p.updatedAt),
  };
}

const DEPLOY_STATES: Record<string, Deployment["state"]> = {
  success: "success", active: "success", failure: "failure", error: "error", in_progress: "in_progress",
  queued: "queued", pending: "pending", waiting: "pending", inactive: "inactive", abandoned: "inactive", destroyed: "inactive",
};

export function mapDeployment(d: z.infer<typeof zDeployment>): Deployment {
  const state = (d.latestStatus?.state ?? d.state ?? "pending").toLowerCase();
  return {
    id: d.databaseId ?? 0, environment: d.environment ?? "unknown", state: DEPLOY_STATES[state] ?? "pending",
    ref: d.ref?.name ?? d.commitOid.slice(0, 7), sha: d.commitOid,
    branch: d.ref && d.ref.prefix === "refs/heads/" ? d.ref.name : null, // a tag or a bare commit has no branch
    message: d.commit?.messageHeadline ?? null, author: d.commit?.author?.user?.login ?? d.commit?.author?.name ?? d.creator?.login ?? null,
    url: d.latestStatus?.environmentUrl || d.latestStatus?.logUrl || null,
    createdAt: ms(d.createdAt),
  };
}

export function mapRepo(ref: RepoRef, r: Repo, fetchedAt: number): RepoSnapshot {
  return {
    ...ref, fetchedAt, defaultBranch: r.defaultBranchRef?.name ?? "",
    pulls: list(r.pullRequests).map(mapPull),
    failingRunsOnDefault: checksOf(r.defaultBranchRef?.target).filter(isFailing),
    deployments: list(r.deployments).map(mapDeployment),
  };
}
