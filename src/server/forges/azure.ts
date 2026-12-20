// Azure DevOps (Azure Repos + Azure Pipelines) mapped onto the shared forge types. REST api-version 7.1, PAT over Basic auth.
// The PAT needs Code (Read & Write) and Build (Read).
import { z } from "zod";
import type { CheckRun, PullDetail, PullRequest, RepoRef, ReviewComment } from "@shared/types";
import { httpJson, type Credential, type Forge, type MergeMethod } from "./types";

const LABEL = "Azure DevOps";

// ---- response schemas (trust boundary): only the fields we read ----
const zIdentity = z.object({ displayName: z.string() }).nullable().optional();
const zRepo = z.object({ id: z.string(), defaultBranch: z.string().optional() });
const zReviewer = z.object({ displayName: z.string(), vote: z.number() });
const zPull = z.object({
  pullRequestId: z.number(), title: z.string(), description: z.string().optional(), status: z.string(), isDraft: z.boolean().optional(),
  createdBy: zIdentity, creationDate: z.string(), closedBy: zIdentity, closedDate: z.string().optional(),
  sourceRefName: z.string(), targetRefName: z.string(), mergeStatus: z.string().optional(),
  reviewers: z.array(zReviewer).optional(), labels: z.array(z.object({ name: z.string() })).optional(),
  lastMergeSourceCommit: z.object({ commitId: z.string() }).optional(),
  repository: z.object({ id: z.string() }),
});
const zBuild = z.object({
  id: z.number(), status: z.string().optional(), result: z.string().optional(), sourceBranch: z.string(), sourceVersion: z.string().optional(),
  definition: z.object({ id: z.number(), name: z.string() }),
});
const zThread = z.object({
  id: z.number(), lastUpdatedDate: z.string().optional(), isDeleted: z.boolean().optional(),
  threadContext: z.object({ filePath: z.string().optional() }).nullable().optional(),
  comments: z.array(z.object({
    id: z.number(), author: zIdentity, content: z.string().optional(), publishedDate: z.string(),
    commentType: z.union([z.string(), z.number()]).optional(), isDeleted: z.boolean().optional(),
  })),
});
const zCommit = z.object({ commitId: z.string(), comment: z.string(), author: z.object({ name: z.string(), date: z.string() }).optional() });
const zChanges = z.object({ changeEntries: z.array(z.object({ changeType: z.string(), item: z.object({ path: z.string(), isFolder: z.boolean().optional() }) })) });
const list = <T extends z.ZodTypeAny>(item: T) => z.object({ value: z.array(item) });

type Build = z.infer<typeof zBuild>;
type Thread = z.infer<typeof zThread>;
type Pull = z.infer<typeof zPull>;

/** One Azure call: adds the api version and auth, validates the body. */
async function call<T extends z.ZodTypeAny>(fetchFn: typeof fetch, url: string, cred: Credential, schema: T, init: RequestInit & { json?: unknown } = {}): Promise<z.infer<T>> {
  const body = await httpJson(fetchFn, LABEL, `${url}${url.includes("?") ? "&" : "?"}api-version=7.1`, {
    ...init, headers: { Authorization: `Basic ${btoa(`:${cred.token}`)}` },
  });
  // a bad PAT gets 203 + an HTML sign-in page instead of a 401
  if (typeof body === "string") throw new Error("token rejected");
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new Error(`${LABEL}: unexpected response from ${new URL(url).pathname}`);
  return parsed.data;
}

function client(fetchFn: typeof fetch, ref: RepoRef, cred: Credential) {
  const [org, project, repo, extra] = ref.repo.split("/").map(encodeURIComponent);
  if (!repo || extra) throw new Error(`${LABEL}: expected org/project/repo, got "${ref.repo}"`);
  const site = `https://dev.azure.com/${org}/${project}`;
  return {
    site, web: `${site}/_git/${repo}`, repoPath: `/git/repositories/${repo}`,
    api: <T extends z.ZodTypeAny>(path: string, schema: T, init?: RequestInit & { json?: unknown }) => call(fetchFn, `${site}/_apis${path}`, cred, schema, init),
  };
}

