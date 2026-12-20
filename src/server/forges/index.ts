import { zMergePull, zPullComment, zRemoveAccount, zSaveAccount } from "@shared/api";
import type { ForgeAccount, ForgeKind } from "@shared/types";
import { HttpError, route, type AreaRoutes } from "../route";
import { readCredential, removeCredential, saveCredential } from "./credentials";
import { folderRefs } from "./hosts";
import { createRepoPoller } from "./poller";
import { createForges } from "./registry";
import type { Credential } from "./types";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export const forges: AreaRoutes = (ctx) => {
  const all = createForges();
  const poller = createRepoPoller({ db: ctx.db, emit: ctx.emit, forges: all, readCredential });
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
  async function target(params: Record<string, string>) {
    const number = Number(params.number);
    if (!Number.isInteger(number) || number < 1) throw new HttpError(400, "bad pull request number");
    const ref = folderRefs(ctx.db).find((f) => f.id === params.folderId)?.ref;
    if (!ref) throw new HttpError(404, "that folder has no repo on a known code host");
    const forge = all[ref.forge];
    const found = await readCredential(ref.forge, ref.host);
    if (!found) throw new HttpError(400, `Not signed in to ${forge.label} (${ref.host}). Add an account in Settings → Code hosts.`);
    return { ref, number, forge, cred: found.cred };
  }
  const wrap = async <T>(label: string, work: () => Promise<T>) => {
    try { return await work(); } catch (err) {
      if (err instanceof HttpError) throw err;
      const msg = message(err);
      throw new HttpError(400, msg === "token rejected" ? `${label} rejected the saved credential. Update it in Settings → Code hosts.` : msg);
    }
  };

  return [
    route("GET /api/repos", () => poller.statuses()),
    route("GET /api/repos/:folderId/pulls/:number", async ({ params }) => {
      const t = await target(params);
      const detail = await wrap(t.forge.label, () => t.forge.pull(t.ref, t.number, t.cred));
      return { ...detail, forge: t.ref.forge, host: t.ref.host };
    }),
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
        throw new HttpError(400, msg === "token rejected" ? `${forge.label} rejected that ${body.forge === "aws" ? "key" : "token"}.` : msg);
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
