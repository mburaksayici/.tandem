import { expect, test } from "bun:test";
import { openDb } from "../store/db";
import { ask, askHelper, getHelper, helper } from "./helper";
import type { AgentSdk } from "./sdk";

/** A fake SDK that records what it was asked and answers with one result message. */
const fake = (result: object) => {
  const seen: { prompt: unknown; options: Record<string, unknown> }[] = [];
  const sdk = { query: ({ prompt, options }: { prompt: unknown; options: Record<string, unknown> }) => { seen.push({ prompt, options }); return (async function* () { yield { type: "result", ...result }; })(); } } as unknown as AgentSdk;
  return { sdk, seen };
};

test("Claude jobs get the schema as structured output, Haiku unless told otherwise", async () => {
  const { sdk, seen } = fake({ subtype: "success", structured_output: { ok: 1 } });
  expect(await ask(sdk, "claude", { prompt: "hi", schema: { type: "object" } })).toEqual({ ok: 1 });
  expect(seen[0]!.options).toMatchObject({ model: "haiku", outputFormat: { type: "json_schema", schema: { type: "object" } } });
  await ask(sdk, "claude", { prompt: "hi", schema: {}, model: null });
  expect("model" in seen[1]!.options).toBe(false);
});

test("ACP jobs carry the schema in the prompt and parse JSON out of the reply", async () => {
  const { sdk, seen } = fake({ subtype: "success", result: 'Here:\n```json\n{"title":"x"}\n```' });
  expect(await ask(sdk, "codex", { prompt: "name it", schema: { type: "object", required: ["title"] }, system: "be terse" })).toEqual({ title: "x" });
  let sent = "";
  for await (const m of seen[0]!.prompt as AsyncIterable<{ message: { content: string } }>) sent = m.message.content;
  expect(sent).toContain("be terse");
  expect(sent).toContain('"required":["title"]');
  await expect(ask(fake({ subtype: "error" }).sdk, "gemini", { prompt: "x", schema: {} })).rejects.toThrow("gemini gave no answer");
});

test("the helper agent is stored on the server and askHelper runs on it", async () => {
  const db = openDb(":memory:");
  expect(getHelper(db)).toBe("claude");
  const set = helper({ db, dataDir: "/tmp", emit: () => {} }).find((r) => r.key === "POST /api/helper")!;
  await set.handler({ params: {}, body: { agent: "opencode" }, url: new URL("http://x") });
  expect(getHelper(db)).toBe("opencode");
  const asked: string[] = [];
  const { sdk } = fake({ subtype: "success", result: '{"a":1}' });
  expect(await askHelper(db, (k) => { asked.push(k); return sdk; })({ prompt: "x", schema: {} })).toEqual({ a: 1 });
  expect(asked).toEqual(["opencode"]);
});
