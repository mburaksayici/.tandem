// Card text: a quick title from the prompt, a Haiku side query for title + summary, and the context
// preamble for a conversation whose Claude Code session is gone.
import { tmpdir } from "node:os";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Conversation, Message } from "@shared/types";
import { cleanEnv, type AgentSdk } from "./sdk";

/** Whitespace collapsed, cut to `max` characters with an ellipsis. */
export const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const zTitle = z.object({ title: z.string().min(1).max(120), summary: z.string().max(1000) });

const titleOptions: Options = {
  model: "haiku",
  tools: [],
  settingSources: [],
  maxTurns: 2, // structured output may take a retry turn
  persistSession: false, // no transcript in ~/.claude/projects
  cwd: tmpdir(),
  systemPrompt: "You title and summarise coding-agent conversations. Be factual and terse.",
  outputFormat: {
    type: "json_schema",
    schema: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"], additionalProperties: false },
  },
};

const transcriptOf = (messages: Message[]) =>
  messages.filter((m) => m.role === "user" || m.role === "assistant").map((m) => `${m.role}: ${m.text}`).join("\n");

/** One cheap one-shot query. Throws if it fails or returns something off-schema. */
export async function generateTitle(sdk: AgentSdk, messages: Message[], env = cleanEnv()): Promise<{ title: string; summary: string }> {
  // shortcut: keeps the last 6000 chars only, fine for a card; summarise older turns if titles drift
  const prompt = `Conversation:\n${transcriptOf(messages).slice(-6000)}\n\nGive a title (max 6 words) and a summary of at most 2 sentences.`;
  let output: unknown;
  for await (const m of sdk.query({ prompt, options: { ...titleOptions, env } })) {
    if (m.type === "result") output = m.subtype === "success" ? m.structured_output : undefined;
  }
  return zTitle.parse(output);
}

/** Fallback card summary: the last thing the agent said. */
export const lastAssistantText = (messages: Message[]) => messages.findLast((m) => m.role === "assistant")?.text ?? "";

/** Prepended to the first prompt of a fresh session that continues an old conversation. */
export function contextPreamble(conv: Conversation, earlier: Message[]): string {
  const recent = earlier.filter((m) => m.role === "user" || m.role === "assistant").slice(-8);
  return [
    "Context: this continues an earlier conversation whose Claude Code session is no longer available.",
    `Title: ${conv.title}`,
    conv.summary && `Summary: ${conv.summary}`,
    "Last messages:",
    ...recent.map((m) => `${m.role}: ${clip(m.text, 1000)}`),
    "---",
  ].filter((l) => l !== "").join("\n");
}