const branch = (ref: string) => ref.replace(/^refs\/heads\//, "");
const isSystem = (type: string | number | undefined) => type === "system" || type === 3;
const isBot = (name: string) => /\bbot\b|build service/i.test(name);
const latestDate = (...isos: (string | undefined)[]) => Math.max(...isos.filter((s): s is string => !!s).map(Date.parse));

const RESULTS: Record<string, CheckRun["conclusion"]> = { succeeded: "success", partiallySucceeded: "neutral", failed: "failure", canceled: "cancelled" };
function mapBuild(b: Build, site: string): CheckRun {
  const status = b.status === "completed" ? "completed" : b.status === "inProgress" || b.status === "cancelling" ? "in_progress" : "queued";
  return {
    id: b.id, name: b.definition.name, status, conclusion: status === "completed" ? RESULTS[b.result ?? ""] ?? "neutral" : null,
    url: `${site}/_build/results?buildId=${b.id}`, headSha: b.sourceVersion ?? "",
  };
}
/** Builds come newest first: keep the latest per pipeline and branch. */
const latestRuns = (builds: Build[]) =>
  builds.filter((b, i) => builds.findIndex((x) => x.definition.id === b.definition.id && x.sourceBranch === b.sourceBranch) === i);

function reviewDecision(reviewers: Pull["reviewers"] = []): PullRequest["reviewDecision"] {
  if (reviewers.some((r) => r.vote < 0)) return "changes_requested"; // -10 rejected, -5 waiting for author
  if (reviewers.some((r) => r.vote > 0)) return "approved"; // 10 approved, 5 approved with suggestions
  return reviewers.length ? "review_required" : null;
}

const userComments = (threads: Thread[], prUrl: string): ReviewComment[] =>
  threads.filter((t) => !t.isDeleted).flatMap((t) => t.comments
    .filter((c) => !c.isDeleted && !isSystem(c.commentType) && c.content?.trim())
    .map((c) => ({
      id: t.id * 1000 + c.id, // comment ids are per thread
      author: c.author?.displayName ?? "unknown", isBot: isBot(c.author?.displayName ?? ""), body: c.content!,
      path: t.threadContext?.filePath?.replace(/^\//, "") ?? null, url: `${prUrl}?discussionId=${t.id}`, createdAt: Date.parse(c.publishedDate),
    })))
    .sort((a, b) => b.createdAt - a.createdAt);

const FILE_STATUS = [["add", "added"], ["delete", "removed"], ["rename", "renamed"]] as const;
const MERGE_STRATEGY: Record<MergeMethod, string> = { squash: "squash", merge: "noFastForward", rebase: "rebase" };

export function createAzure(fetchFn: typeof fetch = fetch): Forge {
  return {
    kind: "azure", label: LABEL, defaultHost: "dev.azure.com",

    async verify(_host, cred) {
      // PATs are usually scoped to one organization: Settings sends it as `username` and we check against it
      const org = cred.username?.trim();
      if (org && !/^[\w.-]+$/.test(org)) throw new Error(`${LABEL}: that doesn't look like an organization name`);
      const url = org ? `https://dev.azure.com/${org}/_apis/connectionData` : "https://app.vssps.visualstudio.com/_apis/profile/profiles/me";
      try {
        const me = await call(fetchFn, url, cred, z.object({
          displayName: z.string().optional(), emailAddress: z.string().optional(),
          authenticatedUser: z.object({ providerDisplayName: z.string().optional() }).optional(),
        }));
        return me.authenticatedUser?.providerDisplayName || me.displayName || me.emailAddress || "unknown";
      } catch (err) {
        if (err instanceof Error && err.message === "token rejected")
          throw new Error(org ? `${LABEL} rejected the token for ${org}.` : `${LABEL} rejected the token. Add your organization name, or create the token for "All accessible organizations".`);
        throw err;
      }
    },

    async snapshot(ref, cred) {
      const az = client(fetchFn, ref, cred);
      const repo = await az.api(az.repoPath, zRepo);
      const builds = (query: string) =>
        az.api(`/build/builds?repositoryId=${repo.id}&repositoryType=TfsGit&${query}`, list(zBuild)).then((r) => latestRuns(r.value));
      const [pulls, pullBuilds, defaultBuilds] = await Promise.all([
        // shortcut: Azure's list has no updated date or sort, so these are the 20 newest created; upgrade if stale PRs go missing
        az.api(`/git/repositories/${repo.id}/pullrequests?searchCriteria.status=active&$top=20`, list(zPull)),
        // PR build validation runs on refs/pull/{id}/merge; one call covers every PR
        builds("reasonFilter=pullRequest&$top=50&queryOrder=queueTimeDescending"),
        repo.defaultBranch ? builds(`branchName=${encodeURIComponent(repo.defaultBranch)}&$top=10&queryOrder=finishTimeDescending`) : Promise.resolve([]),
      ]);
      const threads = await Promise.all(pulls.value.map((p) =>
        az.api(`/git/repositories/${repo.id}/pullRequests/${p.pullRequestId}/threads`, list(zThread)).then((r) => r.value)));
      return {
        forge: "azure", host: ref.host, repo: ref.repo, fetchedAt: Date.now(), defaultBranch: branch(repo.defaultBranch ?? ""),
        pulls: pulls.value.map((p, i): PullRequest => {
          const url = `${az.web}/pullrequest/${p.pullRequestId}`;
          return {
            number: p.pullRequestId, title: p.title, author: p.createdBy?.displayName ?? "unknown", url, branch: branch(p.sourceRefName),
            draft: p.isDraft ?? false, reviewDecision: reviewDecision(p.reviewers),
            checks: pullBuilds.filter((b) => b.sourceBranch === `refs/pull/${p.pullRequestId}/merge`).map((b) => mapBuild(b, az.site)),
            comments: userComments(threads[i]!, url),
            updatedAt: latestDate(p.creationDate, ...threads[i]!.map((t) => t.lastUpdatedDate)),
          };
        }).sort((a, b) => b.updatedAt - a.updatedAt),
        failingRunsOnDefault: defaultBuilds.map((b) => mapBuild(b, az.site)).filter((c) => c.conclusion === "failure"),
        // shortcut: Pipelines environments/releases are not mapped, so no deployments; add the environments API if users ask
        deployments: [],
      };
    },

    async pull(ref, number, cred) {
      const az = client(fetchFn, ref, cred);
      const p = await az.api(`${az.repoPath}/pullrequests/${number}`, zPull);
      const pr = `/git/repositories/${p.repository.id}/pullRequests/${number}`;
      const [changes, commits, threads, builds] = await Promise.all([
        az.api(`${pr}/iterations`, list(z.object({ id: z.number() }))).then((it) => {
          const last = it.value.at(-1);
          // shortcut: first 1000 files of the latest iteration; page with $skip if PRs that big show up
          return last ? az.api(`${pr}/iterations/${last.id}/changes?$top=1000`, zChanges).then((c) => c.changeEntries) : [];
        }),
        az.api(`${pr}/commits`, list(zCommit)).then((r) => r.value),
        az.api(`${pr}/threads`, list(zThread)).then((r) => r.value.filter((t) => !t.isDeleted)),
        az.api(`/build/builds?repositoryId=${p.repository.id}&repositoryType=TfsGit&branchName=${encodeURIComponent(`refs/pull/${number}/merge`)}&$top=20&queryOrder=queueTimeDescending`, list(zBuild)),
      ]);
      const url = `${az.web}/pullrequest/${number}`;
      const closed = p.status === "completed" ? "merged this" : p.status === "abandoned" ? "closed this" : null;
      const timeline: PullDetail["timeline"] = [
        ...commits.map((c) => ({ kind: "commit" as const, text: c.comment.split("\n")[0]!, author: c.author?.name ?? "unknown", url: `${az.web}/commit/${c.commitId}`, at: Date.parse(c.author?.date ?? p.creationDate) })),
        ...threads.flatMap((t) => t.comments.filter((c) => !c.isDeleted && c.content?.trim()).map((c) => ({
          kind: isSystem(c.commentType) ? "event" as const : "comment" as const, text: c.content!, author: c.author?.displayName ?? "unknown",
          url: `${url}?discussionId=${t.id}`, at: Date.parse(c.publishedDate),
        }))),
        ...(closed && p.closedDate ? [{ kind: "event" as const, text: closed, author: p.closedBy?.displayName ?? "unknown", url: null, at: Date.parse(p.closedDate) }] : []),
      ].sort((a, b) => a.at - b.at);
      const files = changes.filter((c) => !c.item.isFolder).map((c) => ({
        path: c.item.path.replace(/^\//, ""), status: FILE_STATUS.find(([k]) => c.changeType.includes(k))?.[1] ?? "modified",
        // shortcut: Azure has no unified patch or line counts per file; fetch blobs and diff locally if the Code tab needs them
        additions: 0, deletions: 0, patch: null,
      }));
      return {
        repo: ref.repo, number, title: p.title, url, author: p.createdBy?.displayName ?? "unknown",
        state: p.status === "completed" ? "merged" : p.status === "abandoned" ? "closed" : p.isDraft ? "draft" : "open",
        body: p.description ?? "", base: branch(p.targetRefName), head: branch(p.sourceRefName), headSha: p.lastMergeSourceCommit?.commitId ?? "",
        additions: 0, deletions: 0, changedFiles: files.length,
        mergeable: p.mergeStatus === "succeeded" ? "mergeable" : p.mergeStatus === "conflicts" ? "conflicting" : "unknown",
        reviewDecision: reviewDecision(p.reviewers), reviewers: (p.reviewers ?? []).map((r) => r.displayName),
        labels: (p.labels ?? []).map((l) => l.name),
        checks: latestRuns(builds.value).map((b) => mapBuild(b, az.site)),
        comments: userComments(threads, url), timeline, files,
        updatedAt: latestDate(p.creationDate, p.closedDate, ...threads.map((t) => t.lastUpdatedDate)),
      };
    },

    async merge(ref, number, method, cred) {
      const az = client(fetchFn, ref, cred);
      const path = `${az.repoPath}/pullrequests/${number}`;
      const commitId = (await az.api(path, zPull)).lastMergeSourceCommit?.commitId;
      if (!commitId) throw new Error(`${LABEL}: PR #${number} has no source commit to merge yet`);
      await az.api(path, z.unknown(), {
        method: "PATCH",
        json: { status: "completed", lastMergeSourceCommit: { commitId }, completionOptions: { mergeStrategy: MERGE_STRATEGY[method] } },
      });
    },

    async comment(ref, number, body, cred) {
      const az = client(fetchFn, ref, cred);
      await az.api(`${az.repoPath}/pullRequests/${number}/threads`, z.unknown(), {
        method: "POST", json: { comments: [{ parentCommentId: 0, content: body, commentType: 1 }], status: 1 },
      });
    },
  };
}
