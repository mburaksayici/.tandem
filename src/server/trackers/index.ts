import { zNewTask, zSaveTracker, zTrackerRef, zTrackerRefresh, zTrackerScope } from "@shared/api";
import type { TrackerKind } from "@shared/types";
import { fromKeychain, firstCredential, removeCredential, saveCredential } from "../forges/credentials";
import type { Credential } from "../forges/types";
import { HttpError, route, type AreaRoutes } from "../route";
import { createTrackerPoller } from "./poller";
import { createTrackers } from "./registry";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));
const slot = (kind: TrackerKind) => `tracker-${kind}`; // keychain account prefix: shares the forges' keychain code, never their entries

const readCredential = async (kind: TrackerKind, host: string): Promise<Credential | null> => (await firstCredential([fromKeychain], slot(kind), host))?.cred ?? null;

export const trackers: AreaRoutes = (ctx) => {
  const all = createTrackers();
  const poller = createTrackerPoller({ db: ctx.db, emit: ctx.emit, trackers: all, readCredential });
  poller.start(); // shortcut: runs for the server's lifetime, no stop on shutdown; the process exit ends it
  const account = (kind: TrackerKind, host: string) => poller.accounts().find((a) => a.kind === kind && a.host === host)!;
  const refresh = (kind: TrackerKind, host: string) => poller.poll({ kind, host }).catch((err) => console.error(`[trackers] refresh failed: ${message(err)}`));

  /** Saved credential of an existing account; the UI never sends the secret twice. */
  async function target(kind: TrackerKind, host: string) {
    if (!poller.accounts().some((a) => a.kind === kind && a.host === host)) throw new HttpError(404, "That tracker is not connected. Connect it in Tasks.");
    const cred = await readCredential(kind, host);
    if (!cred) throw new HttpError(400, `Not signed in to ${all[kind].label}. Connect it again.`);
    return { tracker: all[kind], cred };
  }
  const wrap = async <T>(label: string, work: () => Promise<T>) => {
    try { return await work(); } catch (err) {
      if (err instanceof HttpError) throw err;
      const msg = message(err);
      throw new HttpError(400, msg === "token rejected" ? `${label} refused that token. Check that you copied all of it and that it has not expired.` : msg);
    }
  };

  return [
    route("GET /api/trackers/accounts", () => poller.accounts()),
    route("GET /api/trackers/tasks", () => poller.tasks()),
    route("POST /api/trackers/accounts", async ({ body }) => {
      const tracker = all[body.kind];
      if (!tracker.defaultHost && body.host === "") throw new HttpError(400, `${tracker.label} needs its address`);
      const cred: Credential = { token: body.token, ...(body.username && { username: body.username }) };
      const login = await wrap(tracker.label, () => tracker.verify(body.host, cred));
      await saveCredential(slot(body.kind), body.host, cred).catch((err) => { throw new HttpError(500, message(err)); });
      ctx.db.query("INSERT OR REPLACE INTO tracker_accounts (kind, host, login, username, scope, saved_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(body.kind, body.host, login, body.username ?? null, body.scope ? JSON.stringify(body.scope) : null, Date.now());
      await refresh(body.kind, body.host);
      return account(body.kind, body.host);
    }, zSaveTracker),
    route("DELETE /api/trackers/accounts", async ({ body }) => {
      await removeCredential(slot(body.kind), body.host);
      ctx.db.query("DELETE FROM tracker_accounts WHERE kind = ? AND host = ?").run(body.kind, body.host);
      poller.forget(body.kind, body.host);
      poller.announce();
      return { ok: true as const };
    }, zTrackerRef),
    route("POST /api/trackers/scope", async ({ body }) => {
      await target(body.kind, body.host);
      ctx.db.query("UPDATE tracker_accounts SET scope = ? WHERE kind = ? AND host = ?").run(body.scope ? JSON.stringify(body.scope) : null, body.kind, body.host);
      await refresh(body.kind, body.host);
      return account(body.kind, body.host);
    }, zTrackerScope),
    route("POST /api/trackers/refresh", async ({ body }) => {
      await poller.poll(body.kind && body.host ? { kind: body.kind, host: body.host } : true);
      return { ok: true as const };
    }, zTrackerRefresh),
    route("GET /api/trackers/destinations/:kind/:host", async ({ params }) => {
      const kind = params.kind as TrackerKind;
      if (!(kind in all)) throw new HttpError(404, "unknown tracker");
      const { tracker, cred } = await target(kind, params.host!);
      return wrap(tracker.label, () => tracker.destinations(params.host!, cred));
    }),
    route("POST /api/trackers/tasks", async ({ body }) => {
      const { tracker, cred } = await target(body.kind, body.host);
      const made = await wrap(tracker.label, () => tracker.create(body.host, cred, { title: body.title, notes: body.notes, destination: body.destination }));
      void refresh(body.kind, body.host); // the new task shows up in the list without waiting for the next poll
      return made;
    }, zNewTask),
    route("GET /api/trackers/choices/:kind/:host", async ({ params }) => {
      const kind = params.kind as TrackerKind;
      if (!(kind in all)) throw new HttpError(404, "unknown tracker");
      const { tracker, cred } = await target(kind, params.host!);
      if (!tracker.choices) return [];
      return wrap(tracker.label, () => tracker.choices!(params.host!, cred));
    }),
  ];
};
