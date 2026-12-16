import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ServerEvent } from "@shared/api";
import fixture from "./fixtures/repo.json";
import { createGitHubPoller, rateLimitedUntil } from "./poller";

const schema = readFileSync(join(import.meta.dir, "../store/schema.sql"), "utf8");

function setup(repos: (string | null)[]) {
  const db = new Database(":memory:");
  db.exec(schema);
  db.run("INSERT INTO panels VALUES ('p1', 'P', 0, 0)");
  repos.forEach((r, i) => db.run("INSERT INTO folders VALUES (?, 'p1', ?, 'f', 1, ?)", [`f${i}`, `/tmp/f${i}`, r]));
  return db;
}

const json = (body: unknown, init: ResponseInit = {}) => Response.json(body, { headers: { "x-ratelimit-remaining": "4999" }, ...init });
// fixture with the PR's "lint" check finished red
const withLintFailed = () => {
  const f = structuredClone(fixture);
  const nodes = f.data.repository.pullRequests.nodes[0]!.commits.nodes[0]!.commit.statusCheckRollup!.contexts.nodes as any[];
  Object.assign(nodes[1], { status: "COMPLETED", conclusion: "FAILURE" });
  return f;
};

let poller: ReturnType<typeof createGitHubPoller> | undefined;
afterEach(() => poller?.stop());

function make(opts: { repos: (string | null)[]; token?: string | null; responses: (() => Response)[] }) {
  const events: ServerEvent[] = [];
  const calls: RequestInit[] = [];
  let i = 0;
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    calls.push(init);
    return opts.responses[Math.min(i++, opts.responses.length - 1)]!();
  }) as unknown as typeof fetch;
  poller = createGitHubPoller({ db: setup(opts.repos), emit: (e) => events.push(e), readToken: async () => opts.token ?? null, fetch: fakeFetch, now: () => 5_000 });
  return { poller, events, calls };
}

test("no token: statuses say so and nothing is fetched", async () => {
  const { poller, calls } = make({ repos: ["acme/api", null], responses: [] });
  const statuses = await poller.statuses();
  expect(statuses).toHaveLength(1);
  expect(statuses[0]).toMatchObject({ folderId: "f0", repo: "acme/api", error: "no token", pulls: [] });
  expect(calls).toHaveLength(0);
});

test("one fetch per distinct repo, fanned out to every folder, token only in the header", async () => {
  const { poller, events, calls } = make({ repos: ["acme/api", "acme/api"], token: "ghp_secret", responses: [() => json(fixture)] });
  await poller.poll();
  expect(calls).toHaveLength(1);
  expect(calls[0]!.body).not.toContain("ghp_secret");
  expect(events.filter((e) => e.type === "github.updated").map((e) => e.type === "github.updated" && e.status.folderId)).toEqual(["f0", "f1"]);
  expect((await poller.statuses())[1]).toMatchObject({ folderId: "f1", error: null, pulls: [{ number: 42 }, { number: 43 }] });
});

test("unchanged second poll emits nothing; a newly red check notifies once", async () => {
  const { poller, events } = make({ repos: ["acme/api"], token: "t", responses: [() => json(fixture), () => json(fixture), () => json(withLintFailed())] });
  await poller.poll();
  events.length = 0;
  await poller.poll();
  expect(events).toEqual([]);
  await poller.poll();
  expect(events.filter((e) => e.type === "notify")).toEqual([
    { type: "notify", kind: "ci-failed", convId: null, title: "CI failed: acme/api", body: "lint on PR #42 (feat/webhooks)" },
  ]);
});

test("rate limited: keeps the last data, flags it and stops calling until reset", async () => {
  const limited = () => json({ message: "API rate limit exceeded" }, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "3600" } });
  const { poller, calls } = make({ repos: ["acme/api"], token: "t", responses: [() => json(fixture), limited] });
  await poller.poll();
  await poller.poll();
  await poller.poll();
  expect(calls).toHaveLength(2);
  expect((await poller.statuses())[0]).toMatchObject({ error: "rate limited", pulls: [{ number: 42 }, { number: 43 }] });
});

test("missing repository surfaces GitHub's error message", async () => {
  const { poller } = make({ repos: ["acme/gone"], token: "t", responses: [() => json({ data: { repository: null }, errors: [{ type: "NOT_FOUND", message: "Could not resolve to a Repository" }] })] });
  expect((await poller.statuses())[0]!.error).toBe("Could not resolve to a Repository");
});

test("rateLimitedUntil prefers retry-after, else the reset time", () => {
  expect(rateLimitedUntil(new Response(null, { status: 429, headers: { "retry-after": "30" } }), 1000)).toBe(31_000);
  expect(rateLimitedUntil(new Response(null, { headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "10" } }), 1000)).toBe(10_000);
  expect(rateLimitedUntil(new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "12" } }), 1000)).toBeNull();
});

test("start polls on an interval and stop clears it", async () => {
  const events: ServerEvent[] = [];
  let calls = 0;
  const p = createGitHubPoller({
    db: setup(["acme/api"]), emit: (e) => events.push(e), readToken: async () => "t", intervalMs: 10,
    fetch: (async () => { calls++; return json(fixture); }) as unknown as typeof fetch,
  });
  p.start();
  await Bun.sleep(45);
  p.stop();
  const after = calls;
  expect(after).toBeGreaterThanOrEqual(2);
  await Bun.sleep(30);
  expect(calls).toBe(after);
});
