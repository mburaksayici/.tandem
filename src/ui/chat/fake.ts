// DEV ONLY. Fakes the conversation routes and their events in the browser until agent F's runtime exists.
// Loaded by App.tsx only when `import.meta.env.DEV` and the URL has `?fake=1` (seeded) or `?fake=empty`.
// Panels and folders still come from the real server. Raw messages mimic the SDK shapes in spikes/agent/samples.
import type { ServerEvent } from "@shared/api";
import type { Conversation, Folder, HistoryHit, InternalApp, Message, PermissionRequest, RepoStatus, SessionState, Task, TimelineEntry, TrackerAccount, TurnDiff } from "@shared/types";

const realFetch = window.fetch.bind(window);
const sockets = new Set<WebSocket>();
const RealSocket = window.WebSocket;
window.WebSocket = class extends RealSocket {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(url, protocols);
    if (!String(url).includes("/api/events")) return; // the event stream only, not dictation's socket
    sockets.add(this);
    this.addEventListener("close", () => sockets.delete(this));
  }
};
const emit = (e: ServerEvent) => sockets.forEach((ws) => ws.onmessage?.(new MessageEvent("message", { data: JSON.stringify(e) })));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const seeded = new URLSearchParams(location.search).get("fake") !== "empty";
const convs = new Map<string, Conversation>();
const messages = new Map<string, Message[]>();
const perms = new Map<string, PermissionRequest>();
const diffs = new Map<string, TurnDiff[]>();
const seededPanels = new Map<string, Promise<void>>(); // one seed per panel, even when StrictMode asks twice
let seq = 0;
const uid = () => `fake-${++seq}`;
const MIN = 60_000;

function append(convId: string, turn: number, role: Message["role"], text: string, raw: unknown = null): Message {
  const m: Message = { id: uid(), convId, turn, role, text, raw, ts: Date.now() };
  messages.set(convId, [...(messages.get(convId) ?? []), m]);
  return m;
}
const assistant = (convId: string, turn: number, blocks: unknown[], text = "") =>
  append(convId, turn, (blocks[0] as { type: string }).type === "text" ? "assistant" : "tool", text, { type: "assistant", uuid: uid(), message: { content: blocks } });
const tool = (convId: string, turn: number, name: string, input: Record<string, unknown>, result?: string, isError = false) => {
  const id = uid();
  assistant(convId, turn, [{ type: "tool_use", id, name, input }], name);
  if (result !== undefined) append(convId, turn, "tool", result, { type: "user", uuid: uid(), message: { content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: isError }] } });
};
const say = (convId: string, turn: number, text: string) => assistant(convId, turn, [{ type: "text", text }], text);

function setState(conv: Conversation, to: SessionState) {
  const from = conv.state;
  Object.assign(conv, { state: to, updatedAt: Date.now() });
  emit({ type: "state.changed", convId: conv.id, from, to });
  emit({ type: "conversation.updated", conversation: { ...conv } });
}

async function reply(conv: Conversation, text: string) {
  const turn = Math.max(0, ...(messages.get(conv.id) ?? []).map((m) => m.turn));
  setState(conv, "running");
  await sleep(500);
  for (const chunk of text.match(/.{1,14}(\s|$)/g) ?? []) {
    emit({ type: "message.delta", convId: conv.id, messageId: "live", text: chunk });
    await sleep(45);
  }
  emit({ type: "message.appended", message: say(conv.id, turn, text) });
  setState(conv, "done");
}

const seededFolders: Folder[] = []; // the fake repos sit on real folders, so the Repos page counts them in the panel

