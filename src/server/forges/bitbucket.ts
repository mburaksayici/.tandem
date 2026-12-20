// Bitbucket Cloud REST 2.0 -> shared forge types. Bitbucket Server / Data Center is a different API and not supported.
import { z } from "zod";
import type { CheckRun, Deployment, PullDetail, PullRequest, ReviewComment } from "@shared/types";
import { hashId, isFailing, repoPath, splitDiff } from "./gitea";
import { httpJson, type Credential, type Forge } from "./types";

const LABEL = "Bitbucket";
const API = "https://api.bitbucket.org/2.0";

// ---- response schemas (trust boundary): only the fields we read ----
const page = <T extends z.ZodTypeAny>(item: T) => z.object({ values: z.array(item) });
const zUser = z.object({ display_name: z.string().optional(), nickname: z.string().optional(), type: z.string().optional() }).nullable().optional();
const zHtml = z.object({ html: z.object({ href: z.string() }).optional() }).optional();
const zParticipant = z.object({ user: zUser, role: z.string().optional(), approved: z.boolean().optional(), state: z.string().nullable().optional() });
const zPull = z.object({
  id: z.number(), title: z.string(), updated_on: z.string(), draft: z.boolean().optional(), author: zUser, links: zHtml,
  source: z.object({ branch: z.object({ name: z.string() }), commit: z.object({ hash: z.string() }).nullable() }),
  participants: z.array(zParticipant).optional(),
});
const zPullFull = zPull.extend({
  description: z.string().nullable().optional(), state: z.string(),
  destination: z.object({ branch: z.object({ name: z.string() }) }),
  reviewers: z.array(zUser).optional(),
});
const zStatus = z.object({ key: z.string(), name: z.string().nullable().optional(), state: z.string(), url: z.string().nullable().optional() });
const zComment = z.object({
  id: z.number(), content: z.object({ raw: z.string() }), inline: z.object({ path: z.string() }).nullable().optional(),
  user: zUser, created_on: z.string(), links: zHtml, deleted: z.boolean().optional(),
});
const zDeployment = z.object({
  uuid: z.string(), environment: z.object({ uuid: z.string() }).nullable().optional(),
  state: z.object({ name: z.string(), status: z.object({ name: z.string() }).nullable().optional(), started_on: z.string().nullable().optional(), url: z.string().nullable().optional() }),
  release: z.object({ name: z.string().optional() }).nullable().optional(),
  deployable: z.object({ name: z.string().optional(), created_on: z.string().optional(), commit: z.object({ hash: z.string() }).nullable().optional() }).nullable().optional(),
});
const zEnv = z.object({ uuid: z.string(), name: z.string() });
const zStat = z.object({ status: z.string(), lines_added: z.number().nullable().optional(), lines_removed: z.number().nullable().optional(), old: z.object({ path: z.string() }).nullable().optional(), new: z.object({ path: z.string() }).nullable().optional() });
const zCommit = z.object({ hash: z.string(), message: z.string(), date: z.string(), author: z.object({ raw: z.string().optional(), user: zUser }).optional(), links: zHtml });
const zActivity = z.object({
  approval: z.object({ date: z.string(), user: zUser }).optional(),
  changes_requested: z.object({ date: z.string(), user: zUser }).optional(),
  update: z.object({ state: z.string(), date: z.string(), author: zUser }).optional(),
});

// ---- pure mapping ----
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);
const name = (u: z.infer<typeof zUser>) => u?.nickname ?? u?.display_name ?? "unknown";
const href = (l: z.infer<typeof zHtml>) => l?.html?.href ?? "";

const CHECK: Record<string, Pick<CheckRun, "status" | "conclusion">> = {
  SUCCESSFUL: { status: "completed", conclusion: "success" },
  FAILED: { status: "completed", conclusion: "failure" },
  STOPPED: { status: "completed", conclusion: "cancelled" },
  INPROGRESS: { status: "in_progress", conclusion: null },
};
export const mapStatus = (s: z.infer<typeof zStatus>, headSha: string): CheckRun => ({
  id: hashId(s.key), name: s.name || s.key, url: s.url ?? "", headSha, ...(CHECK[s.state] ?? { status: "queued", conclusion: null }),
});

const mapComment = (c: z.infer<typeof zComment>): ReviewComment => ({
  id: c.id, author: name(c.user), isBot: c.user?.type === "app_user", body: c.content.raw, path: c.inline?.path ?? null, url: href(c.links), createdAt: ms(c.created_on),
});
const comments = (cs: z.infer<typeof zComment>[]) => cs.filter((c) => !c.deleted && c.content.raw.trim()).map(mapComment).sort((a, b) => b.createdAt - a.createdAt);

