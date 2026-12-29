import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { zAddFolders, zCreatePanel, zUpdatePanel } from "@shared/api";
import type { Folder, Panel } from "@shared/types";
import type { ServerCtx } from "../ctx";
import { HttpError, route, type AreaRoutes } from "../route";
import { knownHosts, toFolder, type FolderRow } from "../forges/hosts";
import { parseRemote } from "../forges/remote";

/** 1 default panel + up to 3 more (MOTTOS: "1 panel default, 2-3 addable"). */
export const MAX_PANELS = 4;


const toPanel = (r: { id: string; name: string; order: number; created_at: number }): Panel => ({ id: r.id, name: r.name, order: r.order, createdAt: r.created_at });

async function git(dir: string, args: string[]): Promise<string | null> {
  const proc = Bun.spawn(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(proc.stdout).text();
  return (await proc.exited) === 0 ? out.trim() : null;
}

/** Is `dir` inside a git work tree, and where does its origin point? */
async function inspectFolder(dir: string): Promise<{ isGit: boolean; remoteUrl: string | null; githubRepo: string | null }> {
  if ((await git(dir, ["rev-parse", "--show-toplevel"])) === null) return { isGit: false, remoteUrl: null, githubRepo: null };
  const origin = await git(dir, ["remote", "get-url", "origin"]);
  const ref = origin ? parseRemote(origin) : null;
  return { isGit: true, remoteUrl: origin, githubRepo: ref?.forge === "github" && ref.host === "github.com" ? ref.repo : null };
}

export const panels: AreaRoutes = ({ db, emit }: ServerCtx) => {
  /** A live panel; `removed` also finds a soft-deleted one (its folders still label its conversations in History). */
  const getPanel = (id: string, removed = false) => {
    const row = db.query<Parameters<typeof toPanel>[0], [string]>(`SELECT * FROM panels WHERE id = ?${removed ? "" : " AND deleted_at IS NULL"}`).get(id);
    if (!row) throw new HttpError(404, "This panel no longer exists.");
    return toPanel(row);
  };
  const listFolders = (panelId: string) => {
    const known = knownHosts(db);
    return db.query<FolderRow, [string]>(`SELECT * FROM folders WHERE panel_id = ? ORDER BY rowid`).all(panelId).map((r) => toFolder(r, known));
  };
  // folders added before remote_url existed: read their origin once, in the background
  void Promise.all(db.query<{ id: string; path: string }, []>("SELECT id, path FROM folders WHERE is_git = 1 AND remote_url IS NULL").all()
    .map(async (f) => {
      const origin = await git(f.path, ["remote", "get-url", "origin"]);
      if (origin) db.query("UPDATE folders SET remote_url = ? WHERE id = ?").run(origin, f.id);
    })).catch((err) => console.error(`[panels] remote backfill failed: ${err}`));
  const insertPanel = (name: string) => {
    const { next } = db.query<{ next: number }, []>(`SELECT COALESCE(MAX("order") + 1, 0) AS next FROM panels`).get()!;
    const panel: Panel = { id: crypto.randomUUID(), name, order: next, createdAt: Date.now() };
    db.query(`INSERT INTO panels (id, name, "order", created_at) VALUES (?, ?, ?, ?)`).run(panel.id, panel.name, panel.order, panel.createdAt);
    emit({ type: "panel.updated", panel });
    return panel;
  };
  const panelCount = () => db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM panels WHERE deleted_at IS NULL`).get()!.n;

  return [
    route("GET /api/panels", () => {
      if (panelCount() === 0) insertPanel("Panel 1");
      return db.query<Parameters<typeof toPanel>[0], []>(`SELECT * FROM panels WHERE deleted_at IS NULL ORDER BY "order", created_at`).all().map(toPanel);
    }),

    route("GET /api/panels/removed", () =>
      db.query<Parameters<typeof toPanel>[0], []>(`SELECT * FROM panels WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC`).all().map(toPanel)),

    route("POST /api/panels/:id/restore", ({ params }) => {
      const panel = getPanel(params.id!, true);
      if (panelCount() >= MAX_PANELS) throw new HttpError(400, `You can have ${MAX_PANELS} panels. Remove one to bring back “${panel.name}”.`);
      db.query(`UPDATE panels SET deleted_at = NULL WHERE id = ?`).run(panel.id);
      emit({ type: "panel.updated", panel });
      return panel;
    }),

    route("POST /api/panels", ({ body }) => {
      if (panelCount() >= MAX_PANELS) throw new HttpError(400, `You can have ${MAX_PANELS} panels. Remove one first.`);
      return insertPanel(body.name);
    }, zCreatePanel),

    route("PATCH /api/panels/:id", ({ params, body }) => {
      const panel = { ...getPanel(params.id!), ...body };
      db.query(`UPDATE panels SET name = ?, "order" = ? WHERE id = ?`).run(panel.name, panel.order, panel.id);
      emit({ type: "panel.updated", panel });
      return panel;
    }, zUpdatePanel),

    route("DELETE /api/panels/:id", ({ params }) => {
      const panel = getPanel(params.id!);
      if (panelCount() === 1) throw new HttpError(400, "You need at least one panel.");
      // soft delete: folders, apps and conversations stay, History still finds them and restores the panel. Open ones would run unseen.
      const { n } = db.query<{ n: number }, [string]>(`SELECT COUNT(*) AS n FROM conversations WHERE panel_id = ? AND status = 'open'`).get(panel.id)!;
      if (n > 0) throw new HttpError(400, `“${panel.name}” has ${n} open conversation${n === 1 ? "" : "s"}. Close ${n === 1 ? "it" : "them"}, then remove the panel.`);
      db.query(`UPDATE panels SET deleted_at = ? WHERE id = ?`).run(Date.now(), panel.id);
      return { ok: true as const };
    }),

    route("GET /api/panels/:id/folders", ({ params }) => listFolders(getPanel(params.id!, true).id)),

    route("POST /api/panels/:id/folders", async ({ params, body }) => {
      const panel = getPanel(params.id!);
      for (const path of body.paths) {
        if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) throw new HttpError(400, `There is no folder at ${path}.`);
      }
      // canonical paths (/tmp -> /private/tmp) so they match the paths the agent reports
      const paths = [...new Set(body.paths.map((p) => realpathSync(resolve(p))))];
      const found = await Promise.all(paths.map(inspectFolder));
      const insert = db.query(`INSERT OR IGNORE INTO folders (id, panel_id, path, name, is_git, github_repo, remote_url) VALUES (?, ?, ?, ?, ?, ?, ?)`);
      db.transaction(() => paths.forEach((path, i) =>
        insert.run(crypto.randomUUID(), panel.id, path, basename(path) || path, found[i]!.isGit ? 1 : 0, found[i]!.githubRepo, found[i]!.remoteUrl)))();
      const folders = listFolders(panel.id);
      emit({ type: "folders.updated", panelId: panel.id, folders });
      return folders;
    }, zAddFolders),

    // shortcut: one level deep only; go deeper if repos sit in nested workspace folders
    route("GET /api/panels/:id/nested-repos", async ({ params }) => {
      const folders = listFolders(getPanel(params.id!).id);
      const connected = new Set(folders.map((f) => f.path));
      const children = (dir: string) => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } }; // a folder gone from disk has none
      const repos = folders.filter((f) => !f.isGit).flatMap((f) => children(f.path).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => join(f.path, d.name)))
        .filter((path) => !connected.has(path) && existsSync(join(path, ".git")));
      const known = knownHosts(db);
      const found = await Promise.all(repos.map(async (path) => {
        const origin = await git(path, ["remote", "get-url", "origin"]);
        const remote = origin ? parseRemote(origin, known) : null;
        return remote ? [{ path, name: basename(path), remote }] : [];
      }));
      return found.flat();
    }),

    route("DELETE /api/folders/:id", ({ params }) => {
      const row = db.query<{ panel_id: string }, [string]>(`SELECT panel_id FROM folders WHERE id = ?`).get(params.id!);
      if (!row) throw new HttpError(404, "This folder is already disconnected.");
      const { n } = db.query<{ n: number }, [string]>(
        `SELECT COUNT(*) AS n FROM conversation_folders cf JOIN conversations c ON c.id = cf.conv_id WHERE cf.folder_id = ? AND c.status = 'open'`,
      ).get(params.id!)!;
      if (n > 0) throw new HttpError(400, `${n} open conversation${n === 1 ? " uses" : "s use"} this folder. Close ${n === 1 ? "it" : "them"}, then disconnect the folder.`);
      db.query(`DELETE FROM folders WHERE id = ?`).run(params.id!);
      emit({ type: "folders.updated", panelId: row.panel_id, folders: listFolders(row.panel_id) });
      return { ok: true as const };
    }),
  ];
};
