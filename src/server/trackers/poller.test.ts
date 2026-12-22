import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerEvent } from "@shared/api";
import type { Task, TrackerKind } from "@shared/types";
import { createTrackerPoller } from "./poller";
import type { Tracker } from "./types";

const schema = readFileSync(join(import.meta.dir, "../store/schema.sql"), "utf8");
const task = (id: string): Task => ({ id, kind: "asana", host: "h", key: id, title: id, description: null, status: "Open", category: "todo", project: null, assignee: null, priority: null, due: null, updatedAt: 1, url: "" });

function setup(answers: Partial<Record<TrackerKind, (string[] | string)[]>>) {
  const db = new Database(":memory:");
  db.exec(schema);
  for (const kind of Object.keys(answers)) db.run("INSERT INTO tracker_accounts (kind, host, login, saved_at) VALUES (?, 'h', 'me', 0)", [kind]);
  let clock = 0;
  const events: ServerEvent[] = [];
  const calls: string[] = [];
  const trackers = Object.fromEntries(["jira", "monday", "trello", "smartsheet", "asana", "clickup", "redmine"].map((kind) => {
    let i = 0;
    const t: Tracker = {
      kind: kind as TrackerKind, label: kind, defaultHost: null, verify: async () => "me", destinations: async () => [], create: async () => ({ url: "" }),
      async mine() {
        calls.push(kind);
        const list = answers[kind as TrackerKind] ?? [[]];
        const a = list[Math.min(i++, list.length - 1)]!;
        if (typeof a === "string") throw new Error(a);
        return a.map(task);
      },
    };
    return [kind, t];
  })) as Record<TrackerKind, Tracker>;
  const poller = createTrackerPoller({ db, emit: (e) => events.push(e), trackers, readCredential: async () => ({ token: "sekrit-token" }), now: () => clock });
  return { poller, events, calls, tick: (ms: number) => { clock += ms; } };
}

test("one failing tracker keeps the others and its own stale tasks", async () => {
  const { poller, tick } = setup({ asana: [["a1"], "boom sekrit-token"], clickup: [["c1"]] });
  await poller.poll();
  expect(poller.tasks().map((t) => t.id).sort()).toEqual(["a1", "c1"]);
  tick(31 * 60_000);
  await poller.poll();
  const asana = poller.accounts().find((a) => a.kind === "asana")!;
  expect(asana.error).toBe("boom …"); // the secret is scrubbed
  expect(poller.tasks().map((t) => t.id).sort()).toEqual(["a1", "c1"]); // stale tasks stay
});

test("accounts are only fetched when due, and back off on rate limits", async () => {
  const { poller, calls, tick } = setup({ asana: ["Asana: rate limit reached", "Asana: rate limit reached", ["a"]] });
  await poller.poll();
  await poller.poll(); // not due yet
  expect(calls).toEqual(["asana"]);
  tick(30 * 60_000);
  await poller.poll(); // the first limit doubled the wait to 60 min
  expect(calls).toEqual(["asana"]);
  tick(30 * 60_000);
  await poller.poll();
  expect(calls).toEqual(["asana", "asana"]);
  await poller.poll(true); // a manual refresh lifts the back-off
  expect(calls).toHaveLength(3);
  expect(poller.accounts()[0]!.error).toBeNull();
});

test("removed accounts drop their tasks and every poll announces", async () => {
  const { poller, events } = setup({ asana: [["a1"]] });
  await poller.poll();
  expect(events.at(-1)).toMatchObject({ type: "trackers.updated" });
  poller.forget("asana", "h");
  expect(poller.tasks()).toEqual([]);
});
