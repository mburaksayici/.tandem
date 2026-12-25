// One pull request in full (PR view) plus the writes tandem makes on GitHub: merge, comment, reply, resolve; and a check's log.
import { z } from "zod";
import type { PullDetail, ReviewThread } from "@shared/types";
import { HttpError } from "../../route";
import type { Api } from "./api";
import { logTail, quoteReply } from "../types";
import { AUTHOR, checksOf, CONTEXTS, list, mapComment, nodes, zAuthor, zComment, zCommit } from "./map";

export const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number title url body state isDraft merged mergeable baseRefName headRefName headRefOid additions deletions changedFiles reviewDecision updatedAt
      author { login }
      labels(first: 20) { nodes { name } }
      reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { name } ... on Bot { login } } } }
      latestReviews(first: 20) { nodes { author { login } } }
      commits(last: 1) { nodes { commit { oid statusCheckRollup { ${CONTEXTS} } } } }
      comments(last: 50) { nodes { databaseId body url createdAt ${AUTHOR} } }
      reviews(last: 50) { nodes { databaseId body url createdAt ${AUTHOR} } }
      reviewThreads(last: 50) { nodes { id isResolved path line comments(last: 20) { nodes { databaseId body path line url createdAt ${AUTHOR} } } } }
      timelineItems(last: 100, itemTypes: [PULL_REQUEST_COMMIT, ISSUE_COMMENT, PULL_REQUEST_REVIEW, MERGED_EVENT, CLOSED_EVENT, REOPENED_EVENT, READY_FOR_REVIEW_EVENT, HEAD_REF_FORCE_PUSHED_EVENT]) {
        nodes { __typename
          ... on PullRequestCommit { commit { messageHeadline committedDate url author { name user { login } } } }
          ... on IssueComment { body createdAt url author { login } }
          ... on PullRequestReview { state body createdAt url author { login } }
          ... on MergedEvent { createdAt actor { login } }
          ... on ClosedEvent { createdAt actor { login } }
          ... on ReopenedEvent { createdAt actor { login } }
          ... on ReadyForReviewEvent { createdAt actor { login } }
          ... on HeadRefForcePushedEvent { createdAt actor { login } }
        }
      }
    }
  }
}`;

// ---- response schema (trust boundary): only the fields we read ----
const zLogin = z.object({ login: z.string() }).nullable().optional();
const zItem = z.object({
  __typename: z.string(),
  commit: z.object({ messageHeadline: z.string(), committedDate: z.string(), url: z.string(), author: z.object({ name: z.string().nullable(), user: zLogin }).nullable() }).optional(),
  body: z.string().optional(), state: z.string().optional(), createdAt: z.string().optional(), url: z.string().optional(),
  author: zLogin, actor: zLogin,
});
const zPullDetail = z.object({
  number: z.number(), title: z.string(), url: z.string(), body: z.string(), state: z.enum(["OPEN", "CLOSED", "MERGED"]), isDraft: z.boolean(),
  merged: z.boolean(), mergeable: z.string(), baseRefName: z.string(), headRefName: z.string(), headRefOid: z.string(),
  additions: z.number(), deletions: z.number(), changedFiles: z.number(),
  reviewDecision: z.enum(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"]).nullable(), updatedAt: z.string(),
  author: zAuthor,
  labels: nodes(z.object({ name: z.string() })),
  reviewRequests: nodes(z.object({ requestedReviewer: z.object({ login: z.string().optional(), name: z.string().optional() }).nullable() })),
  latestReviews: nodes(z.object({ author: zLogin })),
  commits: nodes(z.object({ commit: zCommit })),
  comments: nodes(zComment),
  reviews: nodes(zComment),
  reviewThreads: nodes(z.object({ id: z.string(), isResolved: z.boolean(), path: z.string().nullable().optional(), line: z.number().nullable().optional(), comments: nodes(zComment) })),
  timelineItems: nodes(zItem),
});
export const zPullResponse = z.object({
  data: z.object({ repository: z.object({ pullRequest: zPullDetail.nullable() }).nullable() }).nullable().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});
export const zFiles = z.array(z.object({ filename: z.string(), status: z.string(), additions: z.number(), deletions: z.number(), patch: z.string().optional() }));

const REVIEW_WORDS: Record<string, string> = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes", COMMENTED: "reviewed", DISMISSED: "review dismissed" };
const EVENT_WORDS: Record<string, string> = {
  MergedEvent: "merged this", ClosedEvent: "closed this", ReopenedEvent: "reopened this",
  ReadyForReviewEvent: "marked this ready for review", HeadRefForcePushedEvent: "force-pushed",
};

type Item = z.infer<typeof zItem>;
function timelineEntry(i: Item): PullDetail["timeline"][number] | null {
  if (i.__typename === "PullRequestCommit" && i.commit) {
    const c = i.commit;
    return { kind: "commit", text: c.messageHeadline, author: c.author?.user?.login ?? c.author?.name ?? "unknown", url: c.url, at: Date.parse(c.committedDate) };
  }
  if (!i.createdAt) return null;
  const at = Date.parse(i.createdAt);
  if (i.__typename === "IssueComment") return { kind: "comment", text: i.body ?? "", author: i.author?.login ?? "ghost", url: i.url ?? null, at };
  if (i.__typename === "PullRequestReview") {
    const verb = REVIEW_WORDS[i.state ?? ""] ?? "reviewed";
    return { kind: "review", text: i.body?.trim() ? `${verb}: ${i.body}` : verb, author: i.author?.login ?? "ghost", url: i.url ?? null, at };
  }
  const verb = EVENT_WORDS[i.__typename];
  return verb ? { kind: "event", text: verb, author: i.actor?.login ?? "ghost", url: null, at } : null;
}

const last = (t: ReviewThread) => t.comments[t.comments.length - 1]?.createdAt ?? 0;

/** Inline review threads keep their GraphQL id; a PR comment or review body is a one-comment thread `c:<id>` / `r:<id>`. */
function threadsOf(p: z.infer<typeof zPullDetail>): ReviewThread[] {
  const own = (prefix: string, c: z.infer<typeof zComment>): ReviewThread =>
    ({ id: `${prefix}:${c.databaseId}`, path: null, line: null, resolved: false, resolvable: false, comments: [mapComment(c)] });
  const inline = list(p.reviewThreads).map((t): ReviewThread => ({
    id: t.id, path: t.path ?? null, line: t.line ?? null, resolved: t.isResolved, resolvable: true,
    comments: list(t.comments).map(mapComment).sort((a, b) => a.createdAt - b.createdAt),
  })).filter((t) => t.comments.length);
  const top = [
    ...list(p.comments).filter((c) => c.body.trim() && c.databaseId).map((c) => own("c", c)),
    ...list(p.reviews).filter((c) => c.body.trim() && c.databaseId).map((c) => own("r", c)), // an approval without a body is in reviewDecision
  ];
  return [...inline, ...top].sort((a, b) => last(b) - last(a));
}

/** Pure: GraphQL pull request + REST files -> PullDetail. */
export function mapPullDetail(repo: string, p: z.infer<typeof zPullDetail>, files: z.infer<typeof zFiles>): PullDetail {
  const requested = list(p.reviewRequests).map((r) => r.requestedReviewer?.login ?? r.requestedReviewer?.name).filter((x): x is string => !!x);
  const reviewed = list(p.latestReviews).map((r) => r.author?.login).filter((x): x is string => !!x);
  return {
    repo, number: p.number, title: p.title, url: p.url, author: p.author?.login ?? "ghost",
    state: p.merged ? "merged" : p.state === "CLOSED" ? "closed" : p.isDraft ? "draft" : "open",
    body: p.body, base: p.baseRefName, head: p.headRefName, headSha: p.headRefOid,
    additions: p.additions, deletions: p.deletions, changedFiles: p.changedFiles,
    mergeable: p.mergeable === "MERGEABLE" ? "mergeable" : p.mergeable === "CONFLICTING" ? "conflicting" : "unknown",
    reviewDecision: p.reviewDecision ? (p.reviewDecision.toLowerCase() as PullDetail["reviewDecision"]) : null,
    reviewers: [...new Set([...reviewed, ...requested])],
    labels: list(p.labels).map((l) => l.name),
    checks: checksOf(list(p.commits)[0]?.commit),
    threads: threadsOf(p),
    timeline: list(p.timelineItems).map(timelineEntry).filter((e): e is NonNullable<typeof e> => !!e).sort((a, b) => a.at - b.at),
    files: files.map((f) => ({ path: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch ?? null })),
    updatedAt: Date.parse(p.updatedAt),
  };
}

/** One GitHub call; GitHub's own error message becomes the HttpError the UI shows. */
async function call(api: Api, method: string, path: string, body?: unknown): Promise<unknown> {
  try {
    return await api(method, path, body);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const denied = /HTTP (403|404)/.test(msg) ? " (does the token have write access to this repo?)" : "";
    throw new HttpError(400, `GitHub: ${msg}${denied}`);
  }
}

export async function fetchPull(api: Api, repo: string, number: number): Promise<PullDetail> {
  const [owner, name] = repo.split("/");
  const [graph, files] = await Promise.all([
    call(api, "POST", "/graphql", { query: PR_QUERY, variables: { owner, name, number } }),
    // shortcut: first 100 files only; page through if PRs that big show up
    call(api, "GET", `/repos/${repo}/pulls/${number}/files?per_page=100`),
  ]);
  const parsed = zPullResponse.safeParse(graph);
  const filesParsed = zFiles.safeParse(files);
  if (!parsed.success || !filesParsed.success) throw new HttpError(502, "unexpected GitHub response");
  const pr = parsed.data.data?.repository?.pullRequest;
  if (!pr) throw new HttpError(404, parsed.data.errors?.[0]?.message ?? `PR #${number} not found in ${repo}`);
  return mapPullDetail(repo, pr, filesParsed.data);
}

