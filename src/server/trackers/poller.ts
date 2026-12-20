// Keeps every saved tracker account's task list fresh: one fetch per account on its own clock, one failing account never blanks the others.
import type { Database } from "bun:sqlite";
import type { ServerEvent } from "@shared/api";
import type { Task, TrackerAccount, TrackerKind } from "@shared/types";
import type { Credential } from "../forges/types";
import type { Tracker } from "./types";

const MIN = 60_000;
const INTERVAL = 30 * MIN; // on start, then every 30 minutes; the Refresh button is for sooner
const MAX_BACKOFF = 2 * 60 * MIN;

export interface TrackerPollerDeps {
  db: Database;
  emit: (e: ServerEvent) => void;
  trackers: Record<TrackerKind, Tracker>;
  readCredential: (kind: TrackerKind, host: string) => Promise<Credential | null>;
  now?: () => number;
}

interface Row { kind: TrackerKind; host: string; login: string | null; username: string | null; scope: string | null }
interface State { tasks: Task[]; fetchedAt: number; error: string | null; nextAt: number; wait: number }

const keyOf = (kind: string, host: string) => `${kind}:${host}`;
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function createTrackerPoller(deps: TrackerPollerDeps) {
  const now = deps.now ?? Date.now;
  const state = new Map<string, State>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let running = false;

  const rows = () => deps.db.query<Row, []>("SELECT kind, host, login, username, scope FROM tracker_accounts ORDER BY saved_at").all();
  const scopeOf = (r: Row): string[] | null => (r.scope ? (JSON.parse(r.scope) as string[]) : null);

  function accounts(): TrackerAccount[] {
    return rows().map((r) => {
      const s = state.get(keyOf(r.kind, r.host));
      return { kind: r.kind, host: r.host, login: r.login, username: r.username, scope: scopeOf(r), error: s?.error ?? null, fetchedAt: s?.fetchedAt ?? 0, taskCount: s?.tasks.length ?? 0 };
    });
  }
  function tasks(): Task[] {
    const live = new Set(rows().map((r) => keyOf(r.kind, r.host)));
    return [...state].filter(([k]) => live.has(k)).flatMap(([, s]) => s.tasks);
  }
  const announce = () => deps.emit({ type: "trackers.updated", accounts: accounts(), tasks: tasks() });

  async function fetchOne(r: Row) {
    const k = keyOf(r.kind, r.host);
    const prev = state.get(k);
    const base = INTERVAL;
    let secret = "";
    try {
      const cred = await deps.readCredential(r.kind, r.host);
      if (!cred) throw new Error("token rejected");
      secret = cred.token;
      const list = await deps.trackers[r.kind].mine(r.host, cred, scopeOf(r));
      state.set(k, { tasks: list, fetchedAt: now(), error: null, nextAt: now() + base, wait: base });
    } catch (err) {
      const msg = secret ? message(err).replaceAll(secret, "…") : message(err); // a secret must never reach the UI
      const wait = /rate limit/i.test(msg) ? Math.min((prev?.wait ?? base) * 2, MAX_BACKOFF) : base;
      console.error(`[trackers] ${k}: ${msg}`);
      state.set(k, { tasks: prev?.tasks ?? [], fetchedAt: prev?.fetchedAt ?? 0, error: msg, nextAt: now() + wait, wait }); // stale tasks stay on screen
    }
  }

  /** Fetches every account that is due; `force` fetches one account or all, and lifts any back-off. */
  async function poll(force?: { kind: TrackerKind; host: string } | true) {
    if (running) return;
    running = true;
    try {
      const due = rows().filter((r) => force === true || (force ? force.kind === r.kind && force.host === r.host : (state.get(keyOf(r.kind, r.host))?.nextAt ?? 0) <= now()));
      if (!due.length) return;
      await Promise.all(due.map(fetchOne));
      announce();
    } finally { running = false; }
  }

  return {
    accounts, tasks, poll, announce,
    forget(kind: TrackerKind, host: string) { state.delete(keyOf(kind, host)); },
    start() { void poll(); timer = setInterval(() => void poll(), 30_000); },
    stop() { clearInterval(timer); },
  };
}
