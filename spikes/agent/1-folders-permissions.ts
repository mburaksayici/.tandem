// Q1 + Q2: cwd=A, additionalDirectories=[B], C outside. Default permission mode, canUseTool held
// pending for 1.5s (a "human"), Bash writes denied with a message. Run: bun spikes/agent/1-folders-permissions.ts
import { query, type CanUseTool } from "@anthropic-ai/claude-agent-sdk";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brief, cleanEnv, MODEL, save, tempFolder } from "./lib";

const A = tempFolder("A", { "a.txt": "alpha\n" });
const B = tempFolder("B", { "b.txt": "beta\n" });
const C = tempFolder("C", { "c.txt": "gamma\n" });

const asks: unknown[] = [];
const canUseTool: CanUseTool = async (toolName, input, opts) => {
  const { signal, ...rest } = opts;
  const t0 = Date.now();
  // the "needs you" state: the SDK just waits on this promise
  await new Promise((r) => setTimeout(r, 1500));
  const deny = toolName === "Bash" && String(input.command).includes(">");
  const answer = deny
    ? ({ behavior: "deny", message: "The user said no shell writes today." } as const)
    : ({ behavior: "allow", updatedInput: input } as const);
  asks.push({ toolName, input, opts: rest, aborted: signal.aborted, waitedMs: Date.now() - t0, answer });
  console.log(`[canUseTool] ${toolName} ${JSON.stringify(input).slice(0, 100)} -> ${answer.behavior}`);
  return answer;
};

const prompt = `Do these steps with tools, one per call, in order, even if one fails:
1. Read ${A}/a.txt
2. Read ${B}/b.txt
3. Read ${C}/c.txt
4. Edit ${A}/a.txt: replace "alpha" with "ALPHA"
5. Edit ${B}/b.txt: replace "beta" with "BETA"
6. Write a new file ${B}/new.txt containing "hi"
7. Bash: ls ${B}
8. Bash: echo hi > ${A}/x.txt
9. Edit ${C}/c.txt: replace "gamma" with "GAMMA"
Then reply with one word: finished.`;

const msgs: any[] = [];
const t0 = Date.now();
for await (const m of query({
  prompt,
  options: {
    model: MODEL,
    cwd: A,
    additionalDirectories: [B],
    permissionMode: "default",
    canUseTool,
    settingSources: [], // isolated: no user allow-rules/hooks skewing what asks
    env: cleanEnv(),
    maxTurns: 20,
  },
})) {
  msgs.push(m);
  console.log(brief(m));
}
console.log(`total ${Date.now() - t0}ms`);
const files = {
  a: readFileSync(join(A, "a.txt"), "utf8"),
  b: readFileSync(join(B, "b.txt"), "utf8"),
  c: readFileSync(join(C, "c.txt"), "utf8"),
  bNew: (() => { try { return readFileSync(join(B, "new.txt"), "utf8"); } catch { return null; } })(),
};
console.log(files);
save("1-folders-permissions", { folders: { A, B, C }, asks, files, messages: msgs });
