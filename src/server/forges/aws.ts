// AWS forge: CodeCommit pull requests + CodePipeline runs, over the JSON 1.1 APIs signed with SigV4.
import { z } from "zod";
import type { CheckRun, Deployment, PullDetail, PullRequest, RepoRef, ReviewComment, ReviewThread } from "@shared/types";
import { signRequest } from "./sigv4";
import type { Credential, Forge, MergeMethod, RepoSnapshot } from "./types";

const TARGETS = { codecommit: "CodeCommit_20150413", codepipeline: "CodePipeline_20150709" } as const;
const REJECTED = new Set(["UnrecognizedClientException", "InvalidSignatureException", "ExpiredToken", "ExpiredTokenException", "InvalidClientTokenId", "SignatureDoesNotMatch"]);
const MERGE_ACTIONS: Record<MergeMethod, string> = { squash: "MergePullRequestBySquash", merge: "MergePullRequestByThreeWay", rebase: "MergePullRequestByFastForward" };
const RUN_STATES: Record<string, Deployment["state"]> = {
  Succeeded: "success", Failed: "failure", InProgress: "in_progress", Stopping: "in_progress",
  Stopped: "inactive", Superseded: "inactive", Cancelled: "inactive",
};
const PIPELINE_TTL = 10 * 60_000;

// ---- response schemas (trust boundary): only the fields we read ----
const zTarget = z.object({
  sourceReference: z.string(), destinationReference: z.string(), sourceCommit: z.string(), destinationCommit: z.string(),
  mergeBase: z.string().optional(), mergeMetadata: z.object({ isMerged: z.boolean() }).optional(),
});
const zPull = z.object({
  pullRequest: z.object({
    pullRequestId: z.string(), title: z.string(), description: z.string().optional(), authorArn: z.string().optional(),
    pullRequestStatus: z.string(), lastActivityDate: z.number(), pullRequestTargets: z.array(zTarget).min(1),
  }),
});
const zPipeline = z.object({
  pipeline: z.object({
    name: z.string(),
    stages: z.array(z.object({ actions: z.array(z.object({
      actionTypeId: z.object({ category: z.string(), provider: z.string() }), configuration: z.record(z.string(), z.string()).optional(),
    })) })),
  }),
});
const zExecutions = z.object({
  pipelineExecutionSummaries: z.array(z.object({
    pipelineExecutionId: z.string(), status: z.string(), startTime: z.number(),
    sourceRevisions: z.array(z.object({ revisionId: z.string(), revisionSummary: z.string().optional() })).optional(),
  })),
});
const zComments = z.object({
  commentsForPullRequestData: z.array(z.object({
    location: z.object({ filePath: z.string(), filePosition: z.number().optional() }).optional(),
    comments: z.array(z.object({
      commentId: z.string(), content: z.string().optional(), authorArn: z.string().optional(), creationDate: z.number(),
      deleted: z.boolean().optional(), inReplyTo: z.string().optional(),
    })),
  })),
});
const zDifferences = z.object({
  differences: z.array(z.object({ changeType: z.string(), beforeBlob: z.object({ path: z.string() }).optional(), afterBlob: z.object({ path: z.string() }).optional() })),
});

const parse = <T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> => {
  const r = schema.safeParse(data);
  if (!r.success) throw new Error("AWS: unexpected response");
  return r.data;
};
const lastPart = (arn: string | undefined) => arn?.split(/[:/]/).pop() || "unknown";
const branch = (ref: string) => ref.replace(/^refs\/heads\//, "");
// AWS ids are strings; the shared types want numbers. A stable hash keeps React keys steady.
const hashId = (s: string) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 0) >>> 0;
const consoleUrl = (region: string, path: string) => `https://${region}.console.aws.amazon.com/codesuite/${path}?region=${region}`;
const prUrl = (region: string, repo: string, id: string) => consoleUrl(region, `codecommit/repositories/${encodeURIComponent(repo)}/pull-requests/${id}/details`);

