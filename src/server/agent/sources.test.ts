import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../store/db";
import { sessionImport } from "./import";
import { fromUpdates } from "./acpHistory";
import { clineTyped, hermesMessages, hermesSessions, openCodeMessages, openCodeSessions, parseCline, parseCodex, parseGemini, parseKiro, parseOpenClaw } from "./sources";

const jsonl = (...lines: object[]) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n{cut off";
const rows = (t: { messages: { turn: number; role: string; text: string }[] }) => t.messages.map((m) => [m.turn, m.role, m.text]);

const rollout = jsonl(
  { type: "session_meta", payload: { id: "019a-codex", cwd: "/repo", source: "cli" } },
  { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "<environment_context>noise</environment_context>" }] } },
  { type: "event_msg", payload: { type: "user_message", message: "fix the build" } },
  { type: "response_item", payload: { type: "function_call", name: "shell", arguments: '{"command":["ls"]}', call_id: "c1" } },
  { type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: '{"output":"a.ts\\n","metadata":{}}' } },
  { type: "event_msg", payload: { type: "agent_message", message: "Fixed." } },
  { type: "session_meta", payload: { id: "019a-parent", cwd: "/elsewhere" } }, // a fork repeats its parent's header
  { type: "event_msg", payload: { type: "user_message", message: "and the tests" } },
);

test("a Codex rollout: clean prompts, replies and tool calls; the first header names it", () => {
  const s = parseCodex(rollout);
  expect([s.id, s.cwd, s.sub, s.title]).toEqual(["019a-codex", "/repo", false, "fix the build"]);
  expect(rows(s)).toEqual([[1, "user", "fix the build"], [1, "tool", 'shell {"command":["ls"]}'], [1, "tool", "a.ts\n"], [1, "assistant", "Fixed."], [2, "user", "and the tests"]]);
  expect(parseCodex(rollout, new Map([["019a-codex", "Build fix"]])).title).toBe("Build fix");
  expect(parseCodex(jsonl({ type: "session_meta", payload: { id: "x", cwd: "/r", source: { subagent: "review" } } })).sub).toBe(true);
});

test("a Gemini chat, as one JSON document or as JSONL replayed with $set and $rewindTo", () => {
  const doc = JSON.stringify({ sessionId: "g1", projectHash: "h", lastUpdated: "2026-03-02T04:30:02.000Z", messages: [
    { id: "u1", type: "user", content: [{ text: "ping" }] },
    { id: "i1", type: "info", content: "noise" },
    { id: "a1", type: "gemini", content: "pong", toolCalls: [{ id: "t1", name: "read_file", args: { path: "a" }, resultDisplay: "read a", status: "success" }] },
  ] });
  const s = parseGemini(doc);
  expect([s.id, s.title, s.updatedAt]).toEqual(["g1", "ping", Date.parse("2026-03-02T04:30:02.000Z")]);
  expect(rows(s)).toEqual([[1, "user", "ping"], [1, "assistant", "pong"], [1, "tool", 'read_file {"path":"a"}'], [1, "tool", "read a"]]);

  const replay = [
    { kind: "main", sessionId: "g2", projectHash: "h" },
    { id: "u1", type: "user", content: "first" },
    { id: "a1", type: "gemini", content: "partial" },
    { id: "a1", type: "gemini", content: "final" }, // the same id restated: replaces
    { id: "u2", type: "user", content: "dropped by the rewind" },
    { $rewindTo: "u2" },
    { $set: { summary: "Named by Gemini" } },
  ].map((l) => JSON.stringify(l)).join("\n");
  const r = parseGemini(replay);
  expect([r.id, r.title]).toEqual(["g2", "Named by Gemini"]);
  expect(rows(r)).toEqual([[1, "user", "first"], [1, "assistant", "final"]]);
  expect(rows(parseGemini(JSON.stringify({ $set: { sessionId: "g3", messages: [{ id: "u", type: "user", content: "rebuilt" }] } })))).toEqual([[1, "user", "rebuilt"]]);
});