function seed(panelId: string, folders: Folder[]) {
  seededFolders.push(...folders);
  const f = (i: number) => folders[i % Math.max(folders.length, 1)];
  const p = (i: number, rel: string) => `${f(i)?.path ?? "/tmp/project"}/${rel}`;
  const ids = (...i: number[]) => [...new Set(i.map((n) => f(n)?.id).filter((x): x is string => !!x))];
  const now = Date.now();
  const make = (i: number, title: string, summary: string, state: SessionState, folderIds: string[], age: number): Conversation => {
    const conv: Conversation = {
      id: uid(), panelId, featureId: null, agent: "claude", model: null, permissionMode: "default", effort: null, thinking: true, remote: false, remoteUrl: null, forkedFrom: null, agentSessionId: null, title, summary, steps: [], turns: 1, prompt: "", state, status: "open", folderIds,
      x: (i % 3) * 430, y: Math.floor(i / 3) * 300, costUsd: 0, tokens: 0, isApp: false, createdAt: now - age - 30 * MIN, updatedAt: now - age, closedAt: null,
    };
    convs.set(conv.id, conv);
    return conv;
  };

  const a = make(0, "Refund webhook retries", "Making Stripe refund webhooks idempotent: retries now dedupe on the event id, and the handler moved into a queue worker. Writing the migration for the processed_events table.", "running", ids(0, 1), 0);
  append(a.id, 1, "user", "Stripe sometimes sends refund.updated twice and we double-credit the customer. Make the webhook idempotent and move the work off the request path.");
  say(a.id, 1, "I'll look at how the webhook is handled today, then add an idempotency check keyed on the Stripe event id.");
  tool(a.id, 1, "Grep", { pattern: "refund\\.updated", path: f(0)?.path }, `${p(0, "src/webhooks/stripe.ts")}:42:  case "refund.updated":`);
  tool(a.id, 1, "Read", { file_path: p(0, "src/webhooks/stripe.ts") }, "40\tswitch (event.type) {\n41\t  // ...\n42\t  case \"refund.updated\":\n43\t    await creditCustomer(event.data.object);\n44\t    break;");
  say(a.id, 1, "The handler credits the customer inline, so a retried delivery runs `creditCustomer` twice. Plan:\n\n1. Record each processed `event.id` in a new `processed_events` table (unique key).\n2. Enqueue the credit on the existing `jobs` queue instead of running it in the request.\n3. Return `200` right after the insert, so Stripe stops retrying.\n\n```ts\nconst fresh = await db.insertIgnore(\"processed_events\", { id: event.id });\nif (!fresh) return ok(); // already handled\nawait jobs.enqueue(\"credit-refund\", event.data.object);\n```");
  tool(a.id, 1, "Edit", { file_path: p(0, "src/webhooks/stripe.ts"), old_string: "    await creditCustomer(event.data.object);\n    break;", new_string: "    if (!(await markProcessed(event.id))) return ok();\n    await jobs.enqueue(\"credit-refund\", event.data.object);\n    break;" }, "The file has been updated successfully.");
  tool(a.id, 1, "Write", { file_path: p(1, "migrations/0042_processed_events.sql"), content: "CREATE TABLE processed_events (\n  id text PRIMARY KEY,\n  created_at timestamptz NOT NULL DEFAULT now()\n);" }, "File created successfully.");
  tool(a.id, 1, "Bash", { command: "bun test src/webhooks", description: "Run webhook tests" }, "error: expected 1 credit, got 2\n  at stripe.test.ts:88", true);
  say(a.id, 1, "One test still expects the old inline behaviour. I'll update it to drain the queue before asserting.");
  tool(a.id, 1, "Bash", { command: "bun test src/webhooks --rerun-each 3" });
  diffs.set(a.id, [{
    convId: a.id, turn: 1, before: {}, after: {},
    files: [
      { folderId: f(0)?.id ?? "", path: "src/webhooks/stripe.ts", status: "M", added: 9, removed: 3, binary: false },
      { folderId: f(1)?.id ?? "", path: "migrations/0042_processed_events.sql", status: "A", added: 4, removed: 0, binary: false },
      { folderId: f(0)?.id ?? "", path: "src/webhooks/stripe.test.ts", status: "M", added: 12, removed: 2, binary: false },
    ],
  }]);

  const b = make(1, "Split the staging VPC", "Terraform: moving staging into its own VPC with private subnets per AZ. Plan is ready; waiting for you to allow `terraform plan` against the staging workspace.", "needs-you", ids(1), 4 * MIN);
  append(b.id, 1, "user", "Split staging out of the shared VPC. Private subnets per AZ, NAT per AZ, keep the peering to tools.");
  tool(b.id, 1, "Glob", { pattern: "**/*.tf", path: f(1)?.path }, "network/main.tf\nnetwork/variables.tf\nenvs/staging.tfvars");
  say(b.id, 1, "I've drafted the new `network/staging` module. Before applying anything I want to see what Terraform plans to change.");
  const permTool = { command: "terraform -chdir=network plan -var-file=../envs/staging.tfvars", description: "Plan the staging network change" };
  tool(b.id, 1, "Bash", permTool);
  const perm: PermissionRequest = { id: uid(), convId: b.id, toolName: "Bash", input: permTool, ts: now - 4 * MIN };
  perms.set(perm.id, perm);

  const flaky = make(2, "Flaky checkout e2e test", "The checkout spec raced the payment iframe. Replaced the fixed sleep with a wait on the `payment-ready` event; 50 runs green.", "done", ids(2), 22 * MIN);
  make(3, "Invoice PDF shows the wrong currency", "The PDF template ignored the account locale and fell back to USD. Stopped on a failing snapshot test in the renderer.", "error", ids(0), 50 * MIN);
  make(4, "CSV export for finance", "Admin tool page that exports monthly payouts as CSV, with the columns finance asked for.", "idle", ids(2, 0), 3 * 60 * MIN);
  make(5, "Rate limiter for the public API", "Token bucket per API key in Redis, 429 with Retry-After, and a dashboard panel for rejected requests.", "done", ids(0, 1, 2), 26 * 60 * MIN);
  a.steps = [{ turn: 1, text: "Moved refund credits to the queue" }];
  // a longer one: seven lines, turn 5 ("thanks") got none
  ["Reproduced the checkout race locally", "Traced it to the payment iframe", "Replaced sleep with payment-ready wait", "Ran the spec 50 times, green", "", "Found the same race in refunds", "Fixed the refund spec too", "Added a lint rule against sleeps"].forEach((text, i) => {
    append(flaky.id, i + 1, "user", text ? `Next: ${text.toLowerCase()}.` : "thanks");
    say(flaky.id, i + 1, text ? `${text}.\n\n${flaky.summary}` : "You're welcome.");
    if (text) flaky.steps.push({ turn: i + 1, text });
  });
  for (const c of convs.values()) if (!messages.has(c.id)) {
    append(c.id, 1, "user", `Please take this on: ${c.title.toLowerCase()}.`);
    say(c.id, 1, c.summary);
  }
}

