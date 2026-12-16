// The cheap Haiku one-shot that reads a conversation and says how to run the app it built.
import { tmpdir } from "node:os";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import type { Message } from "@shared/types";
import { cleanEnv, type AgentSdk } from "../agent/sdk";

const options: Options = {
  model: "haiku",
  tools: [],
  settingSources: [],
  maxTurns: 2, // structured output may take a retry turn
  persistSession: false, // no transcript in ~/.claude/projects
  cwd: tmpdir(),
  env: cleanEnv(),
  systemPrompt: "You read coding-agent conversations and extract how to run the internal web app they built or used. Be exact; never invent commands.",
  outputFormat: {
    type: "json_schema",
    schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "short human name of the app" },
        cwd: { type: "string", description: "absolute directory to run the command in" },
        run: { type: "string", description: "shell command that starts the app, e.g. bun run dev" },
        url: { type: ["string", "null"], description: "http URL the app serves, if known" },
        port: { type: ["integer", "null"], description: "TCP port the app listens on, if known" },
      },
      required: ["name", "cwd", "run", "url", "port"],
      additionalProperties: false,
    },
  },
};

/** Raw (unvalidated) manifest from Haiku, or undefined if the query failed. Validate with checkManifest. */
export async function extractManifest(sdk: AgentSdk, messages: Message[], folders: string[]): Promise<unknown> {
  const transcript = messages.filter((m) => m.role !== "system").map((m) => `${m.role}: ${m.text}`).join("\n");
  // shortcut: last 12000 chars only; run commands are usually near the end, summarise older turns if extraction misses them
  const prompt = [
    `Folders of this conversation (cwd must be one of them or inside one):\n${folders.join("\n")}`,
    `Conversation:\n${transcript.slice(-12_000)}`,
    "Which app does this conversation run? Give its name, cwd, run command, url and port.",
  ].join("\n\n");
  let output: unknown;
  for await (const m of sdk.query({ prompt, options })) {
    if (m.type === "result") output = m.subtype === "success" ? m.structured_output : undefined;
  }
  return output;
}
