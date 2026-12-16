// Q2 follow-ups: (1) AskUserQuestion arrives through canUseTool and is answered via updatedInput.answers;
// (2) the user hits Stop while a permission is pending. Run: bun spikes/agent/6-pending.ts
import { query, type CanUseTool, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { brief, cleanEnv, MODEL, save, tempFolder } from "./lib";

const asks: any[] = [];
const canUseTool: CanUseTool = (toolName, input, { signal, ...opts }) => {
  asks.push({ toolName, input, opts });
  console.log(`[canUseTool] ${toolName}`);
  if (toolName === "AskUserQuestion") {
    const qs = input.questions as { question: string; options: { label: string }[] }[];
    const answers = Object.fromEntries(qs.map((q) => [q.question, q.options.at(-1)!.label]));
    return Promise.resolve({ behavior: "allow", updatedInput: { ...input, answers } });
  }
  // never answered: a human who walked away. Only the abort signal ends it.
  return new Promise((_, reject) =>
    signal.addEventListener("abort", () => {
      console.log("[canUseTool] signal aborted while pending");
      asks.at(-1).abortedWhilePending = true;
      reject(new Error("aborted"));
    }),
  );
};

let push!: (m: SDKUserMessage) => void;
async function* prompts() {
  for (const text of [
    "Use the AskUserQuestion tool once to ask which colour I prefer, options red and blue. Then reply with my choice in one word.",
    "Create the file note.txt containing hi, using the Write tool.",
  ]) {
    yield { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null } as SDKUserMessage;
    await new Promise<void>((r) => (push = () => r()));
  }
}

const q = query({ prompt: prompts(), options: { model: MODEL, cwd: tempFolder("pending", {}), canUseTool, settingSources: [], env: cleanEnv() } });
const msgs: any[] = [];
let results = 0;
for await (const m of q) {
  msgs.push(m);
  console.log(brief(m));
  if (m.type === "assistant" && m.message.content.some((b) => b.type === "tool_use" && b.name === "Write"))
    setTimeout(async () => console.log(`[interrupt] -> ${JSON.stringify(await q.interrupt())}`), 2000);
  if (m.type === "result" && ++results === 2) break; // ends the query (closes the CLI)
  if (m.type === "result") push(m as any);
}
save("6-pending", { asks, messages: msgs });
