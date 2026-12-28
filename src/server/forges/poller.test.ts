import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerEvent } from "@shared/api";
import type { CheckRun, ForgeKind, RepoRef } from "@shared/types";
import { createRepoPoller } from "./poller";
import type { Forge, RepoSnapshot } from "./types";

const schema = readFileSync(join(import.meta.dir, "../store/schema.sql"), "utf8");

function setup(remotes: (string | null)[]) {
  const db = new Database(":memory:");
  db.exec(schema);
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'P', 0, 0)");
  remotes.forEach((url, i) => db.run("INSERT INTO folders (id, panel_id, path, name, is_git, remote_url) VALUES (?, 'p1', ?, 'f', 1, ?)", [`f${i}`, `/tmp/f${i}`, url]));
  return db;
}

const check = (conclusion: CheckRun["conclusion"]): CheckRun => ({ id: 1, name: "lint", status: conclusion ? "completed" : "in_progress", conclusion, url: "", headSha: "s1" });
const snap = (ref: RepoRef, lint: CheckRun["conclusion"]): RepoSnapshot => ({
  ...ref, defaultBranch: "main", fetchedAt: 0, failingRunsOnDefault: [], deployments: [],
  pulls: [{ number: 42, title: "t", author: "a", url: "", branch: "feat", headSha: "s1", draft: false, reviewDecision: null, checks: [check(lint)], comments: [], unresolvedThreads: 0, updatedAt: 0 }],
});

let poller: ReturnType<typeof createRepoPoller> | undefined;
afterEach(() => poller?.stop());

/** Each forge answers from `answers` in turn; a string answer is thrown as an error. */
function make(remotes: (string | null)[], answers: Partial<Record<ForgeKind, (CheckRun["conclusion"] | string)[]>>, creds = true) {
  const events: ServerEvent[] = [];
  const calls: string[] = [];
  const fake = (kind: ForgeKind): Forge => {
    let i = 0;
    return {
      kind, label: kind, defaultHost: null, verify: async () => "me", pull: async () => { throw new Error("unused"); }, merge: async () => {}, comment: async () => {},
      reply: async () => {}, resolve: async () => {}, checkLog: async () => "",
      async snapshot(ref) {
        calls.push(`${kind}:${ref.host}:${ref.repo}`);
        const list = answers[kind] ?? [null];
        const a = list[Math.min(i++, list.length - 1)]!;
        if (typeof a === "string" && !["success", "failure"].includes(a)) throw new Error(a);
        return snap(ref, a as CheckRun["conclusion"]);
      },
    };
  };
  const forges = Object.fromEntries((["github", "gitlab", "bitbucket", "azure", "gitea", "aws"] as const).map((k) => [k, fake(k)])) as Record<ForgeKind, Forge>;
  poller = createRepoPoller({ db: setup(remotes), emit: (e) => events.push(e), forges, readCredential: async () => (creds ? { cred: { token: "t" } } : null), now: () => 5_000 });
  return { poller, events, calls };
}

test("each repo is polled once on its own forge; folders without a known remote are skipped", async () => {
  const { poller, calls } = make(["git@github.com:acme/api.git", "https://gitlab.com/g/sub/web.git", "git@github.com:acme/api.git", null, "/local/path"], {});
  const statuses = await poller.statuses();
  expect(calls.sort()).toEqual(["github:github.com:acme/api", "gitlab:gitlab.com:g/sub/web"]);
  expect(statuses.map((s) => [s.folderId, s.forge, s.repo])).toEqual([["f0", "github", "acme/api"], ["f1", "gitlab", "g/sub/web"], ["f2", "github", "acme/api"]]);
});

test("two repos on one host read its credential once per poll", async () => {
  let reads = 0;
  const forges = new Proxy({}, { get: () => ({ snapshot: async (ref: RepoRef) => snap(ref, "success") }) }) as Record<ForgeKind, Forge>;
  poller = createRepoPoller({ db: setup(["git@github.com:acme/api.git", "git@github.com:acme/web.git"]), emit: () => {}, forges, readCredential: async () => (reads++, { cred: { token: "t" } }) });
  await poller.poll();
  expect(reads).toBe(1);
  await poller.poll();
  expect(reads).toBe(2);
});

test("no credential: status says so and the forge is never called", async () => {
  const { poller, calls } = make(["git@github.com:acme/api.git"], {}, false);
  expect((await poller.statuses())[0]!.error).toBe("no token");
  expect(calls).toEqual([]);
});

test("unchanged poll emits nothing; a newly red check notifies once with a link to the folder's PR", async () => {
  const { poller, events } = make(["git@bitbucket.org:team/web.git"], { bitbucket: [null, null, "failure"] });
  await poller.poll();
  events.length = 0;
  await poller.poll();
  expect(events).toEqual([]);
  await poller.poll();
  expect(events.filter((e) => e.type === "notify")).toEqual([
    { type: "notify", kind: "ci-failed", convId: null, title: "CI failed: team/web", body: "lint on PR #42 (feat)", link: "#/repos/f0/pull/42", repo: "team/web", at: 5_000 },
  ]);
  expect(events.some((e) => e.type === "repo.updated")).toBe(true);
});

test("a failed poll keeps the last data and flags it; a rate limit pauses that host", async () => {
  const { poller, calls } = make(["git@github.com:acme/api.git"], { github: ["success", "API rate limit exceeded"] });
  await poller.poll();
  await poller.poll();
  const s = (await poller.statuses())[0]!;
  expect([s.error, s.pulls.length]).toEqual(["rate limited", 1]);
  await poller.poll();
  expect(calls).toHaveLength(2); // paused: no third call
});
