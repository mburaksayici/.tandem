// Stored messages -> what the chat view draws. Pure; rendering components stay dumb.
// Message.raw is the SDK message (see spikes/agent/map.ts). One SDK message may be stored as several
// Messages that share the same raw, so raw messages are drawn once, keyed by their uuid.
import type { Message } from "@shared/types";
import { count } from "../lib/count";

export type ToolResult = { text: string; isError: boolean; images?: string[] }; // images: server paths
export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "image"; id: string; src: string } // a server path: the image lives in the agent's transcript
  | { kind: "text"; id: string; text: string }
  | { kind: "tool"; id: string; name: string; input: Record<string, unknown>; result: ToolResult | null }
  | { kind: "notice"; id: string; text: string };
export interface ChatTurn { turn: number; items: ChatItem[] }

type Block = { type: string; source?: { type?: string; media_type?: string; data?: string; name?: string }; text?: string; thinking?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };
type SdkLike = { type?: string; uuid?: string; isSynthetic?: boolean; error?: string; message?: { content?: unknown } };

const INTERRUPTED = "[Request interrupted by user";

const isFile = (b: Block) => b?.type === "image" && b.source?.type === "file";
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.filter((b: Block) => !isFile(b)).map((b: Block) => (b?.type === "text" ? b.text : `[${b?.type}]`)).join("\n");
  return "";
}

