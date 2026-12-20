// Pure: what changed in CI/CD between two polls of one repo -> notifications (red checks, PRs turning green, deploys landing).
import type { ServerEvent } from "@shared/api";
import type { CheckRun } from "@shared/types";
import { isFailing } from "./github/map";
import type { RepoSnapshot } from "./types";

type Notify = Extract<ServerEvent, { type: "notify" }>;

/** In-app link to a PR, addressed by a folder that points at its repo. */
export const prLink = (folderId: string, n: number) => `#/repos/${folderId}/pull/${n}`;
const note = (kind: Notify["kind"], title: string, body: string, link: string): Notify => ({ type: "notify", kind, convId: null, title, body, link });

/** Every failing check, keyed by where it ran + name + commit, so a re-push that fails again counts as new. */
function failures(s: RepoSnapshot, folderId: string): Map<string, Notify> {
  const out = new Map<string, Notify>();
  const title = `CI failed: ${s.repo}`;
  for (const c of s.failingRunsOnDefault) out.set(`default:${c.name}:${c.headSha}`, note("ci-failed", title, `${c.name} on ${s.defaultBranch || "default branch"}`, "#/repos"));
  for (const pr of s.pulls) {
    for (const c of pr.checks.filter(isFailing)) out.set(`pr${pr.number}:${c.name}:${c.headSha}`, note("ci-failed", title, `${c.name} on PR #${pr.number} (${pr.branch})`, prLink(folderId, pr.number)));
  }
  return out;
}

const PASS = new Set(["success", "skipped", "neutral"]);
const allGreen = (checks: CheckRun[]) => checks.length > 0 && checks.every((c) => c.status === "completed" && PASS.has(c.conclusion ?? ""));
const headOf = (checks: CheckRun[]) => checks[0]?.headSha;

/** No previous poll = baseline only: never notify about what was already there. */
export function ciChanges(prev: RepoSnapshot | undefined, next: RepoSnapshot, folderId: string): Notify[] {
  if (!prev) return [];
  const before = failures(prev, folderId);
  const out = [...failures(next, folderId)].filter(([key]) => !before.has(key)).map(([, n]) => n);

  // a PR we already knew whose checks just turned all green on this commit
  for (const pr of next.pulls) {
    const old = prev.pulls.find((p) => p.number === pr.number);
    if (!old || !allGreen(pr.checks) || (allGreen(old.checks) && headOf(old.checks) === headOf(pr.checks))) continue;
    out.push(note("ci-passed", `Checks passed: ${next.repo}`, `PR #${pr.number} ${pr.title}`, prLink(folderId, pr.number)));
  }

  // a deployment that reached success or failure since the last poll
  for (const d of next.deployments) {
    const was = prev.deployments.find((p) => p.id === d.id)?.state;
    if (was === d.state) continue;
    if (d.state === "success") out.push(note("ci-passed", `Deployed: ${next.repo}`, `${d.ref} to ${d.environment}`, "#/repos"));
    if (d.state === "failure" || d.state === "error") out.push(note("ci-failed", `Deploy failed: ${next.repo}`, `${d.ref} to ${d.environment}`, "#/repos"));
  }
  return out;
}
