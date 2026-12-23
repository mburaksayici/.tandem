import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import type { ServerEvent } from "@shared/api";
import type { AgentSdk } from "../agent/sdk";
import { getConversation, insertConversation, insertMessage } from "../agent/store";
import type { ServerCtx } from "../ctx";
import { HttpError } from "../route";
import { openDb } from "../store/db";
import { createApps, suggestApp } from "./index";

const dir = realpathSync(mkdtempSync(`${tmpdir()}/tandem-apps-`)); // folders are stored resolved
let ctx: ServerCtx;
let events: ServerEvent[];
let convId: string;

beforeEach(() => {
  events = [];
  ctx = { db: openDb(":memory:"), dataDir: dir, emit: (e) => events.push(e) };
  ctx.db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'one', 0, 0)");
  ctx.db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('f1', 'p1', ?, 'tmp', 0, NULL)", [dir]);
  convId = insertConversation(ctx.db, { panelId: "p1", agent: "claude", agentSessionId: null, title: "t", summary: "", state: "done", status: "open", folderIds: ["f1"], x: 0, y: 0, isApp: false, closedAt: null }).id;
});

const fakeSdk = (structured_output: unknown) =>
  ({ query: async function* () { yield { type: "result", subtype: "success", structured_output }; }, sessionExists: () => false }) as unknown as AgentSdk;
const flag = (sdk: AgentSdk) =>
  createApps(ctx, { sdk }).routes.find((r) => r.key === "POST /api/conversations/:id/flag-app")!.handler({ params: { id: convId }, body: undefined, url: new URL("http://x") });

test("suggestApp emits once per conversation for a turn that started a dev server", () => {
  insertMessage(ctx.db, { convId, turn: 1, role: "tool", text: "Bash", raw: { input: { command: "bun run dev" } } });
  const conv = getConversation(ctx.db, convId)!;
  suggestApp(ctx, conv, 1);
  suggestApp(ctx, conv, 1);
  expect(events).toEqual([{ type: "app.suggested", convId, reason: "ran `bun run dev`" }]);
});

test("suggestApp ignores a dev command the user only typed", () => {
  insertMessage(ctx.db, { convId, turn: 1, role: "user", text: "how do I bun run dev?", raw: null });
  suggestApp(ctx, getConversation(ctx.db, convId)!, 1);
  expect(events).toEqual([]);
});

test("flag-app saves Haiku's manifest and marks the conversation as an app", async () => {
  const app = await flag(fakeSdk({ name: "Admin", cwd: dir, run: "bun run dev", url: null, port: 3000 })) as { name: string; running: boolean };
  expect(app).toMatchObject({ name: "Admin", running: false });
  expect(getConversation(ctx.db, convId)!.isApp).toBe(true);
  expect(events.map((e) => e.type)).toEqual(["conversation.updated", "app.updated"]);
});

test("flag-app answers 422 when Haiku's cwd is outside the conversation's folders", async () => {
  const err = await Promise.resolve(flag(fakeSdk({ name: "x", cwd: "/etc", run: "ls", url: null, port: null }))).catch((e) => e);
  expect(err).toBeInstanceOf(HttpError);
  expect((err as HttpError).status).toBe(422);
});

test("flag-app follows a symlinked cwd to where it really points", async () => {
  const link = `${mkdtempSync(`${tmpdir()}/tandem-link-`)}/escape`;
  symlinkSync("/etc", link);
  ctx.db.run("UPDATE folders SET path = ? WHERE id = 'f1'", [link.slice(0, link.lastIndexOf("/"))]);
  const err = await Promise.resolve(flag(fakeSdk({ name: "x", cwd: link, run: "ls", url: null, port: null }))).catch((e) => e);
  expect((err as HttpError).status).toBe(422);
});
