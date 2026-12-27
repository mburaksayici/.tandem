import { beforeEach, expect, test } from "bun:test";
import type { Database } from "bun:sqlite";
import type { CanUseTool, Options } from "@anthropic-ai/claude-agent-sdk";
import type { ServerEvent } from "@shared/api";
import { openDb } from "../store/db";
import { createAgentRuntime, type TurnHooks } from "./runtime";
import type { AgentSdk } from "./sdk";
import { getConversation, insertConversation, listMessages, updateConversation } from "./store";

// ---- a fake SDK: each user message runs `turn`, which yields SDK messages and may call canUseTool ----
type Turn = (t: { text: string; options: Options; aborted: Promise<void> }) => AsyncGenerator<any>;
const init = { type: "system", subtype: "init", session_id: "sess-1" };
const say = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }] } });
const delta = (text: string) => ({ type: "stream_event", api_message_id: "m1", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });
const ok = (result: string) => ({ type: "result", subtype: "success", is_error: false, result });
const stopped = { type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_tools", errors: [] };
const failed = { type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "api_error", errors: ["overloaded"] };
const ask = (o: Options, toolName: string, input: Record<string, unknown>, signal = new AbortController().signal) =>
  (o.canUseTool as CanUseTool)(toolName, input, { signal, toolUseID: "tu1" } as never);

let db: Database;
let events: ServerEvent[];
let mainCalls: { options: Options; prompts: string[] }[];
let title: { title: string; summary: string; steps?: unknown } | null;
let transcriptExists: boolean;
let sentUuids: Set<string>;
let remoteCalls: boolean[];

function sdk(turn: Turn): AgentSdk {
  return {
    sessionExists: () => transcriptExists,
    userImage: async (uuid, n) => (sentUuids.has(uuid) && n === 0 ? { mediaType: "image/png", bytes: Buffer.from([1]) } : null),
    query: (({ prompt, options }: { prompt: any; options: Options }) => {
      if (typeof prompt === "string") return (async function* () { yield { type: "result", subtype: "success", is_error: false, structured_output: title }; })();
      const call = { options, prompts: [] as string[] };
      mainCalls.push(call);
      let abort = () => {};
      const gen = (async function* () {
        for await (const u of prompt) {
          call.prompts.push(u.message.content);
          if (u.uuid) sentUuids.add(u.uuid);
          yield init;
          yield* turn({ text: u.message.content, options, aborted: new Promise<void>((r) => (abort = r)) });
        }
      })();
      return Object.assign(gen, { interrupt: async () => abort(), enableRemoteControl: async (on: boolean) => (remoteCalls.push(on), { session_url: on ? "https://claude.ai/code/session_x" : undefined }) });
    }) as never,
  };
}

const until = async (pred: () => boolean) => {
  for (let i = 0; i < 200 && !pred(); i++) await Bun.sleep(2);
  expect(pred()).toBe(true);
};
const states = () => events.flatMap((e) => (e.type === "state.changed" ? [`${e.from}>${e.to}`] : []));
const notifies = () => events.flatMap((e) => (e.type === "notify" ? [e.kind] : []));
const conv0 = { panelId: "p1", folderIds: ["fa", "fb"], prompt: "add a README", x: 0, y: 0 };

beforeEach(() => {
  db = openDb(":memory:");
  db.run("INSERT INTO panels (id, name, \"order\", created_at) VALUES ('p1', 'one', 0, 0)");
  db.run("INSERT INTO folders (id, panel_id, path, name, is_git, github_repo) VALUES ('fa', 'p1', '/a', 'a', 0, NULL), ('fb', 'p1', '/b', 'b', 0, NULL)");
  events = [];
  mainCalls = [];
  title = { title: "Add README", summary: "Wrote a README in b." };
  transcriptExists = true;
  sentUuids = new Set();
  remoteCalls = [];
});
const runtime = (turn: Turn, hooks?: TurnHooks) => createAgentRuntime({ db, dataDir: "/tmp", emit: (e) => events.push(e) }, { sdk: sdk(turn), hooks });

test("a turn that asks permission: needs-you, allow, done, title and summary", async () => {
  let allowed: unknown;
  const hookCalls: string[] = [];
  const rt = runtime(async function* ({ options }) {
    yield delta("Wri");
    allowed = await ask(options, "Write", { file_path: "/b/README.md" });
    yield say("Wrote README.md");
    yield ok("Wrote README.md");
  }, {
    beforeTurn: async (_c, t) => void hookCalls.push(`before ${t}`),
    afterTurn: async (_c, t) => void hookCalls.push(`after ${t}`),
  });
  const conv = await rt.create(conv0);
  expect(conv.title).toBe("add a README");
  await until(() => rt.pending(conv.id).length === 1);
  expect(notifies()).toEqual(["needs-you"]);
  expect(rt.answer(rt.pending(conv.id)[0]!.id, { allow: true })).toBe(true);
  await until(() => getConversation(db, conv.id)!.summary !== "");

  expect(allowed).toEqual({ behavior: "allow", updatedInput: { file_path: "/b/README.md" } });
  expect(states()).toEqual(["idle>running", "running>needs-you", "needs-you>running", "running>done"]);
  expect(notifies()).toEqual(["needs-you", "done"]);
  expect(hookCalls).toEqual(["before 1", "after 1"]);
  expect(events.find((e) => e.type === "message.delta")).toEqual({ type: "message.delta", convId: conv.id, messageId: "m1:0", text: "Wri" });
  expect(getConversation(db, conv.id)).toMatchObject({ agentSessionId: "sess-1", title: "Add README", summary: "Wrote a README in b." });
  expect(listMessages(db, conv.id).map((m) => [m.turn, m.role, m.text])).toEqual([[1, "user", "add a README"], [1, "assistant", "Wrote README.md"]]);
  expect(mainCalls[0]!.options).toMatchObject({ cwd: "/a", additionalDirectories: ["/b"], permissionMode: "acceptEdits" });
});

test("deny sends a neutral message with the user's note", async () => {
  let denied: unknown;
  const rt = runtime(async function* ({ options }) {
    denied = await ask(options, "Bash", { command: "rm -rf x" });
    yield ok("ok");
  });
  const conv = await rt.create(conv0);
  await until(() => rt.pending(conv.id).length === 1);
  rt.answer(rt.pending(conv.id)[0]!.id, { allow: false, message: "use git rm" });
  await until(() => getConversation(db, conv.id)!.state === "done");
  expect(denied).toEqual({ behavior: "deny", message: "The user denied this request in tandem. Their note: use git rm" });
});

test("interrupt while a permission is pending goes idle without a done beep", async () => {
  const rt = runtime(async function* ({ options, aborted }) {
    const signal = new AbortController();
    aborted.then(() => signal.abort());
    await Promise.race([ask(options, "Edit", { file_path: "/a/x" }, signal.signal), aborted]);
    yield { type: "user", message: { content: [{ type: "text", text: "[Request interrupted by user for tool use]" }] } };
    yield stopped;
  });
  const conv = await rt.create(conv0);
  await until(() => rt.pending(conv.id).length === 1);
  await rt.interrupt(conv.id);
  await until(() => getConversation(db, conv.id)!.state === "idle");
  expect(rt.pending(conv.id)).toEqual([]);
  expect(events.some((e) => e.type === "permission.resolved")).toBe(true);
  expect(notifies()).toEqual(["needs-you"]);
  expect(listMessages(db, conv.id).at(-1)!.text).toBe("Interrupted by user");
});

test("a failed turn is an error with a system message", async () => {
  const rt = runtime(async function* () { yield failed; });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "error");
  expect(listMessages(db, conv.id).at(-1)).toMatchObject({ role: "system", text: "Turn failed (error_during_execution): overloaded" });
  expect(notifies()).toEqual([]);
});