const json = (body: unknown) => Promise.resolve(Response.json(body));

// both sides of the seeded webhook turn's files, so the diff page has code to show
const STRIPE_BEFORE = `import { db } from "../db";
import { grantCredits } from "../billing/credits";
import type { Stripe } from "stripe";

export async function handleStripeEvent(event: Stripe.Event) {
  if (event.type !== "invoice.paid") return;
  const invoice = event.data.object as Stripe.Invoice;
  // Stripe retries on timeout, so a slow grant can run twice
  await grantCredits(invoice.customer as string, invoice.amount_paid);
  await db.log("stripe", event.id);
}
`;
const STRIPE_AFTER = `import { db } from "../db";
import { grantCredits } from "../billing/credits";
import { queue } from "../queue";
import type { Stripe } from "stripe";

export async function handleStripeEvent(event: Stripe.Event) {
  if (event.type !== "invoice.paid") return;
  const fresh = await db.insertIgnore("processed_events", { id: event.id });
  if (!fresh) return; // a retry of an event we already took
  const invoice = event.data.object as Stripe.Invoice;
  await queue.push("grant-credits", { customer: invoice.customer, amount: invoice.amount_paid });
  await db.log("stripe", event.id);
}

export async function drainGrants() {
  for await (const job of queue.take("grant-credits")) await grantCredits(job.customer, job.amount);
}
`;
const FILE_SIDES: Record<string, { before: string; after: string }> = {
  "src/webhooks/stripe.ts": { before: STRIPE_BEFORE, after: STRIPE_AFTER },
  "migrations/0042_processed_events.sql": { before: "", after: "CREATE TABLE processed_events (\n  id text PRIMARY KEY,\n  created_at timestamptz NOT NULL DEFAULT now()\n);\n" },
  "src/webhooks/stripe.test.ts": {
    before: `import { expect, test } from "bun:test";
import { handleStripeEvent } from "./stripe";
import { paidInvoice, creditsOf } from "./fixtures";

test("a paid invoice grants credits", async () => {
  await handleStripeEvent(paidInvoice("evt_1"));
  expect(await creditsOf("cus_1")).toBe(1);
});
`,
    after: `import { expect, test } from "bun:test";
import { drainGrants, handleStripeEvent } from "./stripe";
import { paidInvoice, creditsOf } from "./fixtures";

test("a paid invoice grants credits", async () => {
  await handleStripeEvent(paidInvoice("evt_1"));
  await drainGrants();
  expect(await creditsOf("cus_1")).toBe(1);
});

test("a retried event grants once", async () => {
  await handleStripeEvent(paidInvoice("evt_2"));
  await handleStripeEvent(paidInvoice("evt_2"));
  await drainGrants();
  expect(await creditsOf("cus_1")).toBe(2);
});
`,
  },
};

