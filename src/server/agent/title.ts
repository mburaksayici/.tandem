// Card text: a quick title from the prompt, a helper-agent side query for title + summary, and the context
// preamble for a conversation whose Claude Code session is gone.
import { z } from "zod";
import type { Conversation } from "@shared/types";
import type { Ask } from "./helper";
import type { TextMessage } from "./store";

/** Whitespace collapsed, cut to `max` characters with an ellipsis. */
export const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const zTitle = z.object({ title: z.string().min(1).max(120), summary: z.string().max(1000) });

const titleJob = {
  system: "You title and summarise coding-agent conversations. Be factual and terse.",
  schema: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"], additionalProperties: false },
};

const transcriptOf = (messages: TextMessage[]) =>
  messages.filter((m) => m.role === "user" || m.role === "assistant").map((m) => `${m.role}: ${m.text}`).join("\n");

/** One cheap one-shot on the helper agent. Throws if it fails or returns something off-schema. */
export async function generateTitle(ask: Ask, messages: TextMessage[]): Promise<{ title: string; summary: string }> {
  // shortcut: keeps the last 6000 chars only, fine for a card; summarise older turns if titles drift
  const prompt = `Conversation:\n${transcriptOf(messages).slice(-6000)}\n\nGive a title (max 6 words) and a summary of at most 2 sentences.`;
  return zTitle.parse(await ask({ ...titleJob, prompt }));
}

/** Fallback card summary: the last thing the agent said. */
export const lastAssistantText = (messages: TextMessage[]) => messages.findLast((m) => m.role === "assistant")?.text ?? "";

/** Prepended to the first prompt of a fresh session that continues an old conversation. */
export function contextPreamble(conv: Conversation, earlier: TextMessage[]): string {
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
