// Q6: what settingSources load (plugins, skills, CLAUDE.md, MCP, hooks) and what system/init reports.
// cwd = this repo (has CLAUDE.md + .claude/skills). Run: bun spikes/agent/4-settings.ts
import { query, type Options } from "@anthropic-ai/claude-agent-sdk";
import { join } from "node:path";
import { brief, cleanEnv, MODEL, save } from "./lib";

const repo = join(import.meta.dir, "..", "..");
const base: Options = { model: MODEL, cwd: repo, env: cleanEnv(), systemPrompt: { type: "preset", preset: "claude_code" } };

/** Only the init message: abort before the first model call costs anything. */
async function initOnly(settingSources: Options["settingSources"]) {
  const abortController = new AbortController();
  try {
    for await (const m of query({ prompt: "hi", options: { ...base, abortController, ...(settingSources ? { settingSources } : {}) } }))
      if (m.type === "system" && m.subtype === "init") return abortController.abort(), m;
  } catch (e) {
    if (!abortController.signal.aborted) throw e;
  }
}

const summary = (m: any) => ({
  tools: m.tools.length,
  skills: m.skills,
  plugins: m.plugins.map((p: any) => `${p.name}@${p.version ?? "?"}`),
  plugin_errors: m.plugin_errors,
  slash_commands: m.slash_commands.length,
  mcp_servers: m.mcp_servers,
  agents: m.agents,
  memory_paths: m.memory_paths,
  output_style: m.output_style,
});

const inits: Record<string, any> = {};
for (const [name, src] of [["none", []], ["user", ["user"]], ["user+project", ["user", "project"]], ["omitted", undefined]] as const) {
  inits[name] = await initOnly(src as any);
  console.log(name, JSON.stringify(summary(inits[name])));
}

// one real (cheap) turn: does the model see the project CLAUDE.md and the skills?
const msgs: any[] = [];
for await (const m of query({
  prompt: "Do not use tools. Answer in 3 short lines: 1) the first heading of the project CLAUDE.md you were given, verbatim; 2) how many skills you can see, and three of their names; 3) is a plugin named ponytail active (yes/no)?",
  options: { ...base, settingSources: ["user", "project"], maxTurns: 1 },
})) {
  msgs.push(m);
  console.log(brief(m));
}
console.log(msgs.find((m) => m.type === "result")?.result);
save("4-settings", { inits, turn: msgs });
