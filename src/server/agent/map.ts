// SDK message -> tandem plain messages (role + text), for display fallback and full-text search.
// Pure. The raw SDK message is stored alongside (Message.raw) for rich rendering.
import type { SDKMessage, SDKResultMessage } from "@anthropic-ai/claude-agent-sdk";
import type { MessageRole } from "@shared/types";

export interface TandemText {
  role: MessageRole;
  text: string;
}

// shortcut: tool output capped for search; full output stays in Message.raw. Raise if search misses matter.
const TOOL_TEXT_MAX = 4000;
const INTERRUPTED = "[Request interrupted by user";

/** One line naming what a tool call does: the command, path or pattern, else its JSON input. */
function describeToolUse(name: string, input: Record<string, unknown>): string {
  const key = input.command ?? input.file_path ?? input.notebook_path ?? input.pattern ?? input.url ?? input.query ?? input.description;
  return `${name} ${typeof key === "string" ? key : JSON.stringify(input)}`.slice(0, TOOL_TEXT_MAX);
}

/** Text of a tool_result block's content: a string or an array of text/image blocks. */
function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (b?.type === "text" ? b.text : `[${b?.type}]`)).join("\n");
  return "";
}

/** A turn the user stopped (mid-stream, or while a tool or permission was pending): not a failure. */
export function isInterrupt(m: SDKResultMessage): boolean {
  return m.terminal_reason === "aborted_streaming" || m.terminal_reason === "aborted_tools";
}

/** A prompt a person typed, not a tool result, an interrupt note or text Claude Code injected. tandem's own prompts are never echoed, so in a live stream this is one sent over Remote Control. */
export function isTypedPrompt(m: SDKMessage): boolean {
  if (m.type !== "user" || m.isSynthetic) return false;
  const c = m.message.content;
  if (typeof c === "string") return !!c.trim();
  return c.some((b) => b.type === "text" && b.text.trim() && !b.text.startsWith(INTERRUPTED)) && !c.some((b) => b.type === "tool_result");
}

export function toTandemMessages(m: SDKMessage): TandemText[] {
  switch (m.type) {
    case "assistant": {
      const out: TandemText[] = [];
      for (const b of m.message.content) {
        if (b.type === "text" && b.text.trim()) out.push({ role: "assistant", text: b.text });
        else if (b.type === "tool_use") out.push({ role: "tool", text: describeToolUse(b.name, b.input as Record<string, unknown>) });
        // thinking: kept (as a tool row, so titles and summaries skip it) only when it has words; Claude omits them unless asked for a summary
        else if (b.type === "thinking" && b.thinking.trim()) out.push({ role: "tool", text: `Thinking: ${b.thinking.trim()}` });
      }
      if (m.error) out.push({ role: "system", text: `The model service returned an error: ${m.error.replaceAll("_", " ")}` });
      return out;
    }
    case "user": {
      if (m.isSynthetic) return []; // injected by Claude Code (skill bodies, reminders), not typed by the user
      const c = m.message.content;
      if (typeof c === "string") return c.trim() ? [{ role: "user", text: c }] : [];
      const out: TandemText[] = [];
      for (const b of c) {
        if (b.type === "text" && b.text.startsWith(INTERRUPTED)) out.push({ role: "system", text: "You stopped this turn" });
        else if (b.type === "text" && b.text.trim()) out.push({ role: "user", text: b.text });
        else if (b.type === "tool_result") {
          const text = toolResultText(b.content).slice(0, TOOL_TEXT_MAX);
          out.push({ role: "tool", text: b.is_error ? `error: ${text}` : text });
        }
      }
      return out;
    }
    case "result":
      // success repeats the last assistant text in `result`: nothing new. An interrupt shows as the user message above.
      if (!m.is_error || isInterrupt(m)) return [];
      return [{ role: "system", text: `This turn failed: ${("errors" in m ? m.errors.join("; ") : m.result) || m.subtype}` }];
    case "system":
      if (m.subtype === "compact_boundary") return [{ role: "system", text: "Conversation compacted" }];
      return [];
    default:
      return []; // stream_event, rate_limit_event, status, hooks, thinking_tokens, tasks...: transient
  }
}
