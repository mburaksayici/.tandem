// DEV ONLY. Fakes the conversation routes and their events in the browser until agent F's runtime exists.
// Loaded by App.tsx only when `import.meta.env.DEV` and the URL has `?fake=1` (seeded) or `?fake=empty`.
// Panels and folders still come from the real server. Raw messages mimic the SDK shapes in spikes/agent/samples.
import type { ServerEvent } from "@shared/api";
import type { Conversation, Folder, Message, PermissionRequest, SessionState, TurnDiff } from "@shared/types";

const realFetch = window.fetch.bind(window);
const sockets = new Set<WebSocket>();
const RealSocket = window.WebSocket;
window.WebSocket = class extends RealSocket {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(url, protocols);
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

function seed(panelId: string, folders: Folder[]) {
  const f = (i: number) => folders[i % Math.max(folders.length, 1)];
  const p = (i: number, rel: string) => `${f(i)?.path ?? "/tmp/project"}/${rel}`;
  const ids = (...i: number[]) => [...new Set(i.map((n) => f(n)?.id).filter((x): x is string => !!x))];
  const now = Date.now();
  const make = (i: number, title: string, summary: string, state: SessionState, folderIds: string[], age: number): Conversation => {
    const conv: Conversation = {
      id: uid(), panelId, featureId: null, agent: "claude", model: null, permissionMode: "default", effort: null, thinking: true, agentSessionId: null, title, summary, state, status: "open", folderIds,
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

  make(2, "Flaky checkout e2e test", "The checkout spec raced the payment iframe. Replaced the fixed sleep with a wait on the `payment-ready` event; 50 runs green.", "done", ids(2), 22 * MIN);
  make(3, "Invoice PDF shows the wrong currency", "The PDF template ignored the account locale and fell back to USD. Stopped on a failing snapshot test in the renderer.", "error", ids(0), 50 * MIN);
  make(4, "CSV export for finance", "Admin tool page that exports monthly payouts as CSV, with the columns finance asked for.", "idle", ids(2, 0), 3 * 60 * MIN);
  make(5, "Rate limiter for the public API", "Token bucket per API key in Redis, 429 with Retry-After, and a dashboard panel for rejected requests.", "done", ids(0, 1, 2), 26 * 60 * MIN);
  for (const c of convs.values()) if (!messages.has(c.id)) {
    append(c.id, 1, "user", `Please take this on: ${c.title.toLowerCase()}.`);
    say(c.id, 1, c.summary);
  }
}

const json = (body: unknown) => Promise.resolve(Response.json(body));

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
      id: uid(), panelId: body.panelId, featureId: null, agent: "claude", model: null, permissionMode: "default", effort: null, thinking: true, agentSessionId: null, title: body.prompt.slice(0, 48), summary: "", state: "running",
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
  if (conv) {
    if (method === "PATCH") { Object.assign(conv, body); return json(conv); }
    if (sub === "messages" && method === "GET") return json(messages.get(conv.id) ?? []);
    if (sub === "permissions") return json([...perms.values()].filter((p) => p.convId === conv.id));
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

console.info("[fake] conversation routes are faked (dev only)");