/** OpenCode's three tables, with only the columns the reader touches. */
function openCodeFixture() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, directory TEXT, parent_id TEXT, title TEXT, time_updated INTEGER, time_archived INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT, time_created INTEGER, data TEXT);`);
  const add = (table: string, ...v: unknown[]) => db.query(`INSERT INTO ${table} VALUES (${v.map(() => "?").join(",")})`).run(...(v as string[]));
  add("session", "ses_a", "/repo", null, "New session - 2026-05-25T14:23:23.994Z", 50, null);
  add("session", "ses_child", "/repo", "ses_a", "sub", 60, null);
  add("session", "ses_old", "/repo", null, "Archived", 70, 71);
  add("session", "ses_empty", "/repo", null, "Nothing said", 80, null);
  add("message", "m1", "ses_a", 1, '{"role":"user"}');
  add("message", "m2", "ses_a", 2, '{"role":"assistant"}');
  add("message", "m3", "ses_child", 3, '{"role":"user"}');
  add("message", "m4", "ses_old", 4, '{"role":"user"}');
  add("part", "p1", "m1", 1, '{"type":"text","text":"add a footer"}');
  add("part", "p2", "m1", 2, '{"type":"text","text":"<file context>","synthetic":true}');
  add("part", "p3", "m2", 3, '{"type":"reasoning","text":"thinking"}');
  add("part", "p4", "m2", 4, '{"type":"tool","tool":"read","callID":"c1","state":{"status":"completed","input":{"filePath":"/repo/a"},"output":"x"}}');
  add("part", "p5", "m2", 5, '{"type":"tool","tool":"edit","callID":"c2","state":{"status":"error","input":{"filePath":"/repo/b"},"error":"no such file"}}');
  add("part", "p6", "m2", 6, '{"type":"text","text":"Done."}');
  return db;
}

test("OpenCode: top-level live sessions only, placeholder titles fall back to the opening message", () => {
  const db = openCodeFixture();
  expect(openCodeSessions(db)).toEqual([{ agent: "opencode", id: "ses_a", cwd: "/repo", title: "add a footer", updatedAt: 50 }]);
  expect(rows({ messages: openCodeMessages(db, "ses_a") })).toEqual([
    [1, "user", "add a footer"], [1, "tool", "read /repo/a"], [1, "tool", "x"], [1, "tool", "edit /repo/b"], [1, "tool", "error: no such file"], [1, "assistant", "Done."],
  ]);
});

test("import lists Codex sessions next to the others and brings one onto a panel as a Codex conversation", async () => {
  const home = mkdtempSync(join(tmpdir(), "codex-home-"));
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "repo-")));
  mkdirSync(join(home, "sessions", "2026", "03", "01"), { recursive: true });
  writeFileSync(join(home, "sessions", "2026", "03", "01", "rollout-2026-03-01T10-00-00-019a-codex.jsonl"), rollout.replace('"/repo"', JSON.stringify(repo)));
  const before = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  try {
    const db = openDb(":memory:");
    db.query(`INSERT INTO panels (id, name, "order", created_at) VALUES ('p', 'P', 0, 0)`).run();
    db.query("INSERT INTO folders (id, panel_id, path, name, is_git) VALUES ('f', 'p', ?, 'repo', 0)").run(repo);
    const routes = sessionImport({ db, dataDir: "/tmp", emit: () => {} });
    const call = (key: string, params: Record<string, string> = {}, body?: unknown) => routes.find((r) => r.key === key)!.handler({ params, body, url: new URL("http://x") });
    const listed = (await call("GET /api/sessions")) as { agent: string; id: string; imported: boolean }[];
    expect(listed.find((s) => s.agent === "codex")).toMatchObject({ id: "019a-codex", imported: false });
    const [conv] = (await call("POST /api/panels/:id/import", { id: "p" }, { sessions: [{ agent: "codex", id: "019a-codex" }] })) as { agent: string; agentSessionId: string }[];
    expect([conv!.agent, conv!.agentSessionId]).toEqual(["codex", "019a-codex"]);
    expect(((await call("GET /api/sessions")) as { id: string; imported: boolean }[]).find((s) => s.id === "019a-codex")!.imported).toBe(true);
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before;
  }
});

test("Kiro: prompts, replies, tool calls and their results; compaction and clear markers are not history", () => {
  const log = jsonl(
    { version: "v1", kind: "Prompt", data: { content: [{ kind: "text", data: "list the repo" }] } },
    { version: "v1", kind: "AssistantMessage", data: { content: [{ kind: "thinking", data: { text: "hm" } }, { kind: "toolUse", data: { toolUseId: "t1", name: "read", input: { path: "/r" } } }] } },
    { version: "v1", kind: "ToolResults", data: { content: [{ kind: "toolResult", data: { toolUseId: "t1", content: [{ kind: "text", data: "src" }, { kind: "json", data: { n: 2 } }], status: "success" } }] } },
    { version: "v1", kind: "AssistantMessage", data: { content: [{ kind: "text", data: "Two entries." }] } },
    { version: "v1", kind: "Compaction", data: { summary: "x" } },
    { version: "v1", kind: "Prompt", data: { content: [{ kind: "text", data: "thanks" }] } },
  );
  expect(rows({ messages: parseKiro(log) })).toEqual([[1, "user", "list the repo"], [1, "tool", 'read {"path":"/r"}'], [1, "tool", 'src\n{"n":2}'], [1, "assistant", "Two entries."], [2, "user", "thanks"]]);
});

test("Hermes: live top-level sessions, folder from model_config, OpenAI-style tool rows", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT, model_config TEXT, title TEXT, archived INTEGER DEFAULT 0, parent_session_id TEXT);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_call_id TEXT, tool_calls TEXT, timestamp REAL, active INTEGER DEFAULT 1);`);
  db.query("INSERT INTO sessions VALUES ('h1', '', '{\"cwd\":\"/proj\"}', 'Fix it', 0, NULL), ('h2', '/old', NULL, 'gone', 1, NULL), ('h3', '/p', NULL, 'child', 0, 'h1')").run();
  const add = db.query("INSERT INTO messages (session_id, role, content, tool_call_id, tool_calls, timestamp, active) VALUES (?, ?, ?, ?, ?, ?, ?)");
  add.run("h1", "user", "fix the bug", null, null, 10, 1);
  add.run("h1", "assistant", "", null, JSON.stringify([{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a.py"}' } }]), 11, 1);
  add.run("h1", "tool", "print(1)", "c1", null, 12, 1);
  add.run("h1", "assistant", JSON.stringify([{ type: "text", text: "Fixed." }]), null, null, 13, 1);
  add.run("h1", "user", "rewound away", null, null, 14, 0);
  add.run("h2", "user", "hi", null, null, 5, 1);
  add.run("h3", "user", "hi", null, null, 5, 1);
  expect(hermesSessions(db)).toEqual([{ agent: "hermes", id: "h1", cwd: "/proj", title: "Fix it", updatedAt: 13000 }]);
  expect(rows({ messages: hermesMessages(db, "h1") })).toEqual([[1, "user", "fix the bug"], [1, "tool", 'read_file {"path":"a.py"}'], [1, "tool", "print(1)"], [1, "assistant", "Fixed."]]);
});

test("OpenClaw: the session header names it, toolCall blocks and toolResult messages become tool rows", () => {
  const s = parseOpenClaw(jsonl(
    { type: "session", version: 3, id: "oc1", cwd: "/demo" },
    { type: "message", message: { role: "user", content: [{ type: "text", text: "Hello" }] } },
    { type: "message", message: { role: "assistant", content: [{ type: "thinking", thinking: "x" }, { type: "toolCall", id: "c1", name: "read", arguments: { file_path: "/demo/a" } }] } },
    { type: "message", message: { role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "body" }], isError: false } },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: "Hi" }] } },
  ));
  expect([s.id, s.cwd, s.title]).toEqual(["oc1", "/demo", "Hello"]);
  expect(rows(s)).toEqual([[1, "user", "Hello"], [1, "tool", "read /demo/a"], [1, "tool", "body"], [1, "assistant", "Hi"]]);
});

