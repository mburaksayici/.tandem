// Pure helpers for the Repos page: check counts and per-repo grouping, for every code host.
import type { CheckRun, Folder, ForgeKind, RepoStatus } from "@shared/types";
import { ago } from "../canvas/time";

const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required"]);

export function checkSummary(checks: CheckRun[]) {
  let pass = 0, fail = 0, pending = 0;
  for (const c of checks) {
    if (c.status !== "completed" || c.conclusion === null) pending++;
    else if (FAILED.has(c.conclusion)) fail++;
    else pass++;
  }
  return { pass, fail, pending };
}

export interface RepoGroup { key: string; repo: string; status: RepoStatus; folders: Folder[]; inActivePanel: boolean }

export const repoKey = (s: { forge: ForgeKind; host: string; repo: string }) => `${s.forge}:${s.host}:${s.repo}`;

/** One entry per repo (several folders can share one), the active panel's repos first, then by name. */
export function groupRepos(statuses: RepoStatus[], folders: Folder[], activePanelId: string | undefined): RepoGroup[] {
  const byRepo = new Map<string, RepoGroup>();
  for (const s of statuses) {
    const folder = folders.find((f) => f.id === s.folderId);
    const key = repoKey(s);
    const g = byRepo.get(key) ?? { key, repo: s.repo, status: s, folders: [], inActivePanel: false };
    if (s.fetchedAt > g.status.fetchedAt) g.status = s;
    if (folder) {
      g.folders.push(folder);
      g.inActivePanel ||= folder.panelId === activePanelId;
    }
    byRepo.set(key, g);
  }
  return [...byRepo.values()].sort((a, b) => Number(b.inActivePanel) - Number(a.inActivePanel) || a.repo.localeCompare(b.repo));
}

/** Hosts whose repos can't be read until you sign in (no credential, or it was rejected), each once. */
export function signInNeeded(statuses: RepoStatus[]): { forge: ForgeKind; host: string; rejected: boolean }[] {
  const out = new Map<string, { forge: ForgeKind; host: string; rejected: boolean }>();
  for (const s of statuses) {
    if (s.error === "no token" || s.error === "token rejected") out.set(`${s.forge}:${s.host}`, { forge: s.forge, host: s.host, rejected: s.error === "token rejected" });
  }
  return [...out.values()];
}

/** "just now", "5m ago", or "on Dec 3" for older dates. */
export function since(ts: number, now = Date.now()): string {
  const a = ago(ts, now);
  return a === "now" ? "just now" : /^\d+[mhd]$/.test(a) ? `${a} ago` : `on ${a}`;
}

/** `#/repos/<folderId>/pull/<n>` -> the PR to show, else null. A PR is addressed by a folder that points at its repo. */
export function parsePrHash(hash: string): { folderId: string; number: number } | null {
  const m = /^#\/repos\/([\w-]+)\/pull\/(\d+)$/.exec(hash);
  return m ? { folderId: m[1]!, number: Number(m[2]) } : null;
}

/** Failing and running checks across repos, for the top bar's CI chip. Each repo counted once. */
export function ciOverview(statuses: RepoStatus[]) {
  const seen = new Set<string>();
  const failing: { repo: string; label: string; link: string }[] = [];
  let running = 0;
  for (const s of statuses) {
    if (seen.has(repoKey(s))) continue;
    seen.add(repoKey(s));
    for (const c of s.failingRunsOnDefault) failing.push({ repo: s.repo, label: `${c.name} on default branch`, link: "#/repos" });
    for (const pr of s.pulls) {
      const sum = checkSummary(pr.checks);
      if (sum.fail) failing.push({ repo: s.repo, label: `PR #${pr.number} ${pr.title}: ${sum.fail} failing`, link: `#/repos/${s.folderId}/pull/${pr.number}` });
      running += sum.pending;
    }
    for (const d of s.deployments.slice(0, 1)) if (d.state === "failure" || d.state === "error") failing.push({ repo: s.repo, label: `Deploy to ${d.environment} failed`, link: "#/repos" });
  }
  return { failing, running };
}
