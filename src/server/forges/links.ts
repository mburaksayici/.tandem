// Which conversation caused a code-host event. After each turn we record the commits it made, the branch they're on and any PR
// link it printed; CI runs, PRs and deploys are matched back on those. Git state, not command text: same for every agent and OS.
import type { Database } from "bun:sqlite";
import type { Id, RepoRef } from "@shared/types";
import { branchOf, headOf, newCommits } from "./git";
import { folderRefs, refKey } from "./hosts";
import type { RepoSnapshot } from "./types";

type Kind = "sha" | "branch" | "pr";
type Folder = { id: string; path: string };

const PR_URL = /https?:\/\/[^\s"'`<>)\]\\]+?\/(?:pull|pulls|pull-requests|merge_requests|pullrequest)\/(\d+)/gi;
// shortcut: org.visualstudio.com PR URLs don't match (their host differs from the remote's dev.azure.com); add if users hit it
/** Pure: numbers of PRs on `ref`'s repo that `text` links to. */
export function prsIn(text: string, ref: RepoRef): number[] {
  const out = new Set<number>();
  const repo = `/${ref.repo.toLowerCase()}/`;
  for (const m of text.matchAll(PR_URL)) {
    const url = m[0].toLowerCase().replace("/_git/", "/").replace("/-/", "/");
    if (url.includes(ref.host.toLowerCase()) && url.includes(repo)) out.add(Number(m[1]));
  }
  return [...out];
}

// "Fix login (#12)", "Merge pull request #12 from", "See merge request group/proj!12", "Merged PR 12: ...", "(pull request #12)"
const MERGED = /\(#(\d+)\)\s*$|^Merge pull request #(\d+)|merge request [\w./-]+!(\d+)|^Merged PR (\d+):|\(pull request #(\d+)\)/m;
/** Pure: the PR a merge or squash commit's message names, else null. */
export function prFromMessage(message: string | null | undefined): number | null {
  const m = message ? MERGED.exec(message) : null;
  const n = m?.slice(1).find(Boolean);
  return n ? Number(n) : null;
}

const MAINLINE = /^(main|master|develop|trunk|HEAD)$/; // every conversation touches these: not a signal

export function createLinks(db: Database) {
  const put = db.query("INSERT OR REPLACE INTO conv_links (conv_id, repo_key, kind, value, ts) VALUES (?, ?, ?, ?, ?)");
  const get = db.query<{ conv_id: string }, [string, string, string]>(
    "SELECT conv_id FROM conv_links WHERE repo_key = ? AND kind = ? AND value = ? ORDER BY ts DESC LIMIT 1");
  const link = (convId: Id, repoKey: string, kind: Kind, value: string) => put.run(convId, repoKey, kind, value, Date.now());
  const find = (repoKey: string, kind: Kind, value: string | null | undefined): Id | null =>
    value ? get.get(repoKey, kind, value)?.conv_id ?? null : null;
  const refOf = (folderId: string) => folderRefs(db).find((f) => f.id === folderId)?.ref ?? null;

  return {
    find,
    /** HEAD of each git folder, taken before a turn. */
    async heads(folders: Folder[]): Promise<Record<string, string | null>> {
      const out: Record<string, string | null> = {};
      await Promise.all(folders.filter((f) => refOf(f.id)).map(async (f) => { out[f.id] = await headOf(f.path); }));
      return out;
    },
    /** After a turn: its new commits, their branch (unless mainline), and PR links in what the turn printed. */
    async recordTurn(convId: Id, turn: number, folders: Folder[], before: Record<string, string | null>) {
      const text = db.query<{ raw: string }, [string, number]>("SELECT raw FROM messages WHERE conv_id = ? AND turn = ?").all(convId, turn).map((m) => m.raw).join("\n");
      for (const f of folders) {
        const ref = refOf(f.id);
        if (!ref || !(f.id in before)) continue;
        const key = refKey(ref);
        const [commits, branch] = await Promise.all([newCommits(f.path, before[f.id] ?? null), branchOf(f.path)]);
        for (const sha of commits) link(convId, key, "sha", sha);
        if (commits.length && branch && !MAINLINE.test(branch)) link(convId, key, "branch", branch);
        for (const n of prsIn(text, ref)) link(convId, key, "pr", String(n));
      }
    },
    /** Sets `convId` on PRs and deploys (and `pull` on deploys) of a fresh snapshot; a PR matched by commit or branch is remembered by number. */
    annotate(ref: RepoRef, snap: RepoSnapshot): RepoSnapshot {
      const key = refKey(ref);
      const pulls = snap.pulls.map((pr) => {
        const direct = find(key, "pr", String(pr.number));
        const convId = direct ?? find(key, "sha", pr.headSha) ?? find(key, "branch", pr.branch);
        if (convId && !direct) link(convId, key, "pr", String(pr.number)); // survives the squash merge that renames every commit
        return { ...pr, convId };
      });
      const deployments = snap.deployments.map((d) => {
        const pull = prFromMessage(d.message);
        return { ...d, pull, convId: find(key, "sha", d.sha) ?? find(key, "pr", pull === null ? null : String(pull)) ?? find(key, "branch", d.branch) };
      });
      return { ...snap, pulls, deployments };
    },
    /** The conversation behind a commit on this repo, for checks that only know their commit. */
    bySha: (ref: RepoRef, sha: string) => find(refKey(ref), "sha", sha),
  };
}
