import { expect, test } from "bun:test";
import type { Message } from "@shared/types";
import { runSummary, shortPath, toolSummary, toTurns } from "./render";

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
  const [turn] = toTurns([msg(1, "system", "Interrupted by user", user("u1", [{ type: "text", text: "[Request interrupted by user]" }]))]);
  expect(turn!.items).toEqual([{ kind: "notice", id: "u1:0", text: "Interrupted by you" }]);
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
