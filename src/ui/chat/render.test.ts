import { expect, test } from "bun:test";
import type { Message } from "@shared/types";
import { numberedLines, runSummary, sameItems, shortPath, toolSummary, toolWords, toTurns, wants } from "./render";

let seq = 0;
const msg = (turn: number, role: Message["role"], text: string, raw: unknown = null): Message =>
  ({ id: `m${++seq}`, convId: "c", turn, role, text, raw, ts: seq });
const assistant = (uuid: string, content: unknown[]) => ({ type: "assistant", uuid, message: { content } });
const user = (uuid: string, content: unknown[], extra = {}) => ({ type: "user", uuid, message: { content }, ...extra });

test("groups messages by turn, our own user prompt first", () => {
  const turns = toTurns([msg(1, "user", "fix it"), msg(1, "assistant", "done"), msg(2, "user", "thanks")]);
  expect(turns.map((t) => [t.turn, t.items.map((i) => i.kind)])).toEqual([[1, ["user", "text"]], [2, ["user"]]]);
});

test("one raw SDK message stored as several messages is drawn once", () => {
  const raw = assistant("u1", [{ type: "text", text: "Looking" }, { type: "tool_use", id: "t1", name: "Read", input: { file_path: "/a" } }]);
  const [turn] = toTurns([msg(1, "assistant", "Looking", raw), msg(1, "tool", "Read /a", raw)]);
  expect(turn!.items.map((i) => i.kind)).toEqual(["text", "tool"]);
});

test("a tool result attaches to its call, keeping the error flag", () => {
  const [turn] = toTurns([
    msg(1, "tool", "Bash ls", assistant("u1", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }])),
    msg(1, "tool", "error: nope", user("u2", [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "nope" }], is_error: true }])),
  ]);
  expect(turn!.items).toEqual([{ kind: "tool", id: "t1", name: "Bash", input: { command: "ls" }, result: { text: "nope", isError: true } }]);
});

test("thinking blocks and synthetic user messages are skipped", () => {
  const [turn] = toTurns([
    msg(1, "assistant", "", assistant("u1", [{ type: "thinking", thinking: "" }])),
    msg(1, "user", "skill body", user("u2", [{ type: "text", text: "skill body" }], { isSynthetic: true })),
  ]);
  expect(turn!.items).toEqual([]);
});

test("an interrupt note becomes a notice", () => {
  const [turn] = toTurns([msg(1, "system", "You stopped this turn", user("u1", [{ type: "text", text: "[Request interrupted by user]" }]))]);
  expect(turn!.items).toEqual([{ kind: "notice", id: "u1:0", text: "You stopped this turn" }]);
});

test("tool text without a raw SDK message falls back to a plain row", () => {
  const [turn] = toTurns([msg(1, "tool", "Grep TODO")]);
  expect(turn!.items[0]).toMatchObject({ kind: "tool", name: "Grep", input: { description: "TODO" } });
});

const folders = [{ path: "/code/billing", name: "billing" }];

test("shortPath is relative to the folder it lives in, never a prefix lookalike", () => {
  expect(shortPath("/code/billing/src/a.ts", folders)).toBe("billing/src/a.ts");
  expect(shortPath("/code/billing-ui/a.ts", folders)).toBe("/code/billing-ui/a.ts");
});

test("Edit counts added and removed lines", () => {
  expect(toolSummary("Edit", { file_path: "/code/billing/a.ts", old_string: "a", new_string: "b\nc" }, folders))
    .toEqual({ arg: "billing/a.ts", added: 2, removed: 1 });
});

test("Bash shows the first line of the command; unknown tools show their first string", () => {
  expect(toolSummary("Bash", { command: "npm test\n&& echo" }).arg).toBe("npm test");
  expect(toolSummary("mcp__x__search", { limit: 3, q: "invoices" }).arg).toBe("invoices");
});

test("a tool reads in plain words for every agent, and an unknown one keeps its name", () => {
  expect(["Bash", "execute", "edit", "mcp__db__query"].map((n) => toolWords(n).ask)).toEqual(["Run this command?", "Run this command?", "Edit this file?", "Use db: query?"]);
});

