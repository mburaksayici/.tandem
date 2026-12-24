import { beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { ServerEvent } from "@shared/api";
import { insertConversation, insertMessage, updateConversation } from "../agent/store";
import { openDb } from "../store/db";
import { backfill, createTimelineEntry, listEntries } from "./entries";
import { repoWith } from "./gitlog.test";
import type { WorkLogWriter } from "./worklog";

let db: Database;
let events: ServerEvent[];
const ctx = () => ({ db, dataDir: "/tmp", emit: (e: ServerEvent) => events.push(e) });
const writer: WorkLogWriter = async (_m, subjects) => ({ title: "Fixed the webhook", paragraph: `Did it. Commits: ${subjects.join(", ")}` });
const T = 1_780_000_000_000; // ms, mid 2026

function conv(folderIds: string[], closedAt: number | null, at = T) {
  const c = insertConversation(db, { panelId: "p1", agent: "claude", agentSessionId: null, title: "Webhook", summary: "Fixed signatures.",
    state: "done", status: "open", folderIds, x: 0, y: 0, isApp: false, closedAt: null }, at);
  insertMessage(db, { convId: c.id, turn: 1, role: "user", text: "fix it", raw: null }, at + 1000);
  return closedAt ? updateConversation(db, c.id, { status: "closed", closedAt }, closedAt) : c;
}

beforeEach(() => {
  db = openDb(":memory:");
  events = [];
  const git = repoWith([["old work", T / 1000 - 100], ["fix: raw body", T / 1000 + 50], ["test: signed fixture", T / 1000 + 60]]);
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'one', 0, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('git', 'p1', ?, 'api', 1, NULL), ('docs', 'p1', '/nowhere', 'docs', 0, NULL)", [git]);
});

test("a closed conversation is logged at closedAt with the model's text and the commits made meanwhile", async () => {
  const c = conv(["git", "docs"], T + 100_000);
  const e = await createTimelineEntry(ctx(), c.id, { writer });
  expect(e).toMatchObject({ ts: T + 100_000, title: "Fixed the webhook", folderIds: ["git"], convId: c.id, panelId: "p1" });
  expect(e.commits.map((x) => x.subject)).toEqual(["test: signed fixture", "fix: raw body"]);
  expect(listEntries(db, "p1")).toEqual([e]);
  expect(events.filter((x) => x.type === "timeline.added")).toHaveLength(2); // fallback, then the model's text
});

test("a failing model keeps the title + summary fallback", async () => {
  const c = conv(["docs"], T + 100_000);
  const e = await createTimelineEntry(ctx(), c.id, { writer: async () => { throw new Error("offline"); } });
  expect(e).toMatchObject({ title: "Webhook", paragraph: "Fixed signatures.", folderIds: ["docs"], commits: [] });
});

test("turn diffs decide the touched folders when there are no commits", async () => {
  const c = conv(["git", "docs"], T - 50_000_000_000);
  db.run("INSERT INTO turn_diffs VALUES (?, 1, ?)", [c.id, JSON.stringify({ files: [{ folderId: "docs", path: "a.md" }] })]);
  expect((await createTimelineEntry(ctx(), c.id, { writer: null })).folderIds).toEqual(["docs"]);
});

test("log this twice gives two entries, the second covering only commits after the first", async () => {
  const c = conv(["git"], null);
  const first = await createTimelineEntry(ctx(), c.id, { writer: null });
  db.run("UPDATE timeline_entries SET ts = ? WHERE id = ?", [T + 55_000, first.id]); // pretend it was logged between the commits
  const second = await createTimelineEntry(ctx(), c.id, { writer: null });
  expect(listEntries(db, "p1")).toHaveLength(2);
  expect(second.commits.map((x) => x.subject)).toEqual(["test: signed fixture"]);
});

test("backfill logs each conversation once without the model: closed at close, open (e.g. imported) at last activity, empty never", async () => {
  conv(["docs"], T + 100_000);
  conv(["docs"], null, T - 5000);
  insertConversation(db, { panelId: "p1", agent: "claude", agentSessionId: null, title: "Empty", summary: "",
    state: "idle", status: "open", folderIds: ["docs"], x: 0, y: 0, isApp: false, closedAt: null }, T);
  await Promise.all([backfill(ctx(), "p1"), backfill(ctx(), "p1")]); // two GETs racing still log once
  expect(listEntries(db, "p1").map((e) => e.ts)).toEqual([T - 5000, T + 100_000]);
});

test("the close hook upgrades an entry backfill already made for that close instead of adding one", async () => {
  const c = conv(["docs"], T + 100_000);
  await backfill(ctx(), "p1");
  await createTimelineEntry(ctx(), c.id, { writer, forClose: true });
  expect(listEntries(db, "p1").map((e) => e.title)).toEqual(["Fixed the webhook"]);
});
