import { beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, ApiKey, ServerEvent } from "@shared/api";
import { HttpError, type RouteDef } from "../route";
import { openDb } from "../store/db";
import { panels } from "./index";

let events: ServerEvent[];
let routes: RouteDef<any>[];
let db: ReturnType<typeof openDb>;
beforeEach(() => {
  events = [];
  db = openDb(":memory:");
  routes = panels({ db, dataDir: "/tmp", emit: (e) => events.push(e) });
});

const call = async <K extends ApiKey>(key: K, params: Record<string, string> = {}, body?: Api[K]["body"]): Promise<Api[K]["res"]> =>
  routes.find((r) => r.key === key)!.handler({ params, body, url: new URL("http://x") }) as Promise<Api[K]["res"]>;
const status = (p: Promise<unknown>) => p.then(() => 200, (e) => (e instanceof HttpError ? e.status : 500));

test("first GET creates the default Panel 1, once", async () => {
  expect((await call("GET /api/panels")).map((p) => p.name)).toEqual(["Panel 1"]);
  expect(await call("GET /api/panels")).toHaveLength(1);
});

test("a fifth panel is rejected with 400", async () => {
  await call("GET /api/panels");
  for (const name of ["B", "C", "D"]) await call("POST /api/panels", {}, { name });
  expect(await status(call("POST /api/panels", {}, { name: "E" }))).toBe(400);
});

test("rename emits panel.updated", async () => {
  const [p] = await call("GET /api/panels");
  const renamed = await call("PATCH /api/panels/:id", { id: p!.id }, { name: "Billing" });
  expect(renamed.name).toBe("Billing");
  expect(events.at(-1)).toEqual({ type: "panel.updated", panel: renamed });
});

test("the last panel can't be removed; another can", async () => {
  const [p] = await call("GET /api/panels");
  expect(await status(call("DELETE /api/panels/:id", { id: p!.id }))).toBe(400);
  const q = await call("POST /api/panels", {}, { name: "B" });
  expect(await call("DELETE /api/panels/:id", { id: q.id })).toEqual({ ok: true });
});

test("removing is soft: history keeps the panel's conversations and it can be restored, within the limit", async () => {
  await call("GET /api/panels");
  const q = await call("POST /api/panels", {}, { name: "B" });
  db.query(`INSERT INTO conversations (id, panel_id, created_at, updated_at, status) VALUES ('c', ?, 0, 0, 'open')`).run(q.id);
  expect(await status(call("DELETE /api/panels/:id", { id: q.id }))).toBe(400); // an open one would run unseen
  db.query(`UPDATE conversations SET status = 'closed'`).run();
  await call("DELETE /api/panels/:id", { id: q.id });
  expect((await call("GET /api/panels")).map((p) => p.name)).toEqual(["Panel 1"]);
  expect((await call("GET /api/panels/removed")).map((p) => p.name)).toEqual(["B"]);
  expect(db.query(`SELECT COUNT(*) AS n FROM conversations WHERE panel_id = ?`).get(q.id)).toEqual({ n: 1 });
  for (const name of ["C", "D", "E"]) await call("POST /api/panels", {}, { name });
  expect(await status(call("POST /api/panels/:id/restore", { id: q.id }))).toBe(400);
  await call("DELETE /api/panels/:id", { id: (await call("GET /api/panels")).at(-1)!.id });
  expect((await call("POST /api/panels/:id/restore", { id: q.id })).name).toBe("B");
  expect((await call("GET /api/panels")).map((p) => p.name)).toEqual(["Panel 1", "B", "C", "D"]);
});

test("adding folders detects git and the GitHub repo, and ignores duplicates", async () => {
  const [p] = await call("GET /api/panels");
  const repo = mkdtempSync(join(tmpdir(), "tandem-repo-"));
  const plain = mkdtempSync(join(tmpdir(), "tandem-plain-"));
  Bun.spawnSync(["git", "init", "-q", repo]);
  Bun.spawnSync(["git", "-C", repo, "remote", "add", "origin", "git@github.com:acme/billing.git"]);
  await call("POST /api/panels/:id/folders", { id: p!.id }, { paths: [repo, plain] });
  const folders = await call("POST /api/panels/:id/folders", { id: p!.id }, { paths: [repo + "/"] });
  expect(folders.map((f) => [f.isGit, f.remote])).toEqual([[true, { forge: "github", host: "github.com", repo: "acme/billing" }], [false, null]]);
  expect(events.at(-1)).toEqual({ type: "folders.updated", panelId: p!.id, folders });
});

test("a missing path or a file is 400 and nothing is added", async () => {
  const [p] = await call("GET /api/panels");
  const dir = mkdtempSync(join(tmpdir(), "tandem-"));
  writeFileSync(join(dir, "f.txt"), "x");
  expect(await status(call("POST /api/panels/:id/folders", { id: p!.id }, { paths: [dir, join(dir, "f.txt")] }))).toBe(400);
  expect(await status(call("POST /api/panels/:id/folders", { id: p!.id }, { paths: ["/no/such/dir"] }))).toBe(400);
  expect(await call("GET /api/panels/:id/folders", { id: p!.id })).toEqual([]);
});

test("removing a folder used by an open conversation is refused; otherwise it emits the new list", async () => {
  const [p] = await call("GET /api/panels");
  const [f] = await call("POST /api/panels/:id/folders", { id: p!.id }, { paths: [mkdtempSync(join(tmpdir(), "tandem-"))] });
  db.query(`INSERT INTO conversations (id, panel_id, created_at, updated_at) VALUES ('c', ?, 0, 0)`).run(p!.id);
  db.query(`INSERT INTO conversation_folders VALUES ('c', ?, 0)`).run(f!.id);
  expect(await status(call("DELETE /api/folders/:id", { id: f!.id }))).toBe(400);
  db.query(`UPDATE conversations SET status = 'closed'`).run();
  expect(await call("DELETE /api/folders/:id", { id: f!.id })).toEqual({ ok: true });
  expect(events.at(-1)).toEqual({ type: "folders.updated", panelId: p!.id, folders: [] });
});

test("nested repos: git repos with a remote one level inside a plain folder, not ones already connected", async () => {
  const [p] = await call("GET /api/panels");
  const plain = realpathSync(mkdtempSync(join(tmpdir(), "tandem-ws-")));
  for (const [name, remote] of [["site", "git@github.com:acme/site.git"], ["taken", "git@github.com:acme/taken.git"], ["local", null]] as const) {
    Bun.spawnSync(["git", "init", "-q", join(plain, name)]);
    if (remote) Bun.spawnSync(["git", "-C", join(plain, name), "remote", "add", "origin", remote]);
  }
  mkdirSync(join(plain, "notes"));
  await call("POST /api/panels/:id/folders", { id: p!.id }, { paths: [plain, join(plain, "taken")] });
  expect(await call("GET /api/panels/:id/nested-repos", { id: p!.id })).toEqual([
    { path: join(plain, "site"), name: "site", remote: { forge: "github", host: "github.com", repo: "acme/site" } },
  ]);
});
