import { afterAll, expect, test } from "bun:test";
import { startServer } from "../server";
import { openDb } from "../store/db";
import { createVscode } from ".";

const db = openDb(":memory:");
db.run(`INSERT INTO panels (id, name, "order", created_at) VALUES ('p1', 'P', 0, 0)`);
db.run(`INSERT INTO folders (id, panel_id, path, name, is_git) VALUES ('f1', 'p1', '/tmp/x', 'x', 0)`);
db.run(`INSERT INTO conversations (id, panel_id, created_at, updated_at) VALUES ('c1', 'p1', 0, 0)`);
const diff = { convId: "c1", turn: 1, files: [{ folderId: "f1", path: "a.ts", status: "M", added: 1, removed: 0, binary: false }], before: { f1: "a".repeat(40) }, after: { f1: "b".repeat(40) } };
db.run(`INSERT INTO turn_diffs (conv_id, turn, json) VALUES ('c1', 1, ?)`, [JSON.stringify(diff)]);

const vscode = createVscode({ db, dataDir: "/tmp/tandem-vscode-test", emit: () => {} });
const server = startServer({ port: 0, token: "t", routes: vscode.routes, mount: vscode.mount });
afterAll(() => server.stop(true));
const base = `http://127.0.0.1:${server.port}`;
const openDiff = (body: object) =>
  fetch(`${base}/api/vscode/open-diff`, { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ convId: "c1", turn: 1, folderId: "f1", ...body }) });

test("a wrong capability path is 401, without needing the tandem token", async () => {
  expect((await fetch(`${base}/vscode/guess/`)).status).toBe(401);
});

test("the bridge refuses a missing token", async () => {
  expect((await fetch(`${base}/api/vscode/bridge`)).status).toBe(401);
});

test("open-diff only opens files the turn changed", async () => {
  const res = await openDiff({ path: "../../etc/passwd" });
  expect(res.status).toBe(404);
});

test("open-diff before a VS Code window is connected is a clear 409", async () => {
  const res = await openDiff({ path: "a.ts" });
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "VS Code is not open for this panel yet" });
});