test("Cline: Anthropic messages, with Cline's <task> wrapper and environment details stripped from prompts", () => {
  expect(clineTyped("<task>\nping\n</task>\n<environment_details>cwd stuff</environment_details>")).toBe("ping");
  const history = JSON.stringify([
    { role: "user", content: [{ type: "text", text: "<task>\nfix it\n</task>" }, { type: "text", text: "<environment_details>x</environment_details>" }] },
    { role: "assistant", content: [{ type: "text", text: "Reading." }, { type: "tool_use", id: "t1", name: "read_file", input: { path: "a" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "code" }] }] },
  ]);
  expect(rows({ messages: parseCline(history) })).toEqual([[1, "user", "fix it"], [1, "assistant", "Reading."], [1, "tool", 'read_file {"path":"a"}'], [1, "tool", "code"]]);
});

test("ACP replay: chunks of one speaker join, tool calls get their results once", () => {
  const msgs = fromUpdates([
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "fix " } },
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "the build" } },
    { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "thinking" } },
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "On it." } },
    { sessionUpdate: "tool_call", toolCallId: "t1", kind: "execute", title: "ls", rawInput: { command: "ls" }, status: "pending" },
    { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [{ type: "content", content: { type: "text", text: "a.ts" } }] },
    { sessionUpdate: "tool_call_update", toolCallId: "t1", status: "completed", content: [] },
    { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } },
    { sessionUpdate: "user_message_chunk", content: { type: "text", text: "thanks" } },
  ]);
  expect(rows({ messages: msgs })).toEqual([[1, "user", "fix the build"], [1, "assistant", "On it."], [1, "tool", "execute ls"], [1, "tool", "a.ts"], [1, "assistant", "Done."], [2, "user", "thanks"]]);
});

