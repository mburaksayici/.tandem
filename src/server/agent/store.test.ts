import { beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { openDb } from "../store/db";
import {
  deleteConversation, getConversation, insertConversation, insertMessage, lastTurn, listMessages, listOpenConversations, liveConversationIds,
  panelFolders, updateConversation,
} from "./store";

let db: Database;
const base = { panelId: "p1", agent: "claude" as const, agentSessionId: null, title: "fix billing", summary: "", state: "idle" as const, status: "open" as const, x: 0, y: 0, isApp: false, closedAt: null };
const search = (q: string, kind: string) =>
  db.query<{ conv_id: string }, [string, string]>("SELECT conv_id FROM search_index WHERE search_index MATCH ? AND kind = ?").all(q, kind).map((r) => r.conv_id);

beforeEach(() => {
  db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'one', 0, 0), ('p2', 'two', 1, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('fa', 'p1', '/a', 'a', 0, NULL), ('fb', 'p1', '/b', 'b', 1, 'o/b'), ('fc', 'p2', '/c', 'c', 0, NULL)");
});

test("a conversation round-trips with its folders in position order", () => {
  const c = insertConversation(db, { ...base, folderIds: ["fb", "fa"] });
  expect(getConversation(db, c.id)).toEqual(c);
  expect(getConversation(db, c.id)!.folderIds).toEqual(["fb", "fa"]);
});

test("open conversations exclude closed ones", () => {
  const open = insertConversation(db, { ...base, folderIds: ["fa"] });
  insertConversation(db, { ...base, folderIds: ["fa"], status: "closed", closedAt: 1 });
  expect(listOpenConversations(db, "p1").map((c) => c.id)).toEqual([open.id]);
});

test("updating the title replaces its search row instead of adding one", () => {
  const c = insertConversation(db, { ...base, folderIds: ["fa"] });
  updateConversation(db, c.id, { title: "terraform module", summary: "split the state" });
  expect(search("billing", "conv")).toEqual([]);
  expect(search("terraform", "conv")).toEqual([c.id]);
  expect(db.query("SELECT COUNT(*) AS n FROM search_index WHERE kind = 'conv'").get()).toEqual({ n: 1 });
});

test("messages are listed in order, indexed, and give the last turn", () => {
  const c = insertConversation(db, { ...base, folderIds: ["fa"] });
  insertMessage(db, { convId: c.id, turn: 1, role: "user", text: "rename the lambda", raw: null }, 5);
  insertMessage(db, { convId: c.id, turn: 2, role: "assistant", text: "done", raw: { a: 1 } }, 5);
  expect(listMessages(db, c.id).map((m) => [m.turn, m.text, m.raw])).toEqual([[1, "rename the lambda", null], [2, "done", { a: 1 }]]);
  expect(lastTurn(db, c.id)).toBe(2);
  expect(search("lambda", "message")).toEqual([c.id]);
});

test("panelFolders keeps order and rejects a folder of another panel", () => {
  expect(panelFolders(db, "p1", ["fb", "fa"]).map((f) => f.path)).toEqual(["/b", "/a"]);
  expect(() => panelFolders(db, "p1", ["fa", "fc"])).toThrow("not on panel");
});

test("live conversations are the running and needs-you ones", () => {
  const run = insertConversation(db, { ...base, folderIds: ["fa"], state: "running" });
  const ask = insertConversation(db, { ...base, folderIds: ["fa"], state: "needs-you" });
  insertConversation(db, { ...base, folderIds: ["fa"], state: "done" });
  expect(liveConversationIds(db).sort()).toEqual([run.id, ask.id].sort());
});

test("deleting a conversation removes its messages and search entries", () => {
  const c = insertConversation(db, { ...base, folderIds: ["fa"] });
  insertMessage(db, { convId: c.id, turn: 1, role: "user", text: "invoice rounding", raw: null });
  expect(search("invoice", "message")).toEqual([c.id]);
  deleteConversation(db, c.id);
  expect(getConversation(db, c.id)).toBeNull();
  expect(listMessages(db, c.id)).toEqual([]);
  expect(search("invoice", "message")).toEqual([]);
  expect(search("billing", "conv")).toEqual([]);
});

test("a listed conversation has its first prompt and counts its turns, two messages of one instant too", () => {
  const c = insertConversation(db, { ...base, folderIds: ["fa"] });
  for (const [turn, role] of [[1, "user"], [1, "assistant"], [2, "user"], [2, "assistant"]] as const) insertMessage(db, { convId: c.id, turn, role, text: `${role} ${turn}`, raw: null }, 5);
  expect(c).toMatchObject({ turns: 0, prompt: "" });
  expect(listOpenConversations(db, "p1")[0]).toMatchObject({ turns: 2, prompt: "user 1" });
});