/** Each root comment and its replies is a thread (id = root commentId), latest activity first. CodeCommit has no resolve. */
function mapThreads(data: z.infer<typeof zComments>, url: string): ReviewThread[] {
  return data.commentsForPullRequestData.flatMap((block) => {
    const byId = new Map(block.comments.map((c) => [c.commentId, c]));
    const rootOf = (c: (typeof block.comments)[number]): string => {
      for (let seen = 0; c.inReplyTo && byId.has(c.inReplyTo) && seen < byId.size; seen++) c = byId.get(c.inReplyTo)!;
      return c.commentId;
    };
    const path = block.location?.filePath ?? null;
    const line = block.location?.filePosition ?? null;
    const threads = new Map<string, ReviewComment[]>();
    for (const c of block.comments) {
      const root = rootOf(c); // a deleted root still holds its replies together
      if (!threads.has(root)) threads.set(root, []);
      if (!c.deleted && c.content?.trim())
        threads.get(root)!.push({ id: hashId(c.commentId), author: lastPart(c.authorArn), isBot: false, body: c.content, path, line, url, createdAt: c.creationDate * 1000 });
    }
    return [...threads].filter(([, cs]) => cs.length).map(([id, cs]) => ({
      id, path, line, resolved: false, resolvable: false, comments: cs.sort((a, b) => a.createdAt - b.createdAt),
    }));
  }).sort((a, b) => b.comments.at(-1)!.createdAt - a.comments.at(-1)!.createdAt);
}
const runUrl = (region: string, name: string, id: string) => consoleUrl(region, `codepipeline/pipelines/${encodeURIComponent(name)}/executions/${id}/timeline`);

