// Q3 + Q4a + Q5: one long-lived query fed by an AsyncIterable inbox, includePartialMessages on.
// Turn 1 normal, turn 2 interrupted mid-stream, turn 3 checks memory. Run: bun spikes/agent/2-streaming.ts
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { brief, cleanEnv, MODEL, save, tempFolder } from "./lib";

/** Minimal push-based AsyncIterable of user messages. */
function inbox() {
  const queue: SDKUserMessage[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  return {
    push(text: string) {
      queue.push({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
      wake?.();
    },
    close() { closed = true; wake?.(); },
    async *[Symbol.asyncIterator]() {
      while (true) {
        while (queue.length) yield queue.shift()!;
        if (closed) return;
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
    },
  };
}

const box = inbox();
const q = query({
  prompt: box,
  options: {
    model: MODEL,
    cwd: tempFolder("stream", {}),
    includePartialMessages: true,
    settingSources: [],
    env: cleanEnv(),
    systemPrompt: { type: "preset", preset: "claude_code" },
  },
});

const turns = ["Reply with exactly: hello one", "Write the numbers from 1 to 300 as words, comma separated. No tools.", "What was the first thing I asked you? One line."];
const msgs: any[] = [];
let turn = 0;
let deltas = 0;
let interruptAt = 0;
const t0 = Date.now();
box.push(turns[0]!);
for await (const m of q) {
  msgs.push({ turn, at: Date.now() - t0, m });
  if (m.type !== "stream_event") console.log(`[t${turn} +${Date.now() - t0}ms] ${brief(m)}`);
  if (m.type === "stream_event" && turn === 1 && m.event.type === "content_block_delta" && m.event.delta.type === "text_delta" && ++deltas === 5) {
    interruptAt = Date.now();
    const receipt = await q.interrupt();
    console.log(`[interrupt] receipt=${JSON.stringify(receipt)} took ${Date.now() - interruptAt}ms`);
  }
  if (m.type === "result") {
    if (turn === 1) console.log(`[interrupt] result arrived ${Date.now() - interruptAt}ms after interrupt()`);
    if (++turn < turns.length) box.push(turns[turn]!);
    else box.close();
  }
}
console.log(`query ended +${Date.now() - t0}ms`);
save("2-streaming", msgs);