window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  const method = (init?.method ?? "GET").toUpperCase();
  const body = init?.body ? JSON.parse(String(init.body)) : undefined;
  const [, , area, id, sub] = url.pathname.split("/");
  const conv = area === "conversations" && id ? convs.get(id) : undefined;

  if (area === "panels" && sub === "conversations") {
    if (seeded && !seededPanels.has(id!)) {
      seededPanels.set(id!, realFetch(`${url.origin}/api/panels/${id}/folders`, { headers: init?.headers }).then((r) => r.json()).then((f: Folder[]) => seed(id!, f)));
    }
    await seededPanels.get(id!);
    return json([...convs.values()].filter((c) => c.panelId === id && c.status === "open"));
  }
  if (area === "conversations" && !id && method === "POST") {
    const now = Date.now();
    const c: Conversation = {
      id: uid(), panelId: body.panelId, featureId: null, agent: "claude", model: null, permissionMode: "default", effort: null, thinking: true, remote: false, remoteUrl: null, forkedFrom: null, agentSessionId: null, title: body.prompt.slice(0, 48), summary: "", steps: [], turns: 1, prompt: body.prompt, state: "running",
      status: "open", folderIds: body.folderIds, x: body.x, y: body.y, costUsd: 0, tokens: 0, isApp: false, createdAt: now, updatedAt: now, closedAt: null,
    };
    convs.set(c.id, c);
    append(c.id, 1, "user", body.prompt);
    void reply(c, "On it. I'll start by reading the code around this and come back with a plan.");
    return json(c);
  }
  if (area === "permissions" && method === "POST") {
    const p = perms.get(id!);
    if (!p) return Response.json({ error: "no such permission" }, { status: 404 });
    perms.delete(p.id);
    emit({ type: "permission.resolved", id: p.id, convId: p.convId });
    void reply(convs.get(p.convId)!, body.allow ? "Plan: 14 to add, 2 to change, 0 to destroy. The NAT gateways are the only billable additions." : "Understood, I won't run it. Tell me how you'd like to proceed.");
    return json({ ok: true });
  }
  // the other pages, so their density can be designed and reviewed (AIDEMarketing/design/DESIGN.md P0)
  if (seeded && url.pathname === "/api/history/search") {
    const q = String(body?.q ?? "").toLowerCase();
    const all = [...convs.values(), ...pastConvs()].filter((c) => !q || `${c.title} ${c.summary}`.toLowerCase().includes(q));
    return json(all.map((c): HistoryHit => ({ conversation: c, panelName: "Payments", snippet: c.summary })));
  }
  if (seeded && area === "panels" && sub === "timeline") return json(timeline(id!));
  if (seeded && url.pathname === "/api/repos") return json(repos());
  const prPath = /^\/api\/repos\/[^/]+\/pulls\/(\d+)(?:\/(\w[\w-]*))?$/.exec(url.pathname);
  if (seeded && prPath) {
    const action = prPath[2];
    if (!action) return json(pullDetail(Number(prPath[1])));
    if (action === "workspace") return json({ folder: seededFolders[0], created: false });
    if (action === "reply") { replies.push({ thread: body.threadId, body: body.body }); return json({ ok: true }); }
    if (action === "resolve") { resolved.add(body.threadId); return json({ ok: true }); }
    if (action === "push-reply") {
      for (const t of body.threadIds) { replies.push({ thread: t, body: "Fixed in `e4f5a6b`." }); if (body.resolve) resolved.add(t); }
      emit({ type: "notify", kind: "ci-passed", convId: refundConv(), title: "Checks passed: acme/payments-api", body: "PR #482 Idempotent Stripe refund webhooks", link: "#/repos", repo: "acme/payments-api", at: Date.now() });
      return json({ sha: "e4f5a6b", replied: body.threadIds.length, errors: [] });
    }
  }
  if (seeded && /\/checks\/\d+\/log$/.test(url.pathname)) return json({ log: "FAIL src/pdf.test.ts > renders the account currency\n  expected 'EUR 12,00' got 'USD 12.00'" });
  if (seeded && url.pathname === "/api/trackers/accounts") return json((["jira", "clickup"] as const).map((kind) => ({ kind, host: TRACKER_HOST[kind], login: "you@acme.dev", username: "you@acme.dev", scope: null, error: null, fetchedAt: Date.now(), taskCount: tasks().filter((t) => t.kind === kind).length })) satisfies TrackerAccount[]);
  if (seeded && url.pathname === "/api/trackers/tasks") return json(tasks());
  if (seeded && url.pathname === "/api/apps") return json(apps());
  if (conv) {
    if (method === "GET" && !sub) return json(conv);
    if (method === "PATCH") { Object.assign(conv, body); return json(conv); }
    if (sub === "messages" && method === "GET") return json(messages.get(conv.id) ?? []);
    if (sub === "permissions") return json([...perms.values()].filter((p) => p.convId === conv.id));
    if (sub === "diffs" && url.pathname.endsWith("/file")) return json(FILE_SIDES[url.searchParams.get("path") ?? ""] ?? { before: "", after: "" });
    if (sub === "diffs") return json(diffs.get(conv.id) ?? []);
    if (sub === "messages") {
      const turn = Math.max(0, ...(messages.get(conv.id) ?? []).map((m) => m.turn)) + 1;
      emit({ type: "message.appended", message: append(conv.id, turn, "user", body.prompt) });
      void reply(conv, "Got it. Here's what I'd change, in short:\n\n- keep the public behaviour the same\n- add a test for the case you described\n\nI'll go ahead unless you say otherwise.");
      return json({ ok: true });
    }
    if (sub === "interrupt") { setState(conv, "idle"); return json({ ok: true }); }
    if (sub === "close") {
      Object.assign(conv, { status: "closed", closedAt: Date.now() });
      emit({ type: "conversation.updated", conversation: { ...conv } });
      return json(conv);
    }
  }
  return realFetch(input, init);
}) as typeof fetch;