test("a waiting card says what the agent wants, whoever the agent is", () => {
  expect(wants({ toolName: "Bash", input: { command: "npm test\n&& echo" } })).toEqual({ text: "Wants to run", code: "npm test" });
  expect(wants({ toolName: "execute", input: { command: ["git", "push"], description: "Push" } })).toEqual({ text: "Wants to run", code: "git push" });
  expect(wants({ toolName: "AskUserQuestion", input: { questions: [{ question: "Which region?" }] } })).toEqual({ text: "Which region?" });
  expect(wants({ toolName: "ExitPlanMode", input: { plan: "…" } }).text).toBe("Has a plan for you to approve");
});

test("images the user attached point at the agent's transcript, before their text", () => {
  const image = { type: "image", source: { type: "transcript", media_type: "image/png" } };
  const raw = user("u1", [image, image, { type: "text", text: "what is this" }]);
  const [turn] = toTurns([msg(1, "user", "what is this", raw)]);
  expect(turn!.items.map((i) => (i.kind === "image" ? i.src : i.kind))).toEqual(["/api/conversations/c/images/u1/0", "/api/conversations/c/images/u1/1", "user"]);
});

test("a folded run of tool calls says what was done, for Claude's names and every other agent's kinds", () => {
  expect(runSummary(["Read", "Read", "Bash", "Edit", "MultiEdit", "Grep", "mcp__x__y"])).toBe("Read 2 files · ran 1 command · edited 2 files · searched 1 time · 1 other");
  expect(runSummary(["execute", "read", "execute", "think"])).toBe("Ran 2 commands · read 1 file · 1 other");
  expect(runSummary(["Task"])).toBe("1 other");
});

test("thinking folds into the tool run as a Thinking row; an empty one is not drawn", () => {
  const raw = (content: unknown[], uuid: string) => ({ id: uuid, convId: "c", turn: 1, role: "tool" as const, text: "", ts: 0, raw: { type: "assistant", uuid, message: { content } } });
  const [turn] = toTurns([raw([{ type: "thinking", thinking: "Check the tests." }], "a"), raw([{ type: "thinking", thinking: "" }], "b")]);
  expect(turn!.items).toEqual([{ kind: "tool", id: "a:0", name: "Thinking", input: {}, result: { text: "Check the tests.", isError: false } }]);
  expect(runSummary(["Thinking", "Read", "Read"])).toBe("Thought · read 2 files");
});

test("Read output becomes code with its first line number; anything else is left alone", () => {
  expect(numberedLines("    12→const a = 1;\n    13→const b = 2;\n")).toEqual({ start: 12, code: "const a = 1;\nconst b = 2;" });
  expect(numberedLines("1\tx\n2\ty")).toEqual({ start: 1, code: "x\ny" });
  expect(numberedLines("no numbers here")).toBeNull();
  expect(numberedLines("1→a\n5→b")).toBeNull(); // not consecutive: not a file excerpt
});

test("an image in a tool result is a server path; the words around it stay text", () => {
  const shot = { type: "image", source: { type: "file", media_type: "image/png", name: "ab.png" } };
  const [turn] = toTurns([
    msg(1, "tool", "shot", assistant("u1", [{ type: "tool_use", id: "t1", name: "Shot", input: {} }])),
    msg(1, "tool", "", user("u2", [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "saved" }, shot] }])),
  ]);
  expect(turn!.items[0]).toMatchObject({ result: { text: "saved", isError: false, images: ["/api/images/ab.png"] } });
});

test("a turn draws again only when an item is added or a call gets its result", () => {
  const call = msg(1, "tool", "Bash ls", assistant("u1", [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }]));
  const done = msg(1, "tool", "", user("u2", [{ type: "tool_result", tool_use_id: "t1", content: "" }]));
  const items = (...m: Message[]) => toTurns(m)[0]!.items;
  expect(sameItems(items(call), items(call))).toBe(true);
  expect(sameItems(items(call), items(call, done))).toBe(false); // even an empty result: the spinner must stop
  expect(sameItems(items(call), items(call, msg(1, "assistant", "hi")))).toBe(false);
});
