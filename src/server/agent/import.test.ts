import { expect, test } from "bun:test";
import { parseTranscript } from "./import";

const lines = [
  { type: "queue-operation", operation: "enqueue" },
  { type: "user", cwd: "/repo", uuid: "u1", message: { role: "user", content: "fix the login bug" } },
  { type: "assistant", uuid: "a1", message: { id: "m1", role: "assistant", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/repo/a.ts" } }] } },
  { type: "user", uuid: "u2", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "code" }] } },
  { type: "user", uuid: "u3", isMeta: true, message: { role: "user", content: "<system-reminder>skill body</system-reminder>" } },
  { type: "user", uuid: "u4", message: { role: "user", content: "<command-name>/clear</command-name>" } },
  { type: "assistant", uuid: "a2", isSidechain: true, message: { id: "m2", role: "assistant", content: [{ type: "text", text: "subagent" }] } },
  { type: "user", uuid: "u5", message: { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } }, { type: "text", text: "and this" }] } },
  { type: "ai-title", aiTitle: "Fix login bug" },
].map((l) => JSON.stringify(l)).join("\n") + "\n{cut off";

test("a transcript becomes turns of messages, without side chains, meta lines or command echoes", () => {
  const t = parseTranscript(lines);
  expect(t.cwd).toBe("/repo");
  expect(t.title).toBe("Fix login bug");
  expect(t.messages.map((m) => [m.turn, m.role, m.text])).toEqual([
    [1, "user", "fix the login bug"], [1, "tool", "Read /repo/a.ts"], [1, "tool", "code"], [2, "user", "and this"],
  ]);
});

test("images are kept as transcript references, not base64", () => {
  const raw = parseTranscript(lines).messages.at(-1)!.raw as { message: { content: { source: unknown }[] } };
  expect(raw.message.content[0]!.source).toEqual({ type: "transcript", media_type: "image/png" });
});

test("without an ai title the first prompt names it", () => {
  expect(parseTranscript(lines.replace(/.*ai-title.*\n/, "")).title).toBe("fix the login bug");
});
