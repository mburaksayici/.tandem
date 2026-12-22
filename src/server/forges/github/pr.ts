// One pull request in full (PR view) plus the two writes tandem makes on GitHub: merge and comment.
import { z } from "zod";
import type { PullDetail } from "@shared/types";
import { HttpError } from "../../route";
import type { Api } from "./api";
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
      reviewThreads(last: 50) { nodes { comments(last: 10) { nodes { databaseId body path url createdAt ${AUTHOR} } } } }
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
  reviewThreads: nodes(z.object({ comments: nodes(zComment) })),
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

/** Pure: GraphQL pull request + REST files -> PullDetail. */
export function mapPullDetail(repo: string, p: z.infer<typeof zPullDetail>, files: z.infer<typeof zFiles>): PullDetail {
  const raw = [...list(p.comments), ...list(p.reviews), ...list(p.reviewThreads).flatMap((t) => list(t.comments))];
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
    comments: raw.filter((c) => c.body.trim()).map(mapComment).sort((a, b) => b.createdAt - a.createdAt),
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