export function createAws(fetchFn: typeof fetch = fetch, now: () => Date = () => new Date()): Forge {
  // pipeline definitions rarely change; re-reading ~20 of them every poll would be most of the traffic
  const pipelineCache = new Map<string, { at: number; pipelines: Promise<{ name: string; branch: string | null }[]> }>();

  /** One signed AWS request. AWS errors are `{__type, message}` (JSON APIs) or `{Error: {Code, Message}}` (STS). */
  async function send(region: string, cred: Credential, service: string, headers: Record<string, string>, body: string): Promise<unknown> {
    // the region becomes a hostname; only let real region names through
    if (!/^[a-z]{2}(-[a-z]+)+-\d+$/.test(region)) throw new Error(`AWS: "${region}" is not a region (e.g. us-east-1)`);
    if (!cred.username) throw new Error("AWS: access key id missing");
    // shortcut: temporary keys are pasted as "secret\nsessionToken"; add a separate field if users ask
    const [secretAccessKey = "", sessionToken] = cred.token.split("\n").map((s) => s.trim());
    const url = `https://${service}.${region}.amazonaws.com/`;
    const signed = signRequest({ method: "POST", url, region, service, body, headers, accessKeyId: cred.username, secretAccessKey, sessionToken, now: now() });
    const res = await fetchFn(url, { method: "POST", headers: { "User-Agent": "tandem", ...signed }, body });
    const text = await res.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (res.ok) return data;
    const e = (data && typeof data === "object" ? data : {}) as { __type?: string; message?: string; Message?: string; Error?: { Code?: string; Message?: string } };
    const code = (e.__type ?? e.Error?.Code ?? "").split("#").pop()!;
    if (REJECTED.has(code) || (!code && (res.status === 401 || res.status === 403))) throw new Error("token rejected");
    if (code === "ThrottlingException" || code === "Throttling" || res.status === 429) throw new Error("AWS: rate limit reached, backing off");
    const msg = (e.message ?? e.Message ?? e.Error?.Message) || (typeof data === "string" && data.slice(0, 200)) || `HTTP ${res.status}`;
    throw new Error(`AWS: ${msg}`, { cause: code });
  }

  const call = (region: string, cred: Credential, service: keyof typeof TARGETS, action: string, body: unknown) =>
    send(region, cred, service, { "Content-Type": "application/x-amz-json-1.1", "X-Amz-Target": `${TARGETS[service]}.${action}` }, JSON.stringify(body));

  const getThreads = async (ref: RepoRef, cred: Credential, id: string) =>
    // shortcut: first page of comments only
    mapThreads(parse(zComments, await call(ref.host, cred, "codecommit", "GetCommentsForPullRequest", { pullRequestId: id, repositoryName: ref.repo })), prUrl(ref.host, ref.repo, id));

  const getPull = async (ref: RepoRef, cred: Credential, id: string) => {
    const p = parse(zPull, await call(ref.host, cred, "codecommit", "GetPullRequest", { pullRequestId: id })).pullRequest;
    return { ...p, target: p.pullRequestTargets[0]! };
  };

  /** Pipelines whose CodeCommit source is this repo, with the branch they build. */
  function pipelinesFor(ref: RepoRef, cred: Credential) {
    const key = `${ref.host}/${ref.repo}/${cred.username}`;
    const hit = pipelineCache.get(key);
    if (hit && now().getTime() - hit.at < PIPELINE_TTL) return hit.pipelines;
    const pipelines = (async () => {
      const list = parse(z.object({ pipelines: z.array(z.object({ name: z.string() })) }), await call(ref.host, cred, "codepipeline", "ListPipelines", {}));
      // shortcut: first 20 pipelines, no nextToken paging; page if accounts with more show up
      const defs = await Promise.all(list.pipelines.slice(0, 20).map(async ({ name }) =>
        parse(zPipeline, await call(ref.host, cred, "codepipeline", "GetPipeline", { name })).pipeline));
      return defs.flatMap((p) => {
        const src = p.stages.flatMap((s) => s.actions).find((a) =>
          a.actionTypeId.category === "Source" && a.actionTypeId.provider === "CodeCommit" && a.configuration?.RepositoryName === ref.repo);
        return src ? [{ name: p.name, branch: src.configuration?.BranchName ?? null }] : [];
      });
    })();
    pipelineCache.set(key, { at: now().getTime(), pipelines });
    pipelines.catch(() => pipelineCache.delete(key));
    return pipelines;
  }

  async function ci(ref: RepoRef, cred: Credential, defaultBranch: string) {
    const pipelines = await pipelinesFor(ref, cred);
    const runs = await Promise.all(pipelines.map(async (p) => {
      const r = parse(zExecutions, await call(ref.host, cred, "codepipeline", "ListPipelineExecutions", { pipelineName: p.name, maxResults: 1 }));
      const run = r.pipelineExecutionSummaries[0];
      return run ? { ...p, run } : null;
    }));
    const latest = runs.filter((r) => r !== null);
    const failing: CheckRun[] = latest
      .filter((r) => r.run.status === "Failed" && (r.branch === null || r.branch === defaultBranch))
      .map((r) => ({
        id: hashId(r.run.pipelineExecutionId), name: r.name, status: "completed", conclusion: "failure",
        url: runUrl(ref.host, r.name, r.run.pipelineExecutionId), headSha: r.run.sourceRevisions?.[0]?.revisionId ?? "",
      }));
    const deployments: Deployment[] = latest.map((r) => {
      const rev = r.run.sourceRevisions?.[0];
      return {
        id: hashId(r.run.pipelineExecutionId), environment: r.name, state: RUN_STATES[r.run.status] ?? "pending",
        ref: rev?.revisionId.slice(0, 7) ?? r.branch ?? "", sha: rev?.revisionId ?? "",
        // the CodeCommit source action builds one configured branch; its revision summary is the commit message
        branch: r.branch, message: rev?.revisionSummary?.split("\n")[0] ?? null, author: null,
        url: runUrl(ref.host, r.name, r.run.pipelineExecutionId), createdAt: r.run.startTime * 1000,
      };
    }).sort((a, b) => b.createdAt - a.createdAt).slice(0, 10);
    return { failing, deployments };
  }

  return {
    kind: "aws",
    label: "AWS CodeCommit",
    defaultHost: "us-east-1",

    async verify(region, cred) {
      const data = await send(region, cred, "sts", { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8", Accept: "application/json" }, "Action=GetCallerIdentity&Version=2011-06-15");
      const r = parse(z.object({ GetCallerIdentityResponse: z.object({ GetCallerIdentityResult: z.object({ Arn: z.string() }) }) }), data);
      return lastPart(r.GetCallerIdentityResponse.GetCallerIdentityResult.Arn);
    },

    async snapshot(ref, cred) {
      const [repo, ids] = await Promise.all([
        call(ref.host, cred, "codecommit", "GetRepository", { repositoryName: ref.repo }),
        call(ref.host, cred, "codecommit", "ListPullRequests", { repositoryName: ref.repo, pullRequestStatus: "OPEN", maxResults: 20 }),
      ]);
      const defaultBranch = parse(z.object({ repositoryMetadata: z.object({ defaultBranch: z.string().optional() }) }), repo).repositoryMetadata.defaultBranch ?? "";
      const { pullRequestIds } = parse(z.object({ pullRequestIds: z.array(z.string()) }), ids);
      const [pulls, { failing, deployments }] = await Promise.all([
        Promise.all(pullRequestIds.slice(0, 20).map((id) =>
          Promise.all([getPull(ref, cred, id), getThreads(ref, cred, id)]).then(([p, threads]) => ({ ...p, threads })))),
        // a key without CodePipeline access still shows its pull requests
        ci(ref, cred, defaultBranch).catch((e: Error) => {
          if (e.cause === "AccessDeniedException") return { failing: [], deployments: [] };
          throw e;
        }),
      ]);
      return {
        forge: "aws", host: ref.host, repo: ref.repo, fetchedAt: now().getTime(), defaultBranch,
        pulls: pulls.map((p): PullRequest => ({
          number: Number(p.pullRequestId), title: p.title, author: lastPart(p.authorArn), url: prUrl(ref.host, ref.repo, p.pullRequestId),
          branch: branch(p.target.sourceReference), headSha: p.target.sourceCommit, draft: false,
          // shortcut: approval rules (GetPullRequestApprovalStates) are not polled
          reviewDecision: null,
          comments: p.threads.flatMap((t) => t.comments).sort((a, b) => b.createdAt - a.createdAt), unresolvedThreads: 0, // no resolve on CodeCommit
          checks: [], // CodeCommit has no per-PR checks; pipeline runs show as deployments / default-branch failures
          updatedAt: p.lastActivityDate * 1000,
        })).sort((a, b) => b.updatedAt - a.updatedAt),
        failingRunsOnDefault: failing,
        deployments,
      } satisfies RepoSnapshot;
    },

    async pull(ref, number, cred) {
      const id = String(number);
      const p = await getPull(ref, cred, id);
      const t = p.target;
      const [diff, threads] = await Promise.all([
        // shortcut: first page of files (100), no line counts or patches; read blobs if the Code tab needs them
        call(ref.host, cred, "codecommit", "GetDifferences", { repositoryName: ref.repo, beforeCommitSpecifier: t.mergeBase ?? t.destinationCommit, afterCommitSpecifier: t.sourceCommit }),
        getThreads(ref, cred, id),
      ]);
      const url = prUrl(ref.host, ref.repo, id);
      const files = parse(zDifferences, diff).differences.map((d) => ({
        path: d.afterBlob?.path ?? d.beforeBlob?.path ?? "", status: d.changeType === "A" ? "added" : d.changeType === "D" ? "removed" : "modified",
        additions: 0, deletions: 0, patch: null,
      }));
      const notes = threads.flatMap((th) => th.comments);
      return {
        repo: ref.repo, number, title: p.title, url, author: lastPart(p.authorArn),
        state: p.pullRequestStatus === "OPEN" ? "open" : t.mergeMetadata?.isMerged ? "merged" : "closed",
        body: p.description ?? "", base: branch(t.destinationReference), head: branch(t.sourceReference), headSha: t.sourceCommit,
        additions: 0, deletions: 0, changedFiles: files.length,
        mergeable: "unknown", reviewDecision: null, reviewers: [], labels: [], checks: [],
        threads,
        // shortcut: the timeline is comments only; CodeCommit events (GetPullRequestEvents) are not read
        timeline: notes.map((c) => ({ kind: "comment" as const, text: c.body, author: c.author, url, at: c.createdAt })).sort((a, b) => a.at - b.at),
        files,
        updatedAt: p.lastActivityDate * 1000,
      } satisfies PullDetail;
    },

    async merge(ref, number, method, cred) {
      const id = String(number);
      const p = await getPull(ref, cred, id);
      await call(ref.host, cred, "codecommit", MERGE_ACTIONS[method], { pullRequestId: id, repositoryName: ref.repo, sourceCommitId: p.target.sourceCommit });
    },

    async comment(ref, number, body, cred) {
      const id = String(number);
      const { target: t } = await getPull(ref, cred, id);
      await call(ref.host, cred, "codecommit", "PostCommentForPullRequest", {
        pullRequestId: id, repositoryName: ref.repo, beforeCommitId: t.destinationCommit, afterCommitId: t.sourceCommit, content: body,
      });
    },

    async reply(ref, _number, threadId, body, cred) {
      // every CodeCommit comment, top-level or inline, takes replies
      await call(ref.host, cred, "codecommit", "PostCommentReply", { inReplyTo: threadId, content: body });
    },

    async resolve() {
      throw new Error("AWS CodeCommit can't resolve threads");
    },

    async checkLog() {
      // shortcut: CodeCommit has no per-PR checks and pipeline action logs live in CodeBuild / CloudWatch Logs; read them there if users ask
      throw new Error("AWS: open the pipeline log in the console");
    },
  };
}