export const mergePull = (api: Api, repo: string, number: number, method: "squash" | "merge" | "rebase") =>
  call(api, "PUT", `/repos/${repo}/pulls/${number}/merge`, { merge_method: method });

export const commentPull = (api: Api, repo: string, number: number, body: string) =>
  call(api, "POST", `/repos/${repo}/issues/${number}/comments`, { body });

/** GraphQL write; GitHub reports mutation errors in `errors` with HTTP 200. */
async function mutate(api: Api, query: string, variables: Record<string, unknown>) {
  const res = (await call(api, "POST", "/graphql", { query, variables })) as { errors?: { message: string }[] } | null;
  if (res?.errors?.length) throw new HttpError(400, `GitHub: ${res.errors[0]!.message}`);
}

/** A top-level comment or review has no thread on GitHub: answer with a PR comment quoting it. */
export async function replyThread(api: Api, repo: string, number: number, threadId: string, body: string) {
  const [kind, id] = threadId.split(":");
  if (kind === "c" || kind === "r") {
    const path = kind === "c" ? `/repos/${repo}/issues/comments/${id}` : `/repos/${repo}/pulls/${number}/reviews/${id}`;
    const quoted = ((await call(api, "GET", path)) as { body?: string } | null)?.body ?? "";
    return commentPull(api, repo, number, quoteReply(quoted, body));
  }
  await mutate(api, "mutation($id: ID!, $body: String!) { addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $id, body: $body }) { comment { id } } }", { id: threadId, body });
}

export async function resolveThread(api: Api, threadId: string) {
  if (/^[cr]:/.test(threadId)) throw new HttpError(400, "GitHub can't resolve a top-level comment, only review threads");
  await mutate(api, "mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }", { id: threadId });
}

/** An Actions check run's id is its job id; other checks (commit statuses, apps) keep their logs on their own site. */
export async function jobLog(api: Api, repo: string, checkId: number): Promise<string> {
  const text = await api("GET", `/repos/${repo}/actions/jobs/${checkId}/logs`).catch((err: Error) => {
    throw new HttpError(400, /HTTP 404/.test(err.message) ? "GitHub: this check's log isn't on GitHub Actions. Open it on the web." : `GitHub: ${err.message}`);
  });
  return logTail(typeof text === "string" ? text : JSON.stringify(text));
}
