import { realpathSync } from "node:fs";
import { basename, join } from "node:path";
import { zMergePull, zPullComment, zPushReply, zRemoveAccount, zSaveAccount, zThreadReply, zThreadResolve } from "@shared/api";
import type { ForgeAccount, ForgeKind, RepoRef } from "@shared/types";
import { HttpError, route, type AreaRoutes } from "../route";
import { readCredential, removeCredential, saveCredential } from "./credentials";
import { addWorktree, behindBy, branchOf, commitInfo, git, gitOrThrow, isBranchName } from "./git";
import { folderRefs, knownHosts, refKey, toFolder, type FolderRow } from "./hosts";
import { createLinks } from "./links";
import { createRepoPoller } from "./poller";
import { createForges } from "./registry";
import type { Credential, RepoSnapshot } from "./types";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const forges: AreaRoutes = (ctx) => {
  const all = createForges();
  const links = createLinks(ctx.db);
  const folderRow = (id: string) => ctx.db.query<FolderRow, [string]>("SELECT * FROM folders WHERE id = ?").get(id);
  /** Local folders of one repo (worktrees included), for git facts the host didn't send. */
  const dirsOf = (ref: RepoRef) => folderRefs(ctx.db).filter((f) => refKey(f.ref) === refKey(ref)).map((f) => folderRow(f.id)!.path);
  const commits = new Map<string, { message: string; author: string } | null>(); // sha -> facts; commits never change

  /** Deploys get their commit's subject and author from local git when the host didn't say, and how far behind the default branch the latest per environment is; then conversation links. */
  async function enrich(ref: RepoRef, snap: RepoSnapshot): Promise<RepoSnapshot> {
    const dir = dirsOf(ref)[0];
    if (!dir) return links.annotate(ref, snap);
    const latest = new Set(snap.deployments.filter((d, i, all) => all.findIndex((x) => x.environment === d.environment) === i));
    const deployments = await Promise.all(snap.deployments.map(async (d) => {
      if (d.sha && !d.message && !commits.has(d.sha)) commits.set(d.sha, await commitInfo(dir, d.sha));
      const info = d.sha ? commits.get(d.sha) : null;
      const behind = latest.has(d) && d.sha ? await behindBy(dir, d.sha, snap.defaultBranch) : null;
      return { ...d, message: d.message ?? info?.message ?? null, author: d.author ?? info?.author ?? null, behind };
    }));
    if (commits.size > 2000) commits.clear();
    return links.annotate(ref, { ...snap, deployments });
  }
  const logins = (ref: RepoRef) => ctx.db.query<{ login: string | null }, [string, string]>("SELECT login FROM forge_accounts WHERE forge = ? AND host = ?")
    .all(ref.forge, ref.host).flatMap((r) => (r.login ? [r.login] : []));
  const poller = createRepoPoller({
    db: ctx.db, emit: ctx.emit, forges: all, readCredential, enrich,
    notifyOpts: (ref) => ({ me: logins(ref), bySha: (sha) => links.bySha(ref, sha) }),
  });
  poller.start(); // shortcut: runs for the server's lifetime, no stop on shutdown; the process exit ends it
  const refresh = () => poller.poll().catch((err) => console.error(`[forges] poll after change failed: ${message(err)}`));

  // who an env or CLI credential belongs to, checked once per run (saved ones keep their login in the table)
  const verified = new Map<string, { login: string | null; error: string | null }>();

  async function account(forge: ForgeKind, host: string): Promise<ForgeAccount> {
    const row = ctx.db.query<{ login: string | null; username: string | null }, [string, string]>(
      "SELECT login, username FROM forge_accounts WHERE forge = ? AND host = ?").get(forge, host);
    const found = await readCredential(forge, host);
    const base = { forge, host, connected: !!found, source: found?.source ?? null, username: found?.cred.username ?? row?.username ?? null };
    if (!found) return { ...base, login: null, error: null };
    if (found.source === "saved" && row?.login) return { ...base, login: row.login, error: null };
    const key = `${forge}:${host}:${found.source}`;
    if (!verified.has(key)) {
      const check = await all[forge].verify(host, found.cred).then((login) => ({ login, error: null }), (err) => ({ login: null, error: message(err) }));
      verified.set(key, check);
    }
    return { ...base, ...verified.get(key)! };
  }

  /** Each forge's public host, every saved account, and every host a connected folder points at. */
  async function accounts(): Promise<ForgeAccount[]> {
    const pairs = new Map<string, [ForgeKind, string]>();
    const add = (forge: ForgeKind, host: string) => pairs.set(`${forge}:${host}`, [forge, host]);
    for (const f of Object.values(all)) if (f.defaultHost && f.kind !== "aws") add(f.kind, f.defaultHost);
    for (const r of ctx.db.query<{ forge: ForgeKind; host: string }, []>("SELECT forge, host FROM forge_accounts").all()) add(r.forge, r.host);
    for (const { ref } of folderRefs(ctx.db)) add(ref.forge, ref.host);
    if (![...pairs.values()].some(([f]) => f === "aws")) add("aws", all.aws.defaultHost!); // AWS keys are per region: show one row
    return Promise.all([...pairs.values()].map(([forge, host]) => account(forge, host)));
  }
  const announce = async () => ctx.emit({ type: "accounts.updated", accounts: await accounts() });

  /** The folder's repo, its forge and a credential; only repos behind a connected folder are ever addressed. */
  async function repoOf(folderId: string | undefined) {
    const ref = folderRefs(ctx.db).find((f) => f.id === folderId)?.ref;
    if (!ref) throw new HttpError(404, "This folder has no repo on GitHub, GitLab or another supported code host.");
    const forge = all[ref.forge];
    const found = await readCredential(ref.forge, ref.host);
    if (!found) throw new HttpError(400, `Not signed in to ${forge.label} (${ref.host}). Add an account in Settings → Code hosts.`);
    return { ref, forge, cred: found.cred };
  }
  async function target(params: Record<string, string>) {
    const number = Number(params.number);
    if (!Number.isInteger(number) || number < 1) throw new HttpError(400, "bad pull request number");
    return { ...(await repoOf(params.folderId)), number };
  }
  /** The PR's head branch: from the last poll when it's there, else from the host. */
  async function headBranch(t: Awaited<ReturnType<typeof target>>) {
    const polled = (await poller.statuses()).find((s) => refKey(s) === refKey(t.ref))?.pulls.find((p) => p.number === t.number)?.branch;
    return polled ?? (await wrap(t.forge.label, () => t.forge.pull(t.ref, t.number, t.cred))).head;
  }
  const wrap = async <T>(label: string, work: () => Promise<T>) => {
    try { return await work(); } catch (err) {
      if (err instanceof HttpError) throw err;
      const msg = message(err);
      throw new HttpError(400, msg === "token rejected" ? `${label} refused your sign-in. Update it in Settings → Code hosts.` : msg);
    }
  };

  return [
    route("GET /api/repos", () => poller.statuses()),
    route("GET /api/repos/:folderId/pulls/:number", async ({ params }) => {
      const t = await target(params);
      const detail = await wrap(t.forge.label, () => t.forge.pull(t.ref, t.number, t.cred));
      const key = refKey(t.ref);
      const convId = links.find(key, "pr", String(t.number)) ?? links.find(key, "sha", detail.headSha) ?? links.find(key, "branch", detail.head);
      return { ...detail, forge: t.ref.forge, host: t.ref.host, convId };
    }),
    route("POST /api/repos/:folderId/pulls/:number/reply", async ({ params, body }) => {
      const t = await target(params);
      await wrap(t.forge.label, () => t.forge.reply(t.ref, t.number, body.threadId, body.body, t.cred));
      void refresh();
      return { ok: true as const };
    }, zThreadReply),
    route("POST /api/repos/:folderId/pulls/:number/resolve", async ({ params, body }) => {
      const t = await target(params);
      await wrap(t.forge.label, () => t.forge.resolve(t.ref, t.number, body.threadId, t.cred));
      void refresh();
      return { ok: true as const };
    }, zThreadResolve),
    route("GET /api/repos/:folderId/checks/:checkId/log", async ({ params }) => {
      const checkId = Number(params.checkId);
      if (!Number.isSafeInteger(checkId)) throw new HttpError(400, "bad check id");
      const t = await repoOf(params.folderId);
      return { log: await wrap(t.forge.label, () => t.forge.checkLog(t.ref, checkId, t.cred)) };
    }),
    route("POST /api/repos/:folderId/pulls/:number/workspace", async ({ params }) => {
      const t = await target(params);
      const head = await headBranch(t);
      const source = folderRow(params.folderId!)!;
      const known = knownHosts(ctx.db);
      // a folder of this repo already on the branch: work there
      for (const f of folderRefs(ctx.db).filter((f) => refKey(f.ref) === refKey(t.ref))) {
        const row = folderRow(f.id)!;
        if (row.panel_id === source.panel_id && (await branchOf(row.path)) === head) return { folder: toFolder(row, known), created: false };
      }
      const root = join(ctx.dataDir, "worktrees");
      const path = realpathSync(await addWorktree(source.path, head, root, `${basename(t.ref.repo)}-${t.number}`).catch((err: Error) => { throw new HttpError(400, err.message); }));
      ctx.db.query("INSERT OR IGNORE INTO folders (id, panel_id, path, name, is_git, github_repo, remote_url) VALUES (?, ?, ?, ?, 1, ?, ?)")
        .run(crypto.randomUUID(), source.panel_id, path, `${basename(t.ref.repo)} #${t.number}`, source.github_repo, source.remote_url);
      const rows = ctx.db.query<FolderRow, [string]>("SELECT * FROM folders WHERE panel_id = ? ORDER BY rowid").all(source.panel_id);
      ctx.emit({ type: "folders.updated", panelId: source.panel_id, folders: rows.map((r) => toFolder(r, known)) });
      return { folder: toFolder(rows.find((r) => r.path === path)!, known), created: true };
    }),
    route("POST /api/repos/:folderId/pulls/:number/push-reply", async ({ params, body }) => {
      const t = await target(params);
      const ws = folderRefs(ctx.db).find((f) => f.id === body.folderId);
      if (!ws || refKey(ws.ref) !== refKey(t.ref)) throw new HttpError(400, "That folder holds a different repo.");
      const dir = folderRow(ws.id)!.path;
      const head = await headBranch(t);
      if (!isBranchName(head)) throw new HttpError(400, `Can't push to a branch named “${head}”.`);
      if ((await branchOf(dir)) !== head) throw new HttpError(400, `The folder is on another branch. Switch it to ${head}, then push again.`);
      await gitOrThrow(dir, ["push", "origin", `HEAD:refs/heads/${head}`]).catch((err: Error) => { throw new HttpError(400, `Push failed: ${err.message}`); });
      const sha = (await git(dir, ["rev-parse", "--short", "HEAD"])) ?? "HEAD";
      const errors: string[] = [];
      let replied = 0;
      for (const id of body.threadIds) {
        try {
          await t.forge.reply(t.ref, t.number, id, `Fixed in \`${sha}\`.`, t.cred);
          replied++;
          if (body.resolve) await t.forge.resolve(t.ref, t.number, id, t.cred).catch((err: Error) => { if (!/can't resolve/.test(err.message)) throw err; });
        } catch (err) { errors.push(message(err)); }
      }
      void refresh();
      return { sha, replied, errors };
    }, zPushReply),
    route("POST /api/repos/:folderId/pulls/:number/merge", async ({ params, body }) => {
      const t = await target(params);
      await wrap(t.forge.label, () => t.forge.merge(t.ref, t.number, body.method, t.cred));
      void refresh();
      return { ok: true as const };
    }, zMergePull),
    route("POST /api/repos/:folderId/pulls/:number/comments", async ({ params, body }) => {
      const t = await target(params);
      await wrap(t.forge.label, () => t.forge.comment(t.ref, t.number, body.body, t.cred));
      void refresh();
      return { ok: true as const };
    }, zPullComment),

    route("GET /api/forges/accounts", () => accounts()),
    route("POST /api/forges/accounts", async ({ body }) => {
      const forge = all[body.forge];
      const cred: Credential = { token: body.token, ...(body.username && { username: body.username }) };
      const login = await forge.verify(body.host, cred).catch((err) => {
        const msg = message(err);
        throw new HttpError(400, msg === "token rejected" ? `${forge.label} refused that ${body.forge === "aws" ? "key" : "token"}. Check that you copied all of it and that it has not expired.` : msg);
      });
      await saveCredential(body.forge, body.host, cred).catch((err) => { throw new HttpError(500, message(err)); });
      ctx.db.query("INSERT OR REPLACE INTO forge_accounts (forge, host, login, username, saved_at) VALUES (?, ?, ?, ?, ?)")
        .run(body.forge, body.host, login, body.username ?? null, Date.now());
      verified.clear();
      void announce();
      void refresh();
      return account(body.forge, body.host);
    }, zSaveAccount),
    route("DELETE /api/forges/accounts", async ({ body }) => {
      await removeCredential(body.forge, body.host);
      ctx.db.query("DELETE FROM forge_accounts WHERE forge = ? AND host = ?").run(body.forge, body.host);
      verified.clear();
      void announce();
      void refresh();
      return { ok: true as const };
    }, zRemoveAccount),
  ];
};
