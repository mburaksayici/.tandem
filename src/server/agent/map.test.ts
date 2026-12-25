import { describe, expect, test } from "bun:test";
import { isTypedPrompt, toTandemMessages } from "./map";
import folders from "./fixtures/1-folders-permissions.json";
import streaming from "./fixtures/2-streaming.json";
import settings from "./fixtures/4-settings.json";
import pending from "./fixtures/6-pending.json";

const q1 = folders.messages as any[];
const q2 = (streaming as any[]).map((x) => x.m);
const first = (msgs: any[], pred: (m: any) => boolean) => msgs.find(pred)!;

describe("toTandemMessages", () => {
  test("assistant text becomes an assistant message", () => {
    const m = first(q2, (m) => m.type === "assistant" && m.message.content[0].type === "text");
    expect(toTandemMessages(m)).toEqual([{ role: "assistant", text: "hello one" }]);
  });

  test("tool_use becomes a tool line naming the file", () => {
    const m = first(q1, (m) => m.type === "assistant" && m.message.content[0]?.name === "Edit");
    const [out] = toTandemMessages(m);
    expect(out!.role).toBe("tool");
    expect(out!.text).toMatch(/^Edit .*a\.txt$/);
  });

  test("Bash tool_use shows the command", () => {
    const m = first(q1, (m) => m.type === "assistant" && m.message.content[0]?.name === "Bash");
    expect(toTandemMessages(m)[0]!.text).toMatch(/^Bash ls /);
  });

  test("tool_result becomes tool text", () => {
    const m = first(q1, (m) => m.type === "user" && m.message.content[0]?.type === "tool_result");
    expect(toTandemMessages(m)).toEqual([{ role: "tool", text: "1\talpha\n2\t" }]);
  });

  test("a denied tool call is a tool error carrying the deny message", () => {
    const m = first(q1, (m) => m.type === "user" && m.message.content[0]?.is_error);
    expect(toTandemMessages(m)).toEqual([{ role: "tool", text: "error: The user said no shell writes today." }]);
  });

  test("thinking blocks are skipped", () => {
    const m = first(q1, (m) => m.type === "assistant" && m.message.content[0].type === "thinking");
    expect(toTandemMessages(m)).toEqual([]);
  });

  test("an interrupt is a system message, and its error result adds nothing", () => {
    const user = first(q2, (m) => m.type === "user");
    const result = first(q2, (m) => m.type === "result" && m.is_error);
    expect(toTandemMessages(user)).toEqual([{ role: "system", text: "Interrupted by user" }]);
    expect(toTandemMessages(result)).toEqual([]);
  });

  test("Stop while a permission is pending: rejected tool, interrupt note, no failure", () => {
    const [denied, note, result] = (pending.messages as any[]).filter((m) => m.type === "user" || m.type === "result").slice(-3);
    expect(toTandemMessages(denied)[0]!.text).toStartWith("error: The user doesn't want to proceed");
    expect(toTandemMessages(note)).toEqual([{ role: "system", text: "Interrupted by user" }]);
    expect(result.terminal_reason).toBe("aborted_tools");
    expect(toTandemMessages(result)).toEqual([]);
  });

  test("a failed turn becomes a system message", () => {
    const failed = { ...first(q2, (m) => m.type === "result" && m.is_error), terminal_reason: "max_turns", subtype: "error_max_turns", errors: ["hit 1 turn"] };
    expect(toTandemMessages(failed)).toEqual([{ role: "system", text: "Turn failed (error_max_turns): hit 1 turn" }]);
  });

  test("a plain user prompt string becomes a user message", () => {
    expect(toTandemMessages({ type: "user", message: { role: "user", content: "fix it" }, parent_tool_use_id: null } as any)).toEqual([{ role: "user", text: "fix it" }]);
  });

  test("transient messages map to nothing", () => {
    const transient = [...q2, ...(settings.turn as any[])].filter((m) => ["stream_event", "rate_limit_event", "system"].includes(m.type));
    expect(transient.length).toBeGreaterThan(30);
    for (const m of transient) expect(toTandemMessages(m)).toEqual([]);
  });

  test("a successful result adds nothing (its text was already the assistant message)", () => {
    expect(toTandemMessages(first(q1, (m) => m.type === "result"))).toEqual([]);
  });
});

test("isTypedPrompt: typed text counts; tool results, interrupts and injected text do not", () => {
  const user = (content: unknown, extra = {}) => ({ type: "user", message: { role: "user", content }, ...extra }) as any;
  expect(isTypedPrompt(user("from my phone"))).toBe(true);
  expect(isTypedPrompt(user([{ type: "text", text: "from my phone" }]))).toBe(true);
  expect(isTypedPrompt(user([{ type: "tool_result", tool_use_id: "t", content: "ok" }]))).toBe(false);
  expect(isTypedPrompt(user([{ type: "text", text: "[Request interrupted by user]" }]))).toBe(false);
  expect(isTypedPrompt(user("skill body", { isSynthetic: true }))).toBe(false);
  expect(isTypedPrompt(user("  "))).toBe(false);
  expect(isTypedPrompt({ type: "assistant", message: { content: [] } } as any)).toBe(false);
});

test("a thought with words is kept as a tool row; an omitted one is dropped", () => {
  const m = (thinking: string) => ({ type: "assistant", message: { content: [{ type: "thinking", thinking, signature: "x" }] } }) as unknown as Parameters<typeof toTandemMessages>[0];
  expect(toTandemMessages(m("Look at the tests."))).toEqual([{ role: "tool", text: "Thinking: Look at the tests." }]);
  expect(toTandemMessages(m(""))).toEqual([]);
});