function decision(ps: z.infer<typeof zParticipant>[] = []): PullRequest["reviewDecision"] {
  if (ps.some((p) => p.state === "changes_requested")) return "changes_requested";
  if (ps.some((p) => p.approved || p.state === "approved")) return "approved";
  return ps.some((p) => p.role === "REVIEWER") ? "review_required" : null;
}

const DEPLOY: Record<string, Deployment["state"]> = { SUCCESSFUL: "success", FAILED: "failure", STOPPED: "error", IN_PROGRESS: "in_progress", UNDEPLOYED: "pending" };
export function mapDeployment(d: z.infer<typeof zDeployment>, envs: Map<string, string>): Deployment {
  const key = d.state.name === "COMPLETED" ? (d.state.status?.name ?? "") : d.state.name;
  return {
    id: hashId(d.uuid), environment: envs.get(d.environment?.uuid ?? "") ?? "unknown", state: DEPLOY[key] ?? "pending",
    ref: d.release?.name ?? d.deployable?.name ?? d.deployable?.commit?.hash.slice(0, 7) ?? "",
    url: d.state.url ?? null, createdAt: ms(d.state.started_on ?? d.deployable?.created_on),
  };
}

const STATE: Record<string, PullDetail["state"]> = { MERGED: "merged", DECLINED: "closed", SUPERSEDED: "closed" };

function activityEntry(a: z.infer<typeof zActivity>): PullDetail["timeline"][number] | null {
  if (a.approval) return { kind: "review", text: "approved", author: name(a.approval.user), url: null, at: ms(a.approval.date) };
  if (a.changes_requested) return { kind: "review", text: "requested changes", author: name(a.changes_requested.user), url: null, at: ms(a.changes_requested.date) };
  if (a.update && STATE[a.update.state]) return { kind: "event", text: a.update.state === "MERGED" ? "merged this" : "declined this", author: name(a.update.author), url: null, at: ms(a.update.date) };
  return null;
}

export function mapPullDetail(
  repo: string, p: z.infer<typeof zPullFull>, stats: z.infer<typeof zStat>[], patches: Map<string, string>, checks: CheckRun[],
  cs: z.infer<typeof zComment>[], commits: z.infer<typeof zCommit>[], activity: z.infer<typeof zActivity>[],
): PullDetail {
  const files = stats.map((f) => {
    const path = f.new?.path ?? f.old?.path ?? "";
    return { path, status: f.status, additions: f.lines_added ?? 0, deletions: f.lines_removed ?? 0, patch: patches.get(path) ?? null };
  });
  const reviewers = [...(p.reviewers ?? []).map(name), ...(p.participants ?? []).filter((x) => x.role === "REVIEWER" || x.approved || x.state).map((x) => name(x.user))];
  const timeline: PullDetail["timeline"] = [
    ...commits.map((c) => ({ kind: "commit" as const, text: c.message.split("\n")[0] ?? "", author: c.author?.user ? name(c.author.user) : (c.author?.raw ?? "unknown"), url: href(c.links) || null, at: ms(c.date) })),
    ...cs.filter((c) => !c.deleted).map((c) => ({ kind: "comment" as const, text: c.content.raw, author: name(c.user), url: href(c.links) || null, at: ms(c.created_on) })),
    ...activity.map(activityEntry).filter((e): e is NonNullable<typeof e> => !!e),
  ];
  return {
    repo, number: p.id, title: p.title, url: href(p.links), author: name(p.author),
    state: STATE[p.state] ?? (p.draft ? "draft" : "open"),
    body: p.description ?? "", base: p.destination.branch.name, head: p.source.branch.name, headSha: p.source.commit?.hash ?? "",
    additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0), changedFiles: files.length,
    mergeable: "unknown", // shortcut: Bitbucket only tells on merge attempt; read /conflicts if the UI needs it
    reviewDecision: decision(p.participants), reviewers: [...new Set(reviewers)], labels: [],
    checks, comments: comments(cs), timeline: timeline.sort((a, b) => a.at - b.at), files, updatedAt: ms(p.updated_on),
  };
}

// ---- the forge ----
function auth(host: string, cred: Credential): string {
  if (host !== "bitbucket.org") throw new Error(`Bitbucket: only Bitbucket Cloud (bitbucket.org) is supported, not Bitbucket Server / Data Center at ${host}`);
  if (!cred.username) throw new Error("Bitbucket needs the Atlassian account email as well as the API token");
  return `Basic ${Buffer.from(`${cred.username}:${cred.token}`).toString("base64")}`;
}

const METHODS = { squash: "squash", merge: "merge_commit", rebase: "fast_forward" } as const;