// ---- seeds for History, Timeline, Repos, Tasks, Apps ----
const DAY = 24 * 60 * MIN;
let past: Conversation[] | null = null;
function pastConvs(): Conversation[] {
  const now = Date.now();
  past ??= [
    ["Move session cookies to SameSite=Lax", "Login broke inside the partner iframe. Cookies now SameSite=Lax with an explicit allow-list for the two partner origins.", 3],
    ["Speed up the invoices list", "N+1 on line items. One joined query plus a covering index; the page went from 2.4 s to 180 ms on prod data.", 9],
    ["Terraform state split", "Network, data and app now have their own state files and locks, so a plan in one no longer blocks the others.", 21],
    ["Retry policy for the email worker", "Exponential backoff with jitter, max 6 tries, then the job lands in the dead-letter queue with the last error.", 48],
    ["Feature flags for the new checkout", "Checkout v2 behind a per-account flag; support can flip it from the admin tool.", 130],
    ["Fix invoice rounding", "Three bags at 9.99 showed 29.96. Money now works in integer cents and rounds once, at the end, with a test for 3 × 9.99.", 152],
  ].map(([title, summary, days], i) => ({
    id: `past-${i}`, panelId: "", featureId: null, agent: i % 3 === 2 ? "codex" : "claude", model: null, permissionMode: "default", effort: null, thinking: true, remote: false, remoteUrl: null, forkedFrom: null, agentSessionId: null,
    title: title as string, summary: summary as string, steps: [], turns: 1, prompt: "", state: "done", status: "closed", folderIds: [], x: 0, y: 0, isApp: false, costUsd: 0, tokens: 0,
    createdAt: now - (days as number) * DAY - 40 * MIN, updatedAt: now - (days as number) * DAY, closedAt: now - (days as number) * DAY,
  }));
  return past;
}
function timeline(panelId: string): TimelineEntry[] {
  // spread over the last 6 days, across the panel's folders, so the default 7-day view has lanes full of work
  const now = Date.now();
  return pastConvs().map((c, i) => {
    const folder = seededFolders[i % Math.max(seededFolders.length, 1)]?.id ?? "";
    const ts = now - (0.4 + i * 0.95) * DAY;
    return {
      id: `tl-${i}`, panelId, convId: c.id, ts, title: c.title, paragraph: c.summary, folderIds: folder ? [folder] : [],
      commits: [0, 1].slice(0, 1 + (i % 2)).map((k) => ({ folderId: folder, sha: (0xa1b2c3 + i * 7919 + k).toString(16).padEnd(7, "0"), subject: k ? "add tests" : c.title.toLowerCase(), ts: ts - k * 40 * MIN })),
    };
  });
}
function repos(): RepoStatus[] {
  const now = Date.now();
  const check = (id: number, name: string, conclusion: "success" | "failure" | null, status: "completed" | "in_progress" = "completed") => ({ id, name, status, conclusion, url: "https://github.com", headSha: "a1b2c3d" });
  const pr = (number: number, title: string, author: string, branch: string, decision: "approved" | "changes_requested" | "review_required" | null, checks: ReturnType<typeof check>[], hours: number) =>
    ({ number, title, author, url: "https://github.com", branch, headSha: "a1b2c3d", draft: false, reviewDecision: decision, checks, comments: [], unresolvedThreads: 0, updatedAt: now - hours * 60 * MIN });
  return [
    { folderId: seededFolders[0]?.id ?? "f-api", forge: "github", host: "github.com", repo: "acme/payments-api", fetchedAt: now, error: null,
      pulls: [
        { ...pr(482, "Idempotent Stripe refund webhooks", "you", "fix/refund-dedupe", "changes_requested", [check(1, "test", "success"), check(2, "lint", "success")], 1), unresolvedThreads: openThreads(), convId: refundConv() },
        pr(479, "Rate limiter for the public API", "you", "feat/rate-limit", "approved", [check(3, "test", "success"), check(4, "lint", "success")], 20),
        pr(471, "Invoice PDF honours the account locale", "dana", "fix/pdf-locale", "changes_requested", [check(5, "test", "failure"), check(6, "lint", "success")], 50),
      ],
      failingRunsOnDefault: [], deployments: [
        { id: 1, environment: "production", state: "success", ref: "v2.41.0", sha: "9f8e7d6c5b4a", branch: null, message: "Release v2.41.0 (#479)", author: "you", behind: 3, pull: 479, convId: rateConv(), url: "https://pay.acme.dev", createdAt: now - 5 * 60 * MIN },
        { id: 3, environment: "production", state: "success", ref: "v2.40.2", sha: "1a2b3c4d5e6f", branch: null, message: "Release v2.40.2", author: "dana", url: null, createdAt: now - 3 * DAY },
        { id: 2, environment: "staging", state: "in_progress", ref: "main", sha: "a1b2c3d4e5f6", branch: "main", message: "Invoice PDF honours the account locale (#471)", author: "dana", behind: 0, pull: 471, url: null, createdAt: now - 8 * MIN },
        { id: 4, environment: "preview-482", state: "failure", ref: "fix/refund-dedupe", sha: "c0ffee12ab34", branch: "fix/refund-dedupe", message: "Dedupe refunds on the event id", author: "you", convId: refundConv(), url: null, createdAt: now - 40 * MIN },
      ] },
    { folderId: seededFolders[1]?.id ?? "f-infra", forge: "github", host: "github.com", repo: "acme/infra", fetchedAt: now, error: null,
      pulls: [pr(118, "Split the staging VPC", "you", "infra/staging-vpc", null, [check(7, "terraform plan", "success")], 3)],
      failingRunsOnDefault: [check(8, "drift-detect", "failure")], deployments: [] },
  ] as RepoStatus[];
}
const convByTitle = (title: string) => [...convs.values()].find((c) => c.title === title)?.id ?? null;
const refundConv = () => convByTitle("Refund webhook retries");
const rateConv = () => convByTitle("Rate limiter for the public API");
const resolved = new Set<string>();
const replies: { thread: string; body: string }[] = [];
const rabbit = (issue: string, hint: string) => `_⚠️ Potential issue_\n\n${issue}\n\n<details>\n<summary>🤖 Prompt for AI Agents</summary>\n\n\`\`\`\n${hint}\n\`\`\`\n\n</details>`;
const THREADS = [
  { id: "PRRT_1", path: "src/webhooks/refund.ts", line: 31, author: "coderabbitai", bot: true, body: rabbit("**Duplicate refunds on retry.** The dedupe check runs after the refund is created.", "In src/webhooks/refund.ts around line 31, check processed_events for the event id before creating the refund."), ago: 50 },
  { id: "PRRT_2", path: "src/queue/worker.ts", line: 12, author: "coderabbitai", bot: true, body: rabbit("**The worker swallows errors**, so a failed refund is never retried.", "In src/queue/worker.ts line 12, rethrow after logging so the queue retries the job."), ago: 48 },
  { id: "PRRT_3", path: "migrations/0042_processed_events.sql", line: 4, author: "dana", bot: false, body: "Can we add an index on `event_id`? This table grows fast.", ago: 30 },
];
const openThreads = () => THREADS.filter((t) => !resolved.has(t.id)).length;
function pullDetail(number: number) {
  const now = Date.now();
  const comment = (id: number, author: string, isBot: boolean, body: string, path: string | null, line: number | null, ago: number) =>
    ({ id, author, isBot, body, path, line, url: "https://github.com", createdAt: now - ago * MIN });
  return {
    repo: "acme/payments-api", number, title: "Idempotent Stripe refund webhooks", url: "https://github.com", author: "you", state: "open",
    body: "Retries dedupe on the Stripe event id, and the handler moved into a queue worker.", base: "main", head: "fix/refund-dedupe", headSha: "c0ffee12ab34",
    additions: 214, deletions: 38, changedFiles: 6, mergeable: "mergeable", reviewDecision: "changes_requested", reviewers: ["dana", "coderabbitai"], labels: ["payments"],
    checks: [
      { id: 11, name: "test", status: "completed", conclusion: "success", url: "https://github.com", headSha: "c0ffee12ab34" },
      { id: 12, name: "preview deploy", status: "completed", conclusion: "failure", url: "https://github.com", headSha: "c0ffee12ab34" },
    ],
    threads: THREADS.map((t, i) => ({
      id: t.id, path: t.path, line: t.line, resolved: resolved.has(t.id), resolvable: true,
      comments: [comment(700 + i, t.author, t.bot, t.body, t.path, t.line, t.ago), ...replies.filter((r) => r.thread === t.id).map((r, k) => comment(800 + i * 10 + k, "you", false, r.body, t.path, t.line, 0))],
    })),
    timeline: [], files: [], updatedAt: now - MIN, forge: "github", host: "github.com", convId: refundConv(),
  };
}
const TRACKER_HOST = { jira: "acme.atlassian.net", clickup: "app.clickup.com" };
function tasks(): Task[] {
  const now = Date.now();
  const t = (n: number, title: string, status: string, category: Task["category"], priority: string, project: string, dueDays: number | null, kind: "jira" | "clickup" = "jira"): Task => ({
    id: `${kind}:acme:${n}`, kind, host: TRACKER_HOST[kind], key: kind === "jira" ? `PAY-${n}` : `CU-${n}`, title, description: `Steps to reproduce and context for "${title}".`, status, category, project, assignee: "you", priority,
    due: dueDays === null ? null : now + dueDays * DAY, updatedAt: now - n * 60 * MIN, url: `https://${TRACKER_HOST[kind]}`,
  });
  return [
    t(212, "Refund webhooks double-credit customers", "In Progress", "doing", "High", "Payments", 1),
    t(208, "Staging VPC isolation", "In Review", "doing", "Medium", "Platform", 3),
    t(215, "CSV payout export for finance", "To Do", "todo", "Medium", "Admin tools", 6),
    t(216, "Invoice PDF currency follows account locale", "To Do", "todo", "High", "Payments", 2),
    t(219, "Public API rate limits in the docs", "To Do", "todo", "Low", "Docs", null),
    t(201, "Flaky checkout e2e", "Done", "done", "Medium", "Payments", null),
    t(431, "Onboarding checklist for new merchants", "In Progress", "doing", "High", "Growth", 2, "clickup"),
    t(427, "Dunning emails for failed renewals", "To Do", "todo", "Medium", "Growth", 5, "clickup"),
  ];
}
function apps(): InternalApp[] {
  const now = Date.now();
  return [
    { id: "app-1", panelId: "", convId: null, name: "Payouts admin", cwd: "/work/admin", run: "bun run dev", url: "http://localhost:3000", port: 3000, screenshotPath: null, running: true, createdAt: now - 2 * DAY },
    { id: "app-2", panelId: "", convId: null, name: "Webhook inspector", cwd: "/work/tools/hooks", run: "npm start", url: null, port: 8080, screenshotPath: null, running: false, createdAt: now - 9 * DAY },
  ];
}

console.info("[fake] conversation routes are faked (dev only)");
