// The work-log text of a timeline entry: one cheap Haiku one-shot, like the card title (agent/title.ts).
import { tmpdir } from "node:os";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Message } from "@shared/types";
import { cleanEnv, realSdk, type AgentSdk } from "../agent/sdk";

export type WorkLog = { title: string; paragraph: string };
/** Writes the entry text from the messages of the logged stretch of work. Throws on failure. */
export type WorkLogWriter = (messages: Message[], commitSubjects: string[]) => Promise<WorkLog>;

const zWorkLog = z.object({ title: z.string().min(1).max(120), paragraph: z.string().min(1).max(2000) });

const options: Options = {
  model: "haiku",
  tools: [],
  settingSources: [],
  maxTurns: 2, // structured output may take a retry turn
  persistSession: false, // no transcript in ~/.claude/projects
  cwd: tmpdir(),
  env: cleanEnv(),
  systemPrompt: "You write an engineer's work log from a coding-agent conversation. Past tense, concrete, factual. No fluff, no markdown. " +
    "Describe only the conversation you are given; your own working directory and environment are unrelated to it.",
  outputFormat: {
    type: "json_schema",
    schema: { type: "object", properties: { title: { type: "string" }, paragraph: { type: "string" } }, required: ["title", "paragraph"], additionalProperties: false },
  },
};

export function workLogWriter(sdk: AgentSdk = realSdk): WorkLogWriter {
  return async (messages, commitSubjects) => {
    const transcript = messages.filter((m) => m.role === "user" || m.role === "assistant").map((m) => `${m.role}: ${m.text}`).join("\n");
    // shortcut: keeps the last 8000 chars, fine for one stretch of work; summarise in chunks if long sessions log badly
    const prompt = [
      `Conversation:\n${transcript.slice(-8000)}`,
      commitSubjects.length ? `Commits made meanwhile:\n${commitSubjects.map((s) => `- ${s}`).join("\n")}` : "",
      "Write a work-log entry: a title like a good commit subject (max 8 words), and one paragraph of 2-4 sentences saying what was done and why, naming the files, systems and numbers involved.",
    ].filter(Boolean).join("\n\n");
    let output: unknown;
    for await (const m of sdk.query({ prompt, options })) {
      if (m.type === "result") output = m.subtype === "success" ? m.structured_output : undefined;
    }
    return zWorkLog.parse(output);
  };
}