export function createBitbucket(fetchFn: typeof fetch = fetch): Forge {
  async function call<T extends z.ZodTypeAny>(schema: T, host: string, cred: Credential, path: string, init: Parameters<typeof httpJson>[3] = {}): Promise<z.infer<T>> {
    const body = await httpJson(fetchFn, LABEL, `${API}${path}`, { ...init, headers: { Authorization: auth(host, cred), ...init.headers } });
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new Error(`${LABEL}: unexpected response from ${path.split("?")[0]}`);
    return parsed.data;
  }
  const repoOf = (ref: { repo: string }) => `/repositories/${repoPath(ref.repo)}`;
  const checksOf = async (ref: { host: string; repo: string }, cred: Credential, hash: string | undefined): Promise<CheckRun[]> =>
    hash ? (await call(page(zStatus), ref.host, cred, `${repoOf(ref)}/commit/${hash}/statuses?pagelen=50`)).values.map((s) => mapStatus(s, hash)) : [];

  return {
    kind: "bitbucket", label: "Bitbucket", defaultHost: "bitbucket.org",

    async verify(host, cred) {
      const u = await call(z.object({ username: z.string().optional(), nickname: z.string().optional(), display_name: z.string().optional() }), host, cred, "/user");
      return u.username ?? u.nickname ?? u.display_name ?? "unknown";
    },

    async snapshot(ref, cred) {
      const r = repoOf(ref);
      const get = <T extends z.ZodTypeAny>(schema: T, path: string) => call(schema, ref.host, cred, `${r}${path}`);
      const [pulls, repo] = await Promise.all([
        // the list leaves participants out unless asked for
        get(page(zPull), "/pullrequests?state=OPEN&pagelen=20&sort=-updated_on&fields=%2Bvalues.participants"),
        get(z.object({ mainbranch: z.object({ name: z.string() }).nullable().optional() }), ""),
      ]);
      const main = repo.mainbranch?.name ?? "";
      const [mapped, failing, deployments] = await Promise.all([
        Promise.all(pulls.values.map(async (p): Promise<PullRequest> => {
          const [checks, cs] = await Promise.all([
            checksOf(ref, cred, p.source.commit?.hash),
            get(page(zComment), `/pullrequests/${p.id}/comments?pagelen=20&sort=-created_on`),
          ]);
          return {
            number: p.id, title: p.title, author: name(p.author), url: href(p.links), branch: p.source.branch.name, draft: p.draft ?? false,
            reviewDecision: decision(p.participants), checks, comments: comments(cs.values), updatedAt: ms(p.updated_on),
          };
        })),
        main
          ? get(z.object({ target: z.object({ hash: z.string() }) }), `/refs/branches/${encodeURIComponent(main)}`).then((b) => checksOf(ref, cred, b.target.hash)).then((cs) => cs.filter(isFailing))
          : [],
        // repos without Pipelines have no deployments and may answer 404; that is not an error worth showing
        Promise.all([
          get(page(zDeployment), "/deployments/?sort=-state.started_on&pagelen=10"),
          get(page(zEnv), "/environments/?pagelen=100"),
        ]).then(([ds, es]) => ds.values.map((d) => mapDeployment(d, new Map(es.values.map((e) => [e.uuid, e.name]))))).catch(() => []),
      ]);
      return { forge: "bitbucket", host: ref.host, repo: ref.repo, defaultBranch: main, pulls: mapped, failingRunsOnDefault: failing, deployments, fetchedAt: Date.now() };
    },

    async pull(ref, number, cred) {
      const r = `${repoOf(ref)}/pullrequests/${number}`;
      const get = <T extends z.ZodTypeAny>(schema: T, path: string, init?: RequestInit) => call(schema, ref.host, cred, `${r}${path}`, init);
      // shortcut: first page of files/comments/commits/activity only; page through via `next` if PRs that big show up
      const [p, stats, diff, cs, commits, activity] = await Promise.all([
        get(zPullFull, ""),
        get(page(zStat), "/diffstat?pagelen=100"),
        get(z.string(), "/diff", { headers: { Accept: "text/plain" } }).catch(() => ""), // a huge or unavailable diff only costs the patches
        get(page(zComment), "/comments?pagelen=100"),
        get(page(zCommit), "/commits?pagelen=50"),
        get(page(zActivity), "/activity?pagelen=50"),
      ]);
      return mapPullDetail(ref.repo, p, stats.values, splitDiff(diff), await checksOf(ref, cred, p.source.commit?.hash), cs.values, commits.values, activity.values);
    },

    async merge(ref, number, method, cred) {
      await call(z.unknown(), ref.host, cred, `${repoOf(ref)}/pullrequests/${number}/merge`, { method: "POST", json: { merge_strategy: METHODS[method] } });
    },

    async comment(ref, number, body, cred) {
      await call(z.unknown(), ref.host, cred, `${repoOf(ref)}/pullrequests/${number}/comments`, { method: "POST", json: { content: { raw: body } } });
    },
  };
}
