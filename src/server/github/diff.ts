// Pure: which checks turned red between two polls of one repo -> "ci-failed" notifications.
import type { ServerEvent } from "@shared/api";
import { isFailing, type RepoSnapshot } from "./map";

type Notify = Extract<ServerEvent, { type: "notify" }>;

/** Every failing check, keyed by where it ran + name + commit, so a re-push that fails again counts as new. */
function failures(s: RepoSnapshot): Map<string, string> {
  const out = new Map<string, string>();
  for (const c of s.failingRunsOnDefault) out.set(`default:${c.name}:${c.headSha}`, `${c.name} on ${s.defaultBranch || "default branch"}`);
  for (const pr of s.pulls) {
    for (const c of pr.checks.filter(isFailing)) out.set(`pr${pr.number}:${c.name}:${c.headSha}`, `${c.name} on PR #${pr.number} (${pr.branch})`);
  }
  return out;
}

/** No previous poll = baseline only: never notify about failures that were already there. */
export function newFailures(prev: RepoSnapshot | undefined, next: RepoSnapshot): Notify[] {
  if (!prev) return [];
  const before = failures(prev);
  return [...failures(next)]
    .filter(([key]) => !before.has(key))
    .map(([, body]) => ({ type: "notify", kind: "ci-failed", convId: null, title: `CI failed: ${next.repo}`, body }));
}
