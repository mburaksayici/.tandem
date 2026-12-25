// Pure: what changed between two polls of one repo -> notifications (red checks, PRs turning green, deploys landing, new PR comments).
import type { ServerEvent } from "@shared/api";
import type { CheckRun } from "@shared/types";
import { isFailing } from "./github/map";
import type { RepoSnapshot } from "./types";

type Notify = Extract<ServerEvent, { type: "notify" }>;

/** In-app link to a PR, addressed by a folder that points at its repo. */
export const prLink = (folderId: string, n: number) => `#/repos/${folderId}/pull/${n}`;
/** Who the user is on this host, so their own comments don't notify; and the conversation behind a commit. */
export interface NotifyOpts { me?: string[]; bySha?: (sha: string) => string | null; now?: number }

/** Every failing check, keyed by where it ran + name + commit, so a re-push that fails again counts as new. */
function failures(s: RepoSnapshot, folderId: string, note: Note, bySha: NotifyOpts["bySha"]): Map<string, Notify> {
  const out = new Map<string, Notify>();
  const title = `CI failed: ${s.repo}`;
  for (const c of s.failingRunsOnDefault) out.set(`default:${c.name}:${c.headSha}`, note("ci-failed", title, `${c.name} on ${s.defaultBranch || "default branch"} (${c.headSha.slice(0, 7)})`, "#/repos", bySha?.(c.headSha) ?? null));
  for (const pr of s.pulls) {
    for (const c of pr.checks.filter(isFailing)) out.set(`pr${pr.number}:${c.name}:${c.headSha}`, note("ci-failed", title, `${c.name} on PR #${pr.number} (${pr.branch})`, prLink(folderId, pr.number), pr.convId ?? null));
  }
  return out;
}
type Note = (kind: Notify["kind"], title: string, body: string, link: string, convId: string | null) => Notify;

const PASS = new Set(["success", "skipped", "neutral"]);
const allGreen = (checks: CheckRun[]) => checks.length > 0 && checks.every((c) => c.status === "completed" && PASS.has(c.conclusion ?? ""));
const headOf = (checks: CheckRun[]) => checks[0]?.headSha;

/** No previous poll = baseline only: never notify about what was already there. */
export function ciChanges(prev: RepoSnapshot | undefined, next: RepoSnapshot, folderId: string, opts: NotifyOpts = {}): Notify[] {
  if (!prev) return [];
  const at = opts.now ?? Date.now();
  const note: Note = (kind, title, body, link, convId) => ({ type: "notify", kind, convId, title, body, link, repo: next.repo, at });
  const before = failures(prev, folderId, note, opts.bySha);
  const out = [...failures(next, folderId, note, opts.bySha)].filter(([key]) => !before.has(key)).map(([, n]) => n);

  // a PR we already knew whose checks just turned all green on this commit
  for (const pr of next.pulls) {
    const old = prev.pulls.find((p) => p.number === pr.number);
    if (!old || !allGreen(pr.checks) || (allGreen(old.checks) && headOf(old.checks) === headOf(pr.checks))) continue;
    out.push(note("ci-passed", `Checks passed: ${next.repo}`, `PR #${pr.number} ${pr.title}`, prLink(folderId, pr.number), pr.convId ?? null));
  }

  // new comments on a PR we already knew, one notification per author (a review bot posts many at once); never your own
  const me = new Set((opts.me ?? []).map((l) => l.toLowerCase()));
  for (const pr of next.pulls) {
    const old = prev.pulls.find((p) => p.number === pr.number);
    if (!old) continue;
    const seen = new Set(old.comments.map((c) => c.id));
    const byAuthor = new Map<string, number>();
    for (const c of pr.comments) if (!seen.has(c.id) && !me.has(c.author.toLowerCase())) byAuthor.set(c.author, (byAuthor.get(c.author) ?? 0) + 1);
    for (const [author, n] of byAuthor) {
      out.push(note("comment", `${author} commented: ${next.repo}`, `${n === 1 ? "1 comment" : `${n} comments`} on PR #${pr.number} ${pr.title}`, prLink(folderId, pr.number), pr.convId ?? null));
    }
  }

  // a deployment that reached success or failure since the last poll
  for (const d of next.deployments) {
    const was = prev.deployments.find((p) => p.id === d.id)?.state;
    if (was === d.state) continue;
    const what = `${d.branch ?? d.ref}${d.sha ? ` (${d.sha.slice(0, 7)})` : ""} to ${d.environment}`;
    if (d.state === "success") out.push(note("ci-passed", `Deployed: ${next.repo}`, what, "#/repos", d.convId ?? null));
    if (d.state === "failure" || d.state === "error") out.push(note("ci-failed", `Deploy failed: ${next.repo}`, what, "#/repos", d.convId ?? null));
  }
  return out;
}