test("an agent tandem can only ask over ACP: its listed sessions import with the history session/load replays", async () => {
  // a fake Kimi Code on PATH that speaks just enough ACP
  const bin = mkdtempSync(join(tmpdir(), "fake-acp-"));
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "repo-")));
  writeFileSync(join(bin, "kimi"), `#!/usr/bin/env bun
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
for await (const line of console) {
  const m = JSON.parse(line);
  if (m.method === "initialize") send({ id: m.id, result: { agentCapabilities: { loadSession: true, sessionCapabilities: { list: {} } } } });
  if (m.method === "session/list") send({ id: m.id, result: m.params.cursor ? { sessions: [{ sessionId: "k2", cwd: "/nowhere", title: "gone" }] } : { sessions: [{ sessionId: "k1", cwd: ${JSON.stringify(repo)}, title: "Build the app", updatedAt: "2026-03-01T10:00:00Z" }], nextCursor: "p2" } });
  if (m.method === "session/load") {
    send({ method: "session/update", params: { sessionId: "k1", update: { sessionUpdate: "user_message_chunk", content: { type: "text", text: "build the app" } } } });
    send({ method: "session/update", params: { sessionId: "k1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Built." } } } });
    send({ id: m.id, result: {} });
  }
}
`, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  try {
    const db = openDb(":memory:");
    db.query(`INSERT INTO panels (id, name, "order", created_at) VALUES ('p', 'P', 0, 0)`).run();
    db.query("INSERT INTO folders (id, panel_id, path, name, is_git) VALUES ('f', 'p', ?, 'repo', 0)").run(repo);
    const routes = sessionImport({ db, dataDir: "/tmp", emit: () => {} });
    const call = (key: string, params: Record<string, string> = {}, body?: unknown) => routes.find((r) => r.key === key)!.handler({ params, body, url: new URL("http://x") });
    const listed = ((await call("GET /api/sessions")) as { agent: string; id: string; title: string }[]).filter((s) => s.agent === "kimi");
    expect(listed).toEqual([expect.objectContaining({ id: "k1", title: "Build the app", updatedAt: Date.parse("2026-03-01T10:00:00Z") })]); // k2's folder does not exist
    const [conv] = (await call("POST /api/panels/:id/import", { id: "p" }, { sessions: [{ agent: "kimi", id: "k1" }] })) as { id: string; agent: string }[];
    expect(conv!.agent).toBe("kimi");
    expect(db.query<{ role: string; text: string }, [string]>("SELECT role, text FROM messages WHERE conv_id = ? ORDER BY rowid").all(conv!.id)).toEqual([{ role: "user", text: "build the app" }, { role: "assistant", text: "Built." }]);
  } finally { process.env.PATH = path; }
}, 20_000);

