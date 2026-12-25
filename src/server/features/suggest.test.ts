import { beforeEach, expect, test } from "bun:test";
import type { AgentSdk } from "../agent/sdk";
import { insertConversation } from "../agent/store";
import { openDb } from "../store/db";
import { featureRoutes } from "./index";
import { jsonIn } from "../agent/helper";
import { buildPrompt, suggestGroups, toProposals } from "./suggest";

const cands = ["a", "b", "c", "d"].map((id) => ({ id, title: `title ${id}` }));
const features = [{ id: "f1", name: "Billing" }];

test("prompt numbers the titles and lists existing groups", () => {
  const p = buildPrompt(cands.slice(0, 2), features, 2);
  expect(p).toContain('"Billing"');
  expect(p).toContain("1: title a\n2: title b");
  expect(p).toContain("at most 2 new groups");
  expect(buildPrompt(cands, [], 2)).toContain("exactly 2 groups");
});

test("proposals: attach by name, unknown and repeated ids dropped, a group of one kept", () => {
  const raw = { groups: [
    { name: "billing", ids: [1, 99] }, // case-insensitive attach; 99 is invented
    { name: "Docs", ids: [2, 3, 1] }, // 1 is already taken
    { name: "Solo", ids: [4] }, // the user asked for that many groups
  ] };
  expect(toProposals(raw, cands, features, 5)).toEqual([
    { featureId: "f1", name: "Billing", convIds: ["a"] },
    { name: "Docs", convIds: ["b", "c"] },
    { name: "Solo", convIds: ["d"] },
  ]);
});

test("off-schema model output throws", () => {
  expect(() => toProposals({ groups: "x" }, cands, features, 5)).toThrow();
});

test("proposals: only the count biggest new groups survive, kept ones always do, and nobody is left out", () => {
  const raw = { groups: [{ name: "Small", ids: [1, 2] }, { name: "Big", ids: [3, 4, 5] }] };
  const five = [...cands, { id: "e", title: "title e" }];
  expect(toProposals(raw, five, [], 1)).toEqual([{ name: "Big", convIds: ["c", "d", "e"] }, { name: "Other", convIds: ["a", "b"] }]);
  expect(toProposals(raw, five, [{ id: "f2", name: "small" }], 1)).toEqual([{ featureId: "f2", name: "small", convIds: ["a", "b"] }, { name: "Big", convIds: ["c", "d", "e"] }]);
  expect(toProposals({ groups: [{ name: "other", ids: [1] }] }, cands, [], 5)).toEqual([{ name: "other", convIds: ["a", "b", "c", "d"] }]); // missed ones join it, not a second Other
  expect(toProposals(raw, five, [], 5)).toHaveLength(2);
});

test("suggestGroups sends one prompt and skips the call when there is nothing to sort", async () => {
  const prompts: string[] = [];
  const run = async (p: string) => (prompts.push(p), { groups: [{ name: "X", ids: [1, 2] }] });
  expect(await suggestGroups(run, cands, [], 5)).toEqual([{ name: "X", convIds: ["a", "b"] }, { name: "Other", convIds: ["c", "d"] }]);
  expect(await suggestGroups(run, [], [], 5)).toEqual([]);
  expect(prompts).toHaveLength(1);
});

test("jsonIn pulls the object out of chatty text", () => {
  expect(jsonIn('Sure!\n```json\n{"groups":[]}\n```')).toEqual({ groups: [] });
  expect(() => jsonIn("no json here")).toThrow();
});

test("suggest route sorts every open conversation outside the kept groups and writes nothing", async () => {
  const db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'one', 0, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('fa', 'p1', '/a', 'a', 0, NULL)");
  const base = { panelId: "p1", agent: "claude" as const, agentSessionId: null, summary: "", state: "idle" as const, x: 0, y: 0, isApp: false, closedAt: null, folderIds: ["fa"] };
  const [one, two] = ["stripe retries", "stripe invoices"].map((title, i) => insertConversation(db, { ...base, title, status: "open" }, 1000 + i));
  insertConversation(db, { ...base, title: "closed one", status: "closed" });
  let prompt = "";
  const sdk = { query: ({ prompt: p }: { prompt: string }) => { prompt = p; return (async function* () { yield { type: "result", subtype: "success", structured_output: { groups: [{ name: "Billing", ids: [1, 2] }] } }; })(); } } as unknown as AgentSdk;
  const r = featureRoutes({ db, dataDir: "/tmp", emit: () => {} }, () => sdk).find((x) => x.key === "POST /api/panels/:id/features/suggest")!;
  const out = await r.handler({ params: { id: "p1" }, body: { agent: "claude", count: 5, keep: [] }, url: new URL("http://x") });
  expect(out).toEqual([{ name: "Billing", convIds: [two!.id, one!.id] }]); // newest first
  expect(prompt).not.toContain("closed one");
  expect(db.query("SELECT COUNT(*) AS n FROM features").get()).toEqual({ n: 0 });

  // "one" sits in a group: kept, it is not sorted again; not kept, it is
  db.run("INSERT INTO features (id, panel_id, name, created_at) VALUES ('f1', 'p1', 'Money', 0)");
  db.run("UPDATE conversations SET feature_id = 'f1' WHERE id = ?", [one!.id]);
  const again = (keep: string[]) => r.handler({ params: { id: "p1" }, body: { agent: "claude", count: 5, keep }, url: new URL("http://x") });
  expect(await again(["f1"])).toEqual([{ name: "Billing", convIds: [two!.id] }]);
  expect(prompt).toContain('"Money"');
  expect(await again([])).toEqual([{ name: "Billing", convIds: [two!.id, one!.id] }]);
  expect(prompt).not.toContain('"Money"');
});
