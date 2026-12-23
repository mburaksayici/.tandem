import { beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { Conversation } from "@shared/types";
import { insertConversation, insertMessage, updateConversation } from "../agent/store";
import { openDb } from "../store/db";
import { LIMIT, searchHistory, toSnippet } from "./search";

const DAY = 24 * 3600_000;
const NOW = 400 * DAY;
let db: Database;

const conv = (title: string, o: Partial<Conversation> & { at?: number } = {}) =>
  insertConversation(db, {
    panelId: "p1", agent: "claude", agentSessionId: null, title, summary: "", state: "done", status: "closed",
    folderIds: ["fa"], x: 0, y: 0, isApp: false, closedAt: o.at ?? NOW, ...o,
  }, o.at ?? NOW);
const say = (c: Conversation, text: string) => insertMessage(db, { convId: c.id, turn: 1, role: "assistant", text, raw: null }, c.createdAt);
const ids = (q: string, f: object = {}) => searchHistory(db, { q, ...f }, NOW).map((h) => h.conversation.title);

beforeEach(() => {
  db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'Payments', 0, 0), ('p2', 'Infra', 1, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('fa', 'p1', '/a', 'billing-api', 1, NULL), ('fb', 'p1', '/b', 'web', 1, NULL), ('fc', 'p2', '/c', 'terraform', 0, NULL)");
});

test("finds closed and open conversations by message text, one hit each, with the panel name", () => {
  const a = conv("invoices", { status: "open", closedAt: null });
  say(a, "retry the stripe webhook");
  say(a, "stripe signature check fixed");
  say(conv("webhooks"), "stripe events are queued now");
  const hits = searchHistory(db, { q: "stripe" }, NOW);
  expect(hits.map((h) => h.conversation.title).sort()).toEqual(["invoices", "webhooks"]);
  expect(hits[0]!.panelName).toBe("Payments");
});

test("snippet marks the hit and escapes everything else", () => {
  say(conv("xss"), "render <img src=x onerror=alert(1)> & the  tokens\n here");
  const [hit] = searchHistory(db, { q: "tokens" }, NOW);
  expect(hit!.snippet).toBe("render &#60;img src=x onerror=alert(1)&#62; &#38; the <mark>tokens</mark> here");
});

test("toSnippet never lets a tag through", () => {
  expect(toSnippet("<script>\u0001x\u0002</script>")).toBe("&#60;script&#62;<mark>x</mark>&#60;/script&#62;");
});

test("the snippet comes from a message even when the title matched better", () => {
  say(conv("terraform state split"), "moved the terraform backend to s3");
  expect(searchHistory(db, { q: "terraform" }, NOW)[0]!.snippet).toBe("moved the <mark>terraform</mark> backend to s3");
});

test("a title hit outranks a passing mention in a long message", () => {
  say(conv("chatty"), "we talked about many things today including lots of unrelated work and then terraform briefly");
  conv("terraform state split");
  expect(ids("terraform")).toEqual(["terraform state split", "chatty"]);
});

test("of two equal hits the newer comes first", () => {
  say(conv("old", { at: NOW - 150 * DAY }), "kafka consumer lag");
  say(conv("new", { at: NOW - 2 * DAY }), "kafka consumer lag");
  expect(ids("kafka")).toEqual(["new", "old"]);
});

test("filters by panel, folder and date range", () => {
  conv("pay old", { at: NOW - 200 * DAY });
  conv("pay web", { folderIds: ["fb", "fa"], at: NOW - 3 * DAY });
  conv("infra", { panelId: "p2", folderIds: ["fc"], at: NOW - 3 * DAY });
  expect(ids("pay")).toEqual(["pay web", "pay old"]);
  expect(ids("", { panelId: "p2" })).toEqual(["infra"]);
  expect(ids("", { folderId: "fb" })).toEqual(["pay web"]);
  expect(ids("", { from: NOW - 30 * DAY }).sort()).toEqual(["infra", "pay web"]);
  expect(ids("", { to: NOW - 30 * DAY })).toEqual(["pay old"]);
});

test("empty text lists recent conversations of both statuses, newest activity first", () => {
  const a = conv("a", { at: NOW - 10 * DAY });
  conv("b", { status: "open", closedAt: null, at: NOW - 5 * DAY });
  updateConversation(db, a.id, { summary: "touched" }, NOW - DAY);
  expect(searchHistory(db, { q: "  " }, NOW).map((h) => [h.conversation.title, h.snippet])).toEqual([["a", ""], ["b", ""]]);
});

test("operators and quotes typed by the user do not throw", () => {
  say(conv("ops"), "NOT a drill");
  expect(ids(`NOT "drill`)).toEqual(["ops"]);
  expect(ids(`"*^:(`)).toEqual(["ops"]); // nothing searchable: recents
});

test(`returns at most ${LIMIT}`, () => {
  for (let i = 0; i < LIMIT + 5; i++) conv(`deploy ${i}`);
  expect(ids("deploy")).toHaveLength(LIMIT);
});
