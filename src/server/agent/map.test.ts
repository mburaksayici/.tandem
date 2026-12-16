import { describe, expect, test } from "bun:test";
import { toAideMessages } from "./map";
import folders from "./fixtures/1-folders-permissions.json";
import streaming from "./fixtures/2-streaming.json";
import settings from "./fixtures/4-settings.json";
import pending from "./fixtures/6-pending.json";

const q1 = folders.messages as any[];
const q2 = (streaming as any[]).map((x) => x.m);
const first = (msgs: any[], pred: (m: any) => boolean) => msgs.find(pred)!;

describe("toAideMessages", () => {
  test("assistant text becomes an assistant message", () => {
    const m = first(q2, (m) => m.type === "assistant" && m.message.content[0].type === "text");
    expect(toAideMessages(m)).toEqual([{ role: "assistant", text: "hello one" }]);
  });

  test("tool_use becomes a tool line naming the file", () => {
    const m = first(q1, (m) => m.type === "assistant" && m.message.content[0]?.name === "Edit");
    const [out] = toAideMessages(m);
    expect(out!.role).toBe("tool");
    expect(out!.text).toMatch(/^Edit .*a\.txt$/);
  });

  test("Bash tool_use shows the command", () => {
    const m = first(q1, (m) => m.type === "assistant" && m.message.content[0]?.name === "Bash");
    expect(toAideMessages(m)[0]!.text).toMatch(/^Bash ls /);
  });

  test("tool_result becomes tool text", () => {
    const m = first(q1, (m) => m.type === "user" && m.message.content[0]?.type === "tool_result");
    expect(toAideMessages(m)).toEqual([{ role: "tool", text: "1\talpha\n2\t" }]);
  });

  test("a denied tool call is a tool error carrying the deny message", () => {
    const m = first(q1, (m) => m.type === "user" && m.message.content[0]?.is_error);
    expect(toAideMessages(m)).toEqual([{ role: "tool", text: "error: The user said no shell writes today." }]);
  });

  test("thinking blocks are skipped", () => {
    const m = first(q1, (m) => m.type === "assistant" && m.message.content[0].type === "thinking");
    expect(toAideMessages(m)).toEqual([]);
  });

  test("an interrupt is a system message, and its error result adds nothing", () => {
    const user = first(q2, (m) => m.type === "user");
    const result = first(q2, (m) => m.type === "result" && m.is_error);
    expect(toAideMessages(user)).toEqual([{ role: "system", text: "Interrupted by user" }]);
    expect(toAideMessages(result)).toEqual([]);
  });

  test("Stop while a permission is pending: rejected tool, interrupt note, no failure", () => {
    const [denied, note, result] = (pending.messages as any[]).filter((m) => m.type === "user" || m.type === "result").slice(-3);
    expect(toAideMessages(denied)[0]!.text).toStartWith("error: The user doesn't want to proceed");
    expect(toAideMessages(note)).toEqual([{ role: "system", text: "Interrupted by user" }]);
    expect(result.terminal_reason).toBe("aborted_tools");
    expect(toAideMessages(result)).toEqual([]);
  });

  test("a failed turn becomes a system message", () => {
    const failed = { ...first(q2, (m) => m.type === "result" && m.is_error), terminal_reason: "max_turns", subtype: "error_max_turns", errors: ["hit 1 turn"] };
    expect(toAideMessages(failed)).toEqual([{ role: "system", text: "Turn failed (error_max_turns): hit 1 turn" }]);
  });

  test("a plain user prompt string becomes a user message", () => {
    expect(toAideMessages({ type: "user", message: { role: "user", content: "fix it" }, parent_tool_use_id: null } as any)).toEqual([{ role: "user", text: "fix it" }]);
  });

  test("transient messages map to nothing", () => {
    const transient = [...q2, ...(settings.turn as any[])].filter((m) => ["stream_event", "rate_limit_event", "system"].includes(m.type));
    expect(transient.length).toBeGreaterThan(30);
    for (const m of transient) expect(toAideMessages(m)).toEqual([]);
  });

  test("a successful result adds nothing (its text was already the assistant message)", () => {
    expect(toAideMessages(first(q1, (m) => m.type === "result"))).toEqual([]);
  });
});
