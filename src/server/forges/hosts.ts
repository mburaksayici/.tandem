// Which repo each folder points at, from its origin URL and the hosts saved accounts make known.
import type { Database } from "bun:sqlite";
import type { Folder, ForgeKind, RepoRef } from "@shared/types";
import { parseRemote } from "./remote";

/** Saved accounts on self-hosted hosts: host -> forge. */
export const knownHosts = (db: Database): Record<string, ForgeKind> =>
  Object.fromEntries(db.query<{ host: string; forge: ForgeKind }, []>("SELECT host, forge FROM forge_accounts").all().map((r) => [r.host, r.forge]));

/** Pure: a folder row's remote. Rows from before remote_url only know their GitHub repo. */
export function refOf(row: { remote_url: string | null; github_repo: string | null }, known: Record<string, ForgeKind>): RepoRef | null {
  if (row.remote_url) return parseRemote(row.remote_url, known);
  return row.github_repo ? { forge: "github", host: "github.com", repo: row.github_repo } : null;
}

/** Every folder with a remote tandem can place. */
export function folderRefs(db: Database): { id: string; ref: RepoRef }[] {
  const known = knownHosts(db);
  return db.query<{ id: string; remote_url: string | null; github_repo: string | null }, []>("SELECT id, remote_url, github_repo FROM folders WHERE is_git = 1").all()
    .flatMap((r) => { const ref = refOf(r, known); return ref ? [{ id: r.id, ref }] : []; });
}

export const refKey = (r: RepoRef) => `${r.forge}:${r.host}:${r.repo}`;

export type FolderRow = { id: string; panel_id: string; path: string; name: string; is_git: number; github_repo: string | null; remote_url: string | null };

/** A folders row -> the shared Folder, with its remote placed. */
export const toFolder = (r: FolderRow, known: Record<string, ForgeKind>): Folder =>
  ({ id: r.id, panelId: r.panel_id, path: r.path, name: r.name, isGit: !!r.is_git, remote: refOf(r, known) });
