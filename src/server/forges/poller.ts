// Polls every forge once per distinct repo behind a folder, caches the status, emits changes and CI/CD notifications.
import type { Database } from "bun:sqlite";
import type { ServerEvent } from "@shared/api";
import type { ForgeKind, RepoRef, RepoStatus } from "@shared/types";
import { folderRefs, refKey } from "./hosts";
import { ciChanges, type NotifyOpts } from "./notify";
import type { Credential, Forge, RepoSnapshot } from "./types";

export interface PollerDeps {
  db: Database;
  emit(event: ServerEvent): void;
  forges: Record<ForgeKind, Forge>;
  readCredential(forge: ForgeKind, host: string): Promise<{ cred: Credential } | null>;
  intervalMs?: number;
  now?: () => number;
  /** Adds what tandem knows to a fresh snapshot: linked conversations, commit facts from local git. */
  enrich?(ref: RepoRef, snap: RepoSnapshot): Promise<RepoSnapshot>;
  notifyOpts?(ref: RepoRef): NotifyOpts;
}

type Status = Omit<RepoStatus, "folderId">;

const empty = (ref: RepoRef, fetchedAt: number): Status => ({ ...ref, pulls: [], failingRunsOnDefault: [], deployments: [], fetchedAt, error: null });

export function createRepoPoller(deps: PollerDeps) {
  const now = deps.now ?? Date.now;
  const byRepo = new Map<string, Status>(); // last status shown to the UI
  const lastGood = new Map<string, RepoSnapshot>(); // last successful fetch, the baseline for notifications
  const pausedUntil = new Map<string, number>(); // per forge host, after a rate limit
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  async function pollRepo(ref: RepoRef, folderId: string, readCredential: PollerDeps["readCredential"]): Promise<Status> {
    const key = refKey(ref);
    const prev = byRepo.get(key) ?? empty(ref, 0);
    const stale = (error: string): Status => ({ ...prev, error });
    const hostKey = `${ref.forge}:${ref.host}`;
    if (now() < (pausedUntil.get(hostKey) ?? 0)) return stale("rate limited");
    const found = await readCredential(ref.forge, ref.host);
    if (!found) return stale("no token");
    try {
      const raw = { ...(await deps.forges[ref.forge].snapshot(ref, found.cred)), fetchedAt: now() };
      const next = deps.enrich ? await deps.enrich(ref, raw).catch((err) => { console.error(`[forges] enrich ${key} failed: ${err}`); return raw; }) : raw;
      const { defaultBranch: _, ...snap } = next;
      for (const n of ciChanges(lastGood.get(key), next, folderId, { now: now(), ...deps.notifyOpts?.(ref) })) deps.emit(n);
      lastGood.set(key, next);
      return { ...snap, error: null };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/rate limit/i.test(msg)) { pausedUntil.set(hostKey, now() + 60_000); return stale("rate limited"); }
      if (msg !== "token rejected") console.error(`[forges] poll ${key} failed: ${msg}`);
      return stale(msg);
    }
  }

  async function pollAll() {
    const all = folderRefs(deps.db);
    const repos = new Map(all.map((f) => [refKey(f.ref), f]));
    // forges are independent: poll them in parallel, repos on one forge one at a time (kind to rate limits)
    const byForge = new Map<ForgeKind, { id: string; ref: RepoRef }[]>();
    for (const f of repos.values()) byForge.set(f.ref.forge, [...(byForge.get(f.ref.forge) ?? []), f]);
    // reading one runs up to three commands, so once per host and poll, not per repo
    const creds = new Map<string, ReturnType<PollerDeps["readCredential"]>>();
    const readCredential: PollerDeps["readCredential"] = (forge, host) => {
      const key = `${forge}:${host}`;
      return creds.get(key) ?? creds.set(key, deps.readCredential(forge, host)).get(key)!;
    };
    await Promise.all([...byForge.values()].map(async (list) => {
      for (const { ref, id } of list) {
        const key = refKey(ref);
        const prev = byRepo.get(key);
        const next = await pollRepo(ref, id, readCredential);
        byRepo.set(key, next);
        // fetchedAt alone changing is not news
        if (prev && JSON.stringify({ ...prev, fetchedAt: 0 }) === JSON.stringify({ ...next, fetchedAt: 0 })) continue;
        for (const f of all.filter((f) => refKey(f.ref) === key)) deps.emit({ type: "repo.updated", status: { folderId: f.id, ...next } });
      }
    }));
  }

  /** One poll at a time; callers during a poll share it. */
  const poll = () => (inFlight ??= pollAll().finally(() => { inFlight = null; }));

  return {
    poll,
    start() {
      poll().catch((err) => console.error(`[forges] poll failed: ${err}`));
      timer = setInterval(() => poll().catch((err) => console.error(`[forges] poll failed: ${err}`)), deps.intervalMs ?? 60_000);
    },
    stop() { clearInterval(timer); timer = undefined; },
    /** Cached status for every folder with a known remote; polls first if a repo has none yet. */
    async statuses(): Promise<RepoStatus[]> {
      if (folderRefs(deps.db).some((f) => !byRepo.has(refKey(f.ref)))) await poll();
      return folderRefs(deps.db).map((f) => ({ folderId: f.id, ...(byRepo.get(refKey(f.ref)) ?? empty(f.ref, 0)) }));
    },
  };
}