test("OpenCode 2.x: session_v2 + session_message + session_part, and the newer copy wins when both stores hold a session", () => {
  const db = openCodeFixture(); // 1.x: ses_a, updated at 50
  db.exec(`CREATE TABLE session_v2 (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT NOT NULL, title TEXT, time_created INTEGER, time_updated INTEGER NOT NULL);
    CREATE TABLE session_message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, type TEXT NOT NULL, seq INTEGER NOT NULL, time_created INTEGER, time_updated INTEGER, data TEXT NOT NULL);
    CREATE TABLE session_part (message_id TEXT NOT NULL, session_id TEXT NOT NULL, ordinal INTEGER NOT NULL, type TEXT NOT NULL, call_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT NOT NULL);`);
  db.query("INSERT INTO session_v2 VALUES ('ses_v2', NULL, '/v2', 'New session - 2026-11-01T00:00:00Z', 1, 90), ('ses_a', NULL, '/repo', 'Footer, continued in 2.x', 1, 95)").run();
  const msg = db.query("INSERT INTO session_message VALUES (?, ?, ?, ?, 0, 0, ?)");
  msg.run("u1", "ses_v2", "user", 1, '{"text":"add dark mode"}');
  msg.run("a1", "ses_v2", "assistant", 2, '{"content":[{"type":"text","text":"Done."}]}');
  msg.run("s1", "ses_v2", "synthetic", 3, '{"text":"reminder"}');
  msg.run("u2", "ses_a", "user", 1, '{"text":"add a footer"}');
  db.query("INSERT INTO session_part VALUES ('a1', 'ses_v2', 0, 'tool', 'c1', 0, 0, ?)").run('{"id":"c1","name":"edit","state":{"status":"completed","input":{"filePath":"/v2/a.css"},"output":"ok"}}');
  expect(openCodeSessions(db).sort((x, y) => x.id.localeCompare(y.id))).toEqual([
    { agent: "opencode", id: "ses_a", cwd: "/repo", title: "Footer, continued in 2.x", updatedAt: 95 },
    { agent: "opencode", id: "ses_v2", cwd: "/v2", title: "add dark mode", updatedAt: 90 },
  ]);
  expect(rows({ messages: openCodeMessages(db, "ses_v2") })).toEqual([[1, "user", "add dark mode"], [1, "tool", "edit /v2/a.css"], [1, "tool", "ok"], [1, "assistant", "Done."]]);
  expect(rows({ messages: openCodeMessages(db, "ses_a") })).toEqual([[1, "user", "add a footer"]]); // read from 2.x, its newest copy
});

test("Gemini: a project dir named by the sha256 of its folder resolves through the folders tandem knows", async () => {
  const home = mkdtempSync(join(tmpdir(), "gem-home-"));
  const repo = "/Users/me/hashed-repo";
  const hash = new Bun.CryptoHasher("sha256").update(repo).digest("hex");
  mkdirSync(join(home, ".gemini", "tmp", hash, "chats"), { recursive: true });
  writeFileSync(join(home, ".gemini", "tmp", hash, "chats", "session-1.json"), JSON.stringify({ sessionId: "gh", projectHash: hash, messages: [{ id: "u", type: "user", content: "hello" }] }));
  const before = process.env.GEMINI_CLI_HOME;
  process.env.GEMINI_CLI_HOME = home;
  try {
    const { sources } = await import("./sources");
    expect(await sources.gemini!.list([])).toEqual([]);
    expect((await sources.gemini!.list([repo])).map((s) => [s.id, s.cwd])).toEqual([["gh", repo]]);
  } finally { if (before === undefined) delete process.env.GEMINI_CLI_HOME; else process.env.GEMINI_CLI_HOME = before; }
});