test("cost and tokens add up per turn from the session's running totals", async () => {
  const totals = [{ total_cost_usd: 0.1, usage: { input_tokens: 100, output_tokens: 50 } }, { total_cost_usd: 0.25, usage: { input_tokens: 300, output_tokens: 100 } }];
  let n = 0;
  const rt = runtime(async function* () { yield { ...ok("done"), ...totals[n++] }; });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.tokens === 150);
  await rt.send(conv.id, "again");
  await until(() => getConversation(db, conv.id)!.tokens === 400);
  expect(getConversation(db, conv.id)!.costUsd).toBeCloseTo(0.25);
});

test("the model titles once; later turns and renames keep the title", async () => {
  const rt = runtime(async function* () { yield ok("ok"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.title === "Add README");
  title = { title: "Something else", summary: "Second turn." };
  await rt.send(conv.id, "again");
  await until(() => getConversation(db, conv.id)!.summary === "Second turn.");
  expect(getConversation(db, conv.id)!.title).toBe("Add README");
});

test("a turn worth it adds a line, one that is not adds nothing, a fork takes only its turns' lines", async () => {
  const rt = runtime(async function* () { yield say("Done."); yield ok("Done."); });
  const step = (turn: number) => ({ turn, text: `Did thing ${turn}` });
  title = { title: "T", summary: "one", steps: [step(1)] };
  const conv = await rt.create(conv0);
  const turn = async (summary: string, steps: unknown) => {
    title = { title: "T", summary, steps };
    await rt.send(conv.id, "next");
    await until(() => getConversation(db, conv.id)!.summary === summary);
    return getConversation(db, conv.id)!.steps;
  };
  await until(() => getConversation(db, conv.id)!.summary === "one");
  expect(await turn("two", [])).toEqual([step(1)]);
  expect(await turn("three", "nonsense")).toEqual([step(1)]);
  expect(await turn("four", [step(4)])).toEqual([step(1), step(4)]);
  expect((await rt.fork(conv.id, undefined, 2)).steps).toEqual([step(1)]);
  title = null; // the helper fails: the summary falls back to the reply, the lines stay
  await rt.send(conv.id, "next");
  await until(() => getConversation(db, conv.id)!.summary === "Done.");
  expect(getConversation(db, conv.id)!.steps).toEqual([step(1), step(4)]);
});

test("title query failure falls back to the last reply as summary", async () => {
  title = null;
  const rt = runtime(async function* () { yield say("All set."); yield ok("All set."); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.summary === "All set.");
  expect(getConversation(db, conv.id)!.title).toBe("add a README");
});

test("reopen resumes the old session when its transcript exists", async () => {
  const rt = runtime(async function* () { yield ok("ok"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "done");
  await rt.close(conv.id);
  expect(getConversation(db, conv.id)).toMatchObject({ status: "closed" });
  rt.reopen(conv.id);
  await rt.send(conv.id, "again");
  await until(() => mainCalls[1]?.prompts.length === 1);
  expect(mainCalls[1]!.options.resume).toBe("sess-1");
  expect(mainCalls[1]!.prompts).toEqual(["again"]);
});

test("close calls afterClose with the closed conversation, and a failing hook does not fail close", async () => {
  const seen: string[] = [];
  const rt = runtime(async function* () { yield ok("ok"); }, {
    afterClose: async (c) => { seen.push(c.status); throw new Error("boom"); },
  });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "done");
  expect((await rt.close(conv.id)).status).toBe("closed");
  await until(() => seen.length === 1);
  expect(seen).toEqual(["closed"]);
});

test("reopen without a transcript starts fresh with a context preamble", async () => {
  const rt = runtime(async function* () { yield say("README written"); yield ok("ok"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.summary !== "");
  await rt.close(conv.id);
  rt.reopen(conv.id);
  transcriptExists = false;
  await rt.send(conv.id, "now add a licence");
  await until(() => mainCalls[1]?.prompts.length === 1);
  expect(mainCalls[1]!.options.resume).toBeUndefined();
  expect(mainCalls[1]!.prompts[0]).toContain("Summary: Wrote a README in b.");
  expect(mainCalls[1]!.prompts[0]).toContain("assistant: README written");
  expect(mainCalls[1]!.prompts[0]).toEndWith("---\n\nnow add a licence");
  expect(listMessages(db, conv.id).findLast((m) => m.role === "user")).toMatchObject({ turn: 2, text: "now add a licence" });
});

test("fork at an earlier turn copies only that history and cuts the transcript at its last entry", async () => {
  let n = 0;
  const rt = runtime(async function* ({ text }) { yield { ...say(`re ${text}`), uuid: `u${++n}` }; yield ok("ok"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "done");
  await rt.send(conv.id, "second");
  await until(() => mainCalls[0]!.prompts.length === 2 && getConversation(db, conv.id)!.state === "done");
  const latest = await rt.fork(conv.id);
  const early = await rt.fork(conv.id, "branch", 1);
  await until(() => mainCalls[1]?.prompts.length === 1);
  expect(mainCalls[1]!.options).toMatchObject({ resume: "sess-1", forkSession: true, resumeSessionAt: "u1" });
  expect(listMessages(db, early.id).slice(0, 3).map((m) => [m.turn, m.text])).toEqual([[1, "add a README"], [1, "re add a README"], [2, "branch"]]);
  expect(listMessages(db, latest.id)).toHaveLength(4);
  await rt.send(latest.id, "go on");
  await until(() => mainCalls[2]?.prompts.length === 1);
  expect(mainCalls[2]!.options).toMatchObject({ forkSession: true });
  expect(mainCalls[2]!.options.resumeSessionAt).toBeUndefined();
});

test("forks are numbered per original, stay with its group, and never land on a card", async () => {
  const rt = runtime(async function* ({ text }) { yield say(`re ${text}`); yield ok("ok"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "done");
  const name = getConversation(db, conv.id)!.title;
  db.run("INSERT INTO features (id, panel_id, name, created_at) VALUES ('g1', 'p1', 'G', 0)");
  updateConversation(db, conv.id, { featureId: "g1" });
  const one = await rt.fork(conv.id), two = await rt.fork(conv.id), three = await rt.fork(one.id);
  expect([one, two, three].map((c) => c.title)).toEqual([1, 2, 3].map((n) => `Fork ${n} of ${name}`)); // a fork of a fork counts with them
  expect([one.forkedFrom, three.forkedFrom, one.featureId]).toEqual([conv.id, one.id, "g1"]);
  expect(new Set([conv, one, two, three].map((c) => `${c.x},${c.y}`)).size).toBe(4);
});

test("server start turns live conversations idle with a note", () => {
  const c = insertConversation(db, { panelId: "p1", agent: "claude", agentSessionId: "s", title: "t", summary: "", state: "needs-you", status: "open", folderIds: ["fa"], x: 0, y: 0, isApp: false, closedAt: null });
  runtime(async function* () {});
  expect(getConversation(db, c.id)!.state).toBe("idle");
  expect(listMessages(db, c.id).map((m) => m.text)).toEqual(["Stopped by app restart"]);
});

test("a send while Claude works joins the current turn: same number, no second beforeTurn", async () => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  const turns: number[] = [];
  const rt = runtime(async function* ({ text }) {
    if (text === "add a README") await gate; // first turn still running when the second prompt arrives
    yield ok(`did: ${text}`);
  }, { beforeTurn: async (_c, t) => void turns.push(t) });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "running");
  await rt.send(conv.id, "also add a LICENSE");
  release();
  await until(() => getConversation(db, conv.id)!.state === "done");
  expect(turns).toEqual([1]);
  expect(listMessages(db, conv.id).filter((m) => m.role === "user").map((m) => m.turn)).toEqual([1, 1]);
});

test("send with no connected folders left is refused before any state change", async () => {
  const rt = runtime(async function* () { yield ok("x"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "done");
  db.run("DELETE FROM conversation_folders WHERE conv_id = ?", [conv.id]);
  await rt.close(conv.id);
  await rt.reopen(conv.id);
  await expect(rt.send(conv.id, "again")).rejects.toThrow("no connected folders");
  expect(getConversation(db, conv.id)!.state).not.toBe("running");
});

test("images go to the agent as image blocks; tandem keeps only the uuid and reads them back", async () => {
  const rt = runtime(async function* () { yield ok("done"); });
  const conv = await rt.create(conv0);
  await until(() => getConversation(db, conv.id)!.state === "done");
  await rt.send(conv.id, "what is this", [{ mediaType: "image/png", data: "AAA" }]);
  await until(() => mainCalls[0]!.prompts.length === 2);
  expect(mainCalls[0]!.prompts[1]).toEqual([{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAA" } }, { type: "text", text: "what is this" }] as never);
  const stored = listMessages(db, conv.id).filter((m) => m.role === "user").at(-1)!;
  expect(JSON.stringify(stored.raw)).not.toContain("AAA");
  const uuid = (stored.raw as { uuid: string }).uuid;
  expect(await rt.image(conv.id, uuid, 0)).toEqual({ mediaType: "image/png", bytes: Buffer.from([1]) });
  expect(rt.image(conv.id, crypto.randomUUID(), 0)).rejects.toThrow("no such message"); // other conversations' uuids are refused
});

test("Remote Control: on starts a session and keeps its link, off drops it; other agents refuse", async () => {
  const rt = runtime(async function* () { yield ok("hi"); });
  const conv = insertConversation(db, { panelId: "p1", agent: "claude", agentSessionId: null, title: "t", summary: "", state: "done", status: "open", folderIds: ["fa"], x: 0, y: 0, isApp: false, closedAt: null });
  await rt.setRemote(conv.id, true);
  await until(() => getConversation(db, conv.id)!.remoteUrl === "https://claude.ai/code/session_x");
  expect(mainCalls.length).toBe(1);
  expect(getConversation(db, conv.id)!.remote).toBe(true);
  await rt.setRemote(conv.id, false);
  expect(remoteCalls).toEqual([true, false]);
  expect(getConversation(db, conv.id)).toMatchObject({ remote: false, remoteUrl: null });
  const codex = insertConversation(db, { panelId: "p1", agent: "codex", agentSessionId: null, title: "c", summary: "", state: "idle", status: "open", folderIds: ["fa"], x: 0, y: 0, isApp: false, closedAt: null });
  await expect(rt.setRemote(codex.id, true)).rejects.toThrow(/only available for Claude Code/);
});

test("a prompt typed on the phone runs as a new turn: running, then done", async () => {
  const rt = runtime(async function* () {
    yield ok("first");
    yield { type: "user", message: { role: "user", content: "from my phone" } };
    yield say("hello phone");
    yield ok("hello phone");
  });
  const conv = await rt.create(conv0);
  await until(() => listMessages(db, conv.id).some((m) => m.text === "hello phone") && getConversation(db, conv.id)!.state === "done");
  const phone = listMessages(db, conv.id).find((m) => m.text === "from my phone")!;
  expect(phone).toMatchObject({ role: "user", turn: 2 });
  expect(states()).toEqual(["idle>running", "running>done", "done>running", "running>done"]);
});

test("thinking summaries are asked for only where the model can give them", async () => {
  const { summarizesThinking } = await import("./runtime");
  for (const m of [null, "opus", "sonnet[1m]", "claude-opus-5-6", "claude-sonnet-4-6", "claude-haiku-5-5"]) expect(summarizesThinking(m)).toBe(true);
  for (const m of ["claude-3-5-haiku-20241022", "claude-sonnet-4-5", "gpt-5", "glm-4.6"]) expect(summarizesThinking(m)).toBe(false);
});
