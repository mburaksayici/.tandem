// Commits in a user's git folder during a time window. READ-ONLY: `git log` only, never anything that writes.
import type { Id, Ms, TimelineCommit } from "@shared/types";

const FIELD = "\x1f", RECORD = "\x1e";
const FORMAT = `%H${FIELD}%ct${FIELD}%s${RECORD}`;
// shortcut: caps one entry at 50 commits per folder; page if someone logs a whole quarter in one go
const MAX = 50;

/** `git log --format=FORMAT` stdout -> commits, newest first as git prints them. Skips malformed records. */
export function parseGitLog(stdout: string, folderId: Id): TimelineCommit[] {
  return stdout.split(RECORD).flatMap((rec) => {
    const [sha, ct, subject] = rec.trim().split(FIELD);
    const ts = Number(ct) * 1000;
    return sha && /^[0-9a-f]{40}$/.test(sha) && Number.isFinite(ts) && subject !== undefined ? [{ folderId, sha, subject, ts }] : [];
  });
}

/** Commits on any local branch of `path` committed in [since, until]. Throws if git fails. */
export async function readCommits(path: string, folderId: Id, since: Ms, until: Ms): Promise<TimelineCommit[]> {
  const sec = (ms: Ms) => `@${Math.floor(ms / 1000)} +0000`; // git reads "@<unix> <tz>" exactly; bare "@<unix>" is guessed at
  const proc = Bun.spawn(
    ["git", "-C", path, "log", "--branches", `--since=${sec(since)}`, `--until=${sec(until + 999)}`, `-n${MAX}`, `--format=${FORMAT}`],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } },
  );
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  if (code !== 0) throw new Error(`git log in ${path} exited ${code}: ${err.trim()}`);
  return parseGitLog(out, folderId);
}
