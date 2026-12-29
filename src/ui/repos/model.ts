// Pure helpers for the Repos page: check counts and per-repo grouping, for every code host.
import type { CheckRun, Deployment, Folder, ForgeKind, RepoStatus, PullRequest } from "@shared/types";
import { ago } from "../canvas/time";
import { commitUrl, forgeInfo } from "./forges";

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

/** The one thing to say about an open pull request in a list: the worst first. */
export function pullState(pr: PullRequest): { label: string; kind?: "ok" | "warn" | "err" } | null {
  const sum = checkSummary(pr.checks);
  if (sum.fail) return { label: `${sum.fail} check${sum.fail === 1 ? "" : "s"} failing`, kind: "err" };
  if (pr.reviewDecision === "changes_requested") return { label: "Changes requested", kind: "err" };
  if (pr.unresolvedThreads) return { label: `${pr.unresolvedThreads} open review thread${pr.unresolvedThreads === 1 ? "" : "s"}`, kind: "warn" };
  if (pr.draft) return { label: "Draft" };
  if (sum.pending) return { label: "Checks running" };
  if (pr.reviewDecision === "approved") return { label: "Approved", kind: "ok" };
  return pr.reviewDecision === "review_required" ? { label: "Review required" } : null;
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

/** One decision the Repos inbox asks for, with the action that settles it. */
export interface InboxItem {
  key: string;
  repo: string;
  kind: "check" | "threads" | "deploy" | "merge";
  title: string;
  detail: string;
  link: string; // in-app hash, or the commit on the host for a deploy
  convId: string | null;
}

const RANK: Record<InboxItem["kind"], number> = { check: 0, threads: 1, deploy: 2, merge: 3 };

/** What needs a decision across repos, most urgent first: red checks, open review threads, a failed latest deploy, PRs ready to merge. */
export function inbox(statuses: RepoStatus[]): InboxItem[] {
  const out: InboxItem[] = [];
  const seen = new Set<string>();
  for (const s of statuses) {
    const key = repoKey(s);
    if (seen.has(key) || s.fetchedAt === 0) continue;
    seen.add(key);
    for (const pr of s.pulls) {
      const link = `#/repos/${s.folderId}/pull/${pr.number}`;
      const sum = checkSummary(pr.checks);
      const base = { repo: s.repo, link, convId: pr.convId ?? null, title: `${forgeInfo(s.forge).prefix}${pr.number} ${pr.title}` };
      if (sum.fail) out.push({ ...base, key: `${key}:${pr.number}:check`, kind: "check", detail: `${sum.fail} failing check${sum.fail === 1 ? "" : "s"} on ${pr.branch}` });
      if (pr.unresolvedThreads) out.push({ ...base, key: `${key}:${pr.number}:threads`, kind: "threads", detail: `${pr.unresolvedThreads} open review thread${pr.unresolvedThreads === 1 ? "" : "s"}` });
      else if (!sum.fail && !sum.pending && !pr.draft && pr.reviewDecision === "approved") out.push({ ...base, key: `${key}:${pr.number}:merge`, kind: "merge", detail: "Approved and green" });
    }
    for (const d of lanes(s.deployments)) {
      const top = d.list[0]!;
      if (top.state !== "failure" && top.state !== "error") continue;
      out.push({ key: `${key}:deploy:${d.environment}`, repo: s.repo, kind: "deploy", title: `Deploy to ${d.environment} failed`, detail: `${top.branch ?? top.ref} ${top.sha.slice(0, 7)}`.trim(), link: top.sha ? commitUrl(s, top.sha) : "#/repos", convId: top.convId ?? null });
    }
  }
  return out.sort((a, b) => RANK[a.kind] - RANK[b.kind]);
}

/** Deployments as one lane per environment, newest first in each; lanes ordered by their latest deploy. */
export function lanes(list: Deployment[]): { environment: string; list: Deployment[] }[] {
  const by = new Map<string, Deployment[]>();
  for (const d of [...list].sort((a, b) => b.createdAt - a.createdAt)) by.set(d.environment, [...(by.get(d.environment) ?? []), d]);
  return [...by].map(([environment, list]) => ({ environment, list }));
}
