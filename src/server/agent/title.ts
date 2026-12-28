// Card text: a quick title from the prompt, a helper-agent side query for title + summary, and the context
// preamble for a conversation whose Claude Code session is gone.
import { z } from "zod";
import type { Conversation, ConvStep } from "@shared/types";
import type { Ask } from "./helper";
import type { TextMessage } from "./store";

/** Whitespace collapsed, cut to `max` characters with an ellipsis. */
export const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const zTitle = z.object({
  title: z.string().min(1).max(120), summary: z.string().max(1000),
  steps: z.array(z.object({ turn: z.coerce.number().int(), text: z.string() })).catch([]), // bad lines must not cost the title
});

const titleJob = {
  system: "You title and summarise coding-agent conversations. Be factual and terse.",
  schema: {
    type: "object",
    properties: {
      title: { type: "string" }, summary: { type: "string" },
      steps: { type: "array", items: { type: "object", properties: { turn: { type: "integer" }, text: { type: "string" } }, required: ["turn", "text"], additionalProperties: false } },
    },
    required: ["title", "summary", "steps"], additionalProperties: false,
  },
};

const transcriptOf = (messages: TextMessage[]) =>
  messages.filter((m) => m.role === "user" || m.role === "assistant").map((m) => `${m.role}: ${m.text}`).join("\n");

const MAX_STEPS = 7;
/** How many lines one answer may add: one, or a full list for a conversation that has none (new, imported, or older than this feature). */
const room = (steps: ConvStep[]) => (steps.length ? 1 : MAX_STEPS);

/** Each turn after `after` in brief: what the user asked, and the agent's last reply. */
function outline(messages: TextMessage[], after: number): string {
  const turns = new Map<number, { asked: string[]; reply: string }>();
  for (const m of messages) {
    if (m.turn <= after || (m.role !== "user" && m.role !== "assistant")) continue;
    const t = turns.get(m.turn) ?? { asked: [], reply: "" };
    if (m.role === "user") t.asked.push(clip(m.text, 600)); else t.reply = clip(m.text, 800);
    turns.set(m.turn, t);
  }
  // shortcut: the newest 20,000 characters only; outline in batches if first fills of very long conversations miss their start
  return [...turns].map(([n, t]) => `Turn ${n}\nuser: ${t.asked.join(" / ")}\nassistant: ${t.reply}`).join("\n\n").slice(-20_000);
}

/** The lines after an answer: only turns newer than the last line and really there, one per turn, the oldest dropped past seven. */
export function addSteps(current: ConvStep[], proposed: ConvStep[], lastTurn: number): ConvStep[] {
  const after = current.at(-1)?.turn ?? 0;
  const byTurn = new Map(proposed.map((s) => [s.turn, { turn: s.turn, text: clip(s.text, 60) }]));
  const fresh = [...byTurn.values()].filter((s) => s.text && s.turn > after && s.turn <= lastTurn).sort((a, b) => a.turn - b.turn);
  return [...current, ...fresh.slice(-room(current))].slice(-MAX_STEPS);
}

/** One cheap one-shot on the helper agent: title, summary, and the new lines for the Summary tab (often none). Throws if it fails or returns something off-schema. */
export async function generateTitle(ask: Ask, messages: TextMessage[], steps: ConvStep[]): Promise<{ title: string; summary: string; steps: ConvStep[] }> {
  // shortcut: keeps the last 6000 chars only, fine for a card; summarise older turns if titles drift
  const prompt = [
    `Conversation:\n${transcriptOf(messages).slice(-6000)}`,
    "Give a title (max 6 words) and a summary of at most 2 sentences.",
    `Also keep a short list of what happened, for a user who comes back later. Lines so far:\n${steps.map((s) => `- ${s.text}`).join("\n") || "(none)"}`,
    `Turns since the last line:\n${outline(messages, steps.at(-1)?.turn ?? 0)}`,
    `In "steps", return ${steps.length ? "at most 1 new line" : `at most ${MAX_STEPS} lines, usually fewer, at most one per turn`}: "text" is 5-6 words in the past tense, "turn" is the number of the turn it happened in. ` +
      "Add a line only for something worth telling: a result, a decision, a finding, a change of direction. Small talk, thanks, simple questions, minor tweaks and anything the lines already say get none: then return an empty list.",
  ].join("\n\n");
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
