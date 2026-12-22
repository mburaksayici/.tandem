// Q8: title + 2-sentence summary from a tiny side query (Haiku, no tools, no settings, not persisted).
// Variant A: plain text JSON. Variant B: outputFormat json_schema. Run: bun spikes/agent/5-title.ts
import { query, type Options } from "@anthropic-ai/claude-agent-sdk";
import { tmpdir } from "node:os";
import { cleanEnv, MODEL, save } from "./lib";
import { toTandemMessages } from "../../src/server/agent/map";

// a real conversation from the Q1 sample, flattened the way AIDE will store it
const sample = await Bun.file(`${import.meta.dir}/../../src/server/agent/fixtures/1-folders-permissions.json`).json();
const transcript = sample.messages.flatMap(toTandemMessages).map((m: any) => `${m.role}: ${m.text}`).join("\n").slice(0, 6000);

const base: Options = {
  model: MODEL,
  cwd: tmpdir(),
  tools: [],
  settingSources: [],
  maxTurns: 1,
  persistSession: false, // no transcript file in ~/.claude/projects
  env: cleanEnv(),
  systemPrompt: "You title and summarise coding-agent conversations. Be factual and terse.",
};
const ask = `Conversation:\n${transcript}\n\nGive a title (max 6 words) and a summary of exactly 2 sentences.`;

async function run(name: string, options: Options, prompt: string) {
  const t0 = Date.now();
  let result: any;
  for await (const m of query({ prompt, options })) if (m.type === "result") result = m;
  const out = { name, wallMs: Date.now() - t0, durationMs: result.duration_ms, costUsd: result.total_cost_usd, subtype: result.subtype, result: result.result, structured: result.structured_output, usage: result.usage };
  console.log(JSON.stringify({ ...out, usage: undefined }));
  return out;
}

const a = await run("plain-json", base, `${ask}\nReply with only JSON: {"title": string, "summary": string}`);
const b = await run("json-schema", {
  ...base,
  maxTurns: 2, // structured output may take a retry turn
  outputFormat: {
    type: "json_schema",
    schema: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"], additionalProperties: false },
  },
}, ask);
save("5-title", { a, b });
