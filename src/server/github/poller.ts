// Polls GitHub once per distinct folder repo, caches the status, emits changes and new CI failures.
import type { Database } from "bun:sqlite";
import type { ServerEvent } from "@shared/api";
import type { GitHubRepoStatus } from "@shared/types";
import { newFailures } from "./diff";
import { mapRepo, REPO_QUERY, zRepoResponse, type RepoSnapshot } from "./map";

export interface PollerDeps {
  db: Database;
  emit(event: ServerEvent): void;
  readToken(): Promise<string | null>;
  fetch?: typeof fetch;
  intervalMs?: number;
  now?: () => number;
}

type RepoStatus = Omit<GitHubRepoStatus, "folderId">;

const REPO_SHAPE = /^[\w.-]+\/[\w.-]+$/;
const empty = (repo: string, fetchedAt: number): RepoStatus => ({ repo, pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt, error: null });

/** Pure: when to resume after this response, or null if not rate limited. GitHub sends reset as epoch seconds. */
export function rateLimitedUntil(res: Response, now: number): number | null {
  const remaining = res.headers.get("x-ratelimit-remaining");
  const retryAfter = Number(res.headers.get("retry-after"));
  const reset = Number(res.headers.get("x-ratelimit-reset")) * 1000;
  const limited = res.status === 429 || (res.status === 403 && (remaining === "0" || retryAfter > 0)) || remaining === "0";
  if (!limited) return null;
  if (retryAfter > 0) return now + retryAfter * 1000;
  return reset > now ? reset : now + 60_000;
}

class RateLimited extends Error {}

export function createGitHubPoller(deps: PollerDeps) {
  const fetchFn = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const byRepo = new Map<string, RepoStatus>(); // last status shown to the UI
  const lastGood = new Map<string, RepoSnapshot>(); // last successful fetch, the baseline for new failures
  let token: string | null | undefined; // re-read each poll until one exists
  let pausedUntil = 0;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  const folders = () =>
    deps.db.query<{ id: string; repo: string }, []>("SELECT id, github_repo AS repo FROM folders WHERE github_repo IS NOT NULL").all()
      .filter((f) => REPO_SHAPE.test(f.repo));

  async function fetchRepo(repo: string): Promise<RepoSnapshot> {
    const [owner, name] = repo.split("/");
    const res = await fetchFn("https://api.github.com/graphql", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "User-Agent": "aide", "Content-Type": "application/json" },
      body: JSON.stringify({ query: REPO_QUERY, variables: { owner, name } }),
    });
    const until = rateLimitedUntil(res, now());
    if (until) { pausedUntil = until; throw new RateLimited(); }
    if (res.status === 401) throw new Error("token rejected");
    if (!res.ok) throw new Error(`GitHub ${res.status}`);
    const parsed = zRepoResponse.safeParse(await res.json());
    if (!parsed.success) throw new Error("unexpected GitHub response");
    const { data, errors } = parsed.data;
    if (errors?.some((e) => e.type === "RATE_LIMITED")) { pausedUntil = now() + 60_000; throw new RateLimited(); }
    if (!data?.repository) throw new Error(errors?.[0]?.message ?? "repository not found");
    return mapRepo(repo, data.repository, now());
  }

  async function pollRepo(repo: string): Promise<RepoStatus> {
    const prev = byRepo.get(repo) ?? empty(repo, 0);
    const stale = (error: string): RepoStatus => ({ ...prev, error });
    if (!token) return stale("no token");
    if (now() < pausedUntil) return stale("rate limited");
    try {
      const { defaultBranch, ...snap } = await fetchRepo(repo);
      for (const n of newFailures(lastGood.get(repo), { defaultBranch, ...snap })) deps.emit(n);
      lastGood.set(repo, { defaultBranch, ...snap });
      return { ...snap, error: null };
    } catch (err) {
      if (err instanceof RateLimited) return stale("rate limited");
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[github] poll ${repo} failed: ${msg}`);
      return stale(msg);
    }
  }

  async function pollAll() {
    token ??= await deps.readToken();
    const all = folders();
    for (const repo of new Set(all.map((f) => f.repo))) {
      const prev = byRepo.get(repo);
      const next = await pollRepo(repo);
      byRepo.set(repo, next);
      // fetchedAt alone changing is not news
      if (prev && JSON.stringify({ ...prev, fetchedAt: 0 }) === JSON.stringify({ ...next, fetchedAt: 0 })) continue;
      for (const f of all.filter((f) => f.repo === repo)) deps.emit({ type: "github.updated", status: { folderId: f.id, ...next } });
    }
  }

  /** One poll at a time; callers during a poll share it. */
  const poll = () => (inFlight ??= pollAll().finally(() => { inFlight = null; }));

  return {
    poll,
    start() {
      poll().catch((err) => console.error(`[github] poll failed: ${err}`));
      timer = setInterval(() => poll().catch((err) => console.error(`[github] poll failed: ${err}`)), deps.intervalMs ?? 60_000);
    },
    stop() { clearInterval(timer); timer = undefined; },
    /** After a new token is saved: use it and refetch right away. */
    setToken(next: string) { token = next; pausedUntil = 0; return (inFlight ?? Promise.resolve()).then(poll); },
    /** Cached status for every folder with a GitHub repo; polls first if a repo has none yet. */
    async statuses(): Promise<GitHubRepoStatus[]> {
      if (folders().some((f) => !byRepo.has(f.repo))) await poll();
      return folders().map((f) => ({ folderId: f.id, ...(byRepo.get(f.repo) ?? empty(f.repo, 0)) }));
    },
  };
}
