// Pure helpers for the GitHub page: check counts and per-repo grouping.
import type { CheckRun, Folder, GitHubRepoStatus } from "@shared/types";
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

export interface RepoGroup { repo: string; status: GitHubRepoStatus; folders: Folder[]; inActivePanel: boolean }

/** One entry per repo (several folders can share one), the active panel's repos first, then by name. */
export function groupRepos(statuses: GitHubRepoStatus[], folders: Folder[], activePanelId: string | undefined): RepoGroup[] {
  const byRepo = new Map<string, RepoGroup>();
  for (const s of statuses) {
    const folder = folders.find((f) => f.id === s.folderId);
    const g = byRepo.get(s.repo) ?? { repo: s.repo, status: s, folders: [], inActivePanel: false };
    if (s.fetchedAt > g.status.fetchedAt) g.status = s;
    if (folder) {
      g.folders.push(folder);
      g.inActivePanel ||= folder.panelId === activePanelId;
    }
    byRepo.set(s.repo, g);
  }
  return [...byRepo.values()].sort((a, b) => Number(b.inActivePanel) - Number(a.inActivePanel) || a.repo.localeCompare(b.repo));
}

/** What the token form should say, or null when the token is fine. */
export function tokenProblem(statuses: GitHubRepoStatus[]): string | null {
  if (statuses.some((s) => s.error === "token rejected")) return "GitHub rejected the saved token. Paste a new one.";
  if (statuses.some((s) => s.error === "no token")) return "";
  return null;
}

/** "just now", "5m ago", or "on Dec 3" for older dates. */
export function since(ts: number, now = Date.now()): string {
  const a = ago(ts, now);
  return a === "now" ? "just now" : /^\d+[mhd]$/.test(a) ? `${a} ago` : `on ${a}`;
}
