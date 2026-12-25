import { expect, test } from "bun:test";
import { createAws } from "./aws";

const ref = { forge: "aws" as const, host: "eu-west-1", repo: "payments" };
const cred = { username: "AKIDTEST", token: "secret" };
const target = {
  repositoryName: "payments", sourceReference: "refs/heads/feature/x", destinationReference: "refs/heads/main",
  sourceCommit: "src123", destinationCommit: "dst456", mergeMetadata: { isMerged: false },
};
const pr = { pullRequestId: "7", title: "Add refunds", authorArn: "arn:aws:iam::123:user/alice", pullRequestStatus: "OPEN", lastActivityDate: 1700000000, pullRequestTargets: [target] };

const OK: Record<string, unknown> = {
  "CodeCommit_20150413.GetRepository": { repositoryMetadata: { defaultBranch: "main" } },
  "CodeCommit_20150413.ListPullRequests": { pullRequestIds: ["7"] },
  "CodeCommit_20150413.GetPullRequest": { pullRequest: pr },
  "CodeCommit_20150413.MergePullRequestBySquash": {},
  "CodeCommit_20150413.PostCommentReply": {},
  "CodeCommit_20150413.GetDifferences": { differences: [] },
  "CodeCommit_20150413.GetCommentsForPullRequest": { commentsForPullRequestData: [
    { comments: [{ commentId: "c1", content: "looks good", authorArn: "arn:aws:iam::123:user/bob", creationDate: 1700000050 }] },
    { location: { filePath: "src/refund.ts", filePosition: 12 }, comments: [
      { commentId: "c2", content: "", deleted: true, creationDate: 1700000010 },
      { commentId: "c3", content: "why?", authorArn: "arn:aws:iam::123:user/bob", creationDate: 1700000020, inReplyTo: "c2" },
      { commentId: "c4", content: "because", authorArn: "arn:aws:iam::123:user/alice", creationDate: 1700000030, inReplyTo: "c3" },
    ] },
  ] },
  "CodePipeline_20150709.ListPipelines": { pipelines: [{ name: "deploy" }, { name: "other" }] },
  "CodePipeline_20150709.GetPipeline": (b: { name: string }) => ({
    pipeline: { name: b.name, stages: [{ actions: [{ actionTypeId: { category: "Source", provider: "CodeCommit" },
      configuration: { RepositoryName: b.name === "deploy" ? "payments" : "billing", BranchName: "main" } }] }] },
  }),
  "CodePipeline_20150709.ListPipelineExecutions": { pipelineExecutionSummaries: [{ pipelineExecutionId: "run-1", status: "Failed", startTime: 1700000100, sourceRevisions: [{ revisionId: "abcdef123", revisionSummary: "Add refunds\n\nbody" }] }] },
};

/** Fake AWS: answers by X-Amz-Target and records every call. */
function fakeAws(routes = OK) {
  const calls: { target: string; body: any; auth: string }[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    const h = init.headers as Record<string, string>;
    const body = JSON.parse(String(init.body));
    calls.push({ target: h["X-Amz-Target"]!, body, auth: h.Authorization! });
    const r = routes[h["X-Amz-Target"]!];
    if (!r) return new Response(JSON.stringify({ __type: "UnknownOperationException", message: "no route" }), { status: 400 });
    return Response.json(typeof r === "function" ? r(body) : r);
  }) as unknown as typeof fetch;
  return { forge: createAws(fetchFn, () => new Date("2026-01-01T00:00:00Z")), calls };
}

test("snapshot maps an open PR and a failed pipeline to a failing default check and a deployment", async () => {
  const s = await fakeAws().forge.snapshot(ref, cred);
  expect(s.defaultBranch).toBe("main");
  expect(s.pulls).toMatchObject([{ number: 7, title: "Add refunds", author: "alice", branch: "feature/x", updatedAt: 1700000000000 }]);
  expect(s.pulls[0]!.url).toBe("https://eu-west-1.console.aws.amazon.com/codesuite/codecommit/repositories/payments/pull-requests/7/details?region=eu-west-1");
  expect(s.failingRunsOnDefault).toMatchObject([{ name: "deploy", conclusion: "failure", headSha: "abcdef123" }]);
  expect(s.deployments).toMatchObject([{ environment: "deploy", state: "failure", ref: "abcdef1", sha: "abcdef123", branch: "main", message: "Add refunds", author: null }]);
  expect(s.pulls[0]).toMatchObject({ headSha: "src123", unresolvedThreads: 0 });
  expect(s.pulls[0]!.comments.map((c) => c.body)).toEqual(["looks good", "because", "why?"]);
});

test("pull groups replies under their root comment, even a deleted one", async () => {
  const p = await fakeAws().forge.pull(ref, 7, cred);
  expect(p.threads).toMatchObject([
    { id: "c1", path: null, line: null, resolvable: false, comments: [{ body: "looks good" }] },
    { id: "c2", path: "src/refund.ts", line: 12, resolved: false, comments: [{ body: "why?", line: 12 }, { body: "because", author: "alice" }] },
  ]);
});

test("reply posts a comment reply; resolve and checkLog say what CodeCommit can't do", async () => {
  const { forge, calls } = fakeAws();
  await forge.reply(ref, 7, "c2", "fixed", cred);
  expect(calls.at(-1)).toMatchObject({ target: "CodeCommit_20150413.PostCommentReply", body: { inReplyTo: "c2", content: "fixed" } });
  await expect(forge.resolve(ref, 7, "c2", cred)).rejects.toThrow("AWS CodeCommit can't resolve threads");
  await expect(forge.checkLog(ref, 1, cred)).rejects.toThrow(/console/);
});

test("bad credentials come back as token rejected", async () => {
  const fetchFn = (async () => new Response(JSON.stringify({ __type: "UnrecognizedClientException", message: "The security token included in the request is invalid." }), { status: 400 })) as unknown as typeof fetch;
  await expect(createAws(fetchFn).snapshot(ref, cred)).rejects.toThrow(/^token rejected$/);
});

test("squash merge calls MergePullRequestBySquash with the source commit", async () => {
  const { forge, calls } = fakeAws();
  await forge.merge(ref, 7, "squash", cred);
  expect(calls.at(-1)).toMatchObject({ target: "CodeCommit_20150413.MergePullRequestBySquash", body: { pullRequestId: "7", repositoryName: "payments", sourceCommitId: "src123" } });
});

test("requests are SigV4-signed with the access key id", async () => {
  const { forge, calls } = fakeAws();
  await forge.merge(ref, 7, "squash", cred);
  for (const c of calls) expect(c.auth).toStartWith("AWS4-HMAC-SHA256 Credential=AKIDTEST/20260101/eu-west-1/codecommit/aws4_request");
});

test("a region that is not a region never becomes a hostname", async () => {
  const { forge, calls } = fakeAws();
  await expect(forge.snapshot({ ...ref, host: "evil.com/x" }, cred)).rejects.toThrow(/not a region/);
  expect(calls).toHaveLength(0);
});