/** Group a conversation's messages into turns of user / text / tool / notice items, pairing tool results with their calls. */
export function toTurns(messages: Message[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const tools = new Map<string, Extract<ChatItem, { kind: "tool" }>>();
  const seenRaw = new Set<string>();

  for (const m of messages) {
    let turn = turns.at(-1);
    if (!turn || turn.turn !== m.turn) turns.push((turn = { turn: m.turn, items: [] }));
    const push = (item: ChatItem) => turn!.items.push(item);
    const raw = (m.raw ?? {}) as SdkLike;
    const blocks = Array.isArray(raw.message?.content) ? (raw.message!.content as Block[]) : null;

    if ((raw.type === "assistant" || raw.type === "user") && blocks) {
      const key = raw.uuid ?? m.id;
      if (seenRaw.has(key)) continue;
      seenRaw.add(key);
      if (raw.type === "user" && raw.isSynthetic) continue; // injected by Claude Code, not typed by anyone
      let img = 0;
      blocks.forEach((b, i) => {
        const id = `${key}:${i}`;
        if (b.type === "text" && b.text?.startsWith(INTERRUPTED)) push({ kind: "notice", id, text: "You stopped this turn" });
        else if (b.type === "text" && b.text?.trim()) push({ kind: raw.type === "user" ? "user" : "text", id, text: b.text });
        // thinking folds in with the tool calls around it: a row named Thinking whose "output" is the thought
        else if (b.type === "thinking" && b.thinking?.trim()) push({ kind: "tool", id, name: "Thinking", input: {}, result: { text: b.thinking.trim(), isError: false } });
        else if (b.type === "image" && raw.type === "user" && b.source?.type === "transcript") push({ kind: "image", id, src: `/api/conversations/${m.convId}/images/${raw.uuid}/${img++}` });
        else if (b.type === "tool_use" && b.id) {
          const tool = { kind: "tool" as const, id: b.id, name: b.name ?? "tool", input: (b.input ?? {}) as Record<string, unknown>, result: null };
          tools.set(b.id, tool);
          push(tool);
        } else if (b.type === "tool_result" && b.tool_use_id) {
          const tool = tools.get(b.tool_use_id);
          const images = Array.isArray(b.content) ? (b.content as Block[]).filter(isFile).map((x) => `/api/images/${x.source!.name}`) : [];
          if (tool) tool.result = { text: resultText(b.content), isError: !!b.is_error, ...(images.length && { images }) };
        }
      });
      if (raw.error) push({ kind: "notice", id: `${key}:error`, text: `The model service returned an error: ${raw.error.replaceAll("_", " ")}` });
      continue;
    }

    // our own user prompts and system notes; tool text without a raw SDK message falls back to a plain row
    if (m.role === "user") push({ kind: "user", id: m.id, text: m.text });
    else if (m.role === "assistant") push({ kind: "text", id: m.id, text: m.text });
    else if (m.role === "system") push({ kind: "notice", id: m.id, text: m.text });
    else {
      const [name = "tool", ...rest] = m.text.split(" ");
      push({ kind: "tool", id: m.id, name, input: { description: rest.join(" ") }, result: null });
    }
  }
  return turns;
}

/** Would these draw the same? toTurns builds new arrays on every message, so identity can't tell. A tool call only ever gains its result. */
export const sameItems = (a: ChatItem[], b: ChatItem[]) => a.length === b.length && a.every((x, i) => {
  const y = b[i]!;
  if (x.kind !== y.kind || x.id !== y.id) return false;
  if (x.kind === "tool") return x.result?.text === (y as typeof x).result?.text && x.result?.isError === (y as typeof x).result?.isError;
  return x.kind === "image" || x.text === (y as typeof x).text;
});

const lines = (s: unknown) => (typeof s === "string" && s ? s.split("\n").length : 0);

/** A path shown relative to the connected folder it lives in: "billing-api/src/app.ts". */
export function shortPath(path: string, folders: { path: string; name: string }[]): string {
  const root = folders.find((f) => path === f.path || path.startsWith(f.path.replace(/\/$/, "") + "/"));
  return root ? root.name + path.slice(root.path.replace(/\/$/, "").length) : path;
}

/** The one thing a tool call is about (command, path, pattern...) plus a change stat for edits. */
export function toolSummary(name: string, input: Record<string, unknown>, folders: { path: string; name: string }[] = []): { arg: string; added?: number; removed?: number } {
  const str = (k: string) => (typeof input[k] === "string" ? (input[k] as string) : "");
  const path = str("file_path") || str("notebook_path");
  switch (name) {
    case "Bash": case "execute": return { arg: (commandOf(input) ?? str("description")).split("\n")[0]! };
    case "Thinking": return { arg: "" };
    case "Edit": return { arg: shortPath(path, folders), added: lines(input.new_string), removed: lines(input.old_string) };
    case "MultiEdit": {
      const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [];
      return { arg: shortPath(path, folders), added: edits.reduce((n, e) => n + lines(e.new_string), 0), removed: edits.reduce((n, e) => n + lines(e.old_string), 0) };
    }
    case "Write": return { arg: shortPath(path, folders), added: lines(input.content) };
    case "Grep": case "Glob": return { arg: str("pattern") + (str("path") ? `  in ${shortPath(str("path"), folders)}` : "") };
    case "TodoWrite": return { arg: count(Array.isArray(input.todos) ? input.todos.length : 0, "to-do") };
    case "AskUserQuestion": {
      const q = Array.isArray(input.questions) ? (input.questions[0] as { question?: string } | undefined) : undefined;
      return { arg: q?.question ?? "" };
    }
    default: {
      if (path) return { arg: shortPath(path, folders) };
      const first = str("url") || str("query") || str("description") || str("prompt") || Object.values(input).find((v) => typeof v === "string");
      return { arg: typeof first === "string" ? first.split("\n")[0]! : "" };
    }
  }
}

/** The shell command of a call, from any agent: a string, or the argument list some send. */
export const commandOf = (input: Record<string, unknown>) => typeof input.command === "string" ? input.command : Array.isArray(input.command) ? input.command.join(" ") : null;

// one wording for tool rows, permission cards and canvas cards: Claude Code's tool names, then the tool kinds every ACP agent reports
const WORDS: [RegExp, string, string, string][] = [ // to do it, done, the question
  [/^(Bash|execute)$/, "Run", "Ran", "Run this command?"],
  [/^(Read|read)$/, "Read", "Read", "Read this file?"],
  [/^(Write)$/, "Write", "Wrote", "Write this file?"],
  [/^(Edit|MultiEdit|NotebookEdit|edit)$/, "Edit", "Edited", "Edit this file?"],
  [/^delete$/, "Delete", "Deleted", "Delete this?"],
  [/^move$/, "Move", "Moved", "Move this?"],
  [/^(Grep|Glob|search)$/, "Search", "Searched", "Search for this?"],
  [/^(WebFetch|fetch)$/, "Open", "Opened", "Open this page?"],
  [/^WebSearch$/, "Search the web for", "Searched the web for", "Search the web for this?"],
  [/^(Task|Agent)$/, "Start a helper", "Started a helper", "Start a helper agent?"],
  [/^TodoWrite$/, "Update the list", "Updated the list", "Update the list?"],
  [/^AskUserQuestion$/, "Ask", "Asked", "Answer this?"],
  [/^(Thinking|think)$/, "Think", "Thought", "Think?"],
];
/** What a tool call does, in plain words. An unknown tool keeps its own name: "Use db: query?". */
export function toolWords(name: string): { act: string; done: string; ask: string } {
  const w = WORDS.find(([re]) => re.test(name));
  if (w) return { act: w[1], done: w[2], ask: w[3] };
  const plain = name.replace(/^mcp__/, "").replace(/__/g, ": ");
  return { act: `Use ${plain}`, done: `Used ${plain}`, ask: `Use ${plain}?` };
}

/** The question a waiting conversation asks, as its canvas card says it. */
export function wants(r: { toolName: string; input: unknown }, folders: { path: string; name: string }[] = []): { text: string; code?: string } {
  const input = (r.input ?? {}) as Record<string, unknown>;
  if (r.toolName === "ExitPlanMode") return { text: "Has a plan for you to approve" };
  const { arg } = toolSummary(r.toolName, input, folders);
  if (r.toolName === "AskUserQuestion") return { text: arg || "Has a question for you" };
  const act = toolWords(r.toolName).act;
  return { text: `Wants to ${act.charAt(0).toLowerCase()}${act.slice(1)}`, code: arg || undefined };
}

// Claude Code's tool names, then the tool kinds every ACP agent reports
const VERBS: [RegExp, string, string][] = [
  [/^(Read|read)$/, "read", "file"], [/^(Edit|MultiEdit|Write|NotebookEdit|edit)$/, "edited", "file"], [/^(Bash|execute)$/, "ran", "command"],
  [/^(Grep|Glob|search)$/, "searched", "time"], [/^(WebFetch|WebSearch|fetch)$/, "looked up", "page"],
];
/** One line for a folded run of tool calls: "Thought · read 3 files · ran 2 commands · 1 other". */
export function runSummary(names: string[]): string {
  const counts = new Map<number, number>();
  const thought = names.includes("Thinking");
  for (const n of names.filter((x) => x !== "Thinking")) {
    const i = VERBS.findIndex(([re]) => re.test(n));
    counts.set(i, (counts.get(i) ?? 0) + 1);
  }
  const other = counts.get(-1);
  counts.delete(-1);
  const parts = [...counts].map(([i, n]) => `${VERBS[i]![1]} ${n} ${VERBS[i]![2]}${n === 1 ? "" : "s"}`);
  if (other) parts.push(`${other} other`);
  if (thought) parts.unshift("thought");
  const s = parts.join(" · ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Claude Code's Read output (`   12→code` or `12\tcode` per line) -> the code and its first line number; null for anything else. */
export function numberedLines(text: string): { start: number; code: string } | null {
  const rows = text.replace(/\n+$/, "").split("\n");
  const parsed = rows.map((r) => /^\s*(\d+)(?:→|\t)(.*)$/.exec(r));
  if (!rows.length || parsed.some((m) => !m)) return null;
  const nums = parsed.map((m) => Number(m![1]));
  if (nums.some((n, i) => i > 0 && n !== nums[i - 1]! + 1)) return null;
  return { start: nums[0]!, code: parsed.map((m) => m![2]).join("\n") };
}
