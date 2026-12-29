import type { Folder } from "@shared/types";
import { Bot, Brain, ChevronRight, FilePenLine, FilePlus, FileText, Globe, ListTodo, MessageCircleQuestionMark, Search, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { CodeBlock } from "streamdown";
import { ChatImages } from "./ChatImages";
import { Prose } from "./Prose";
import { numberedLines, runSummary, toolSummary, type ChatItem } from "./render";

const icons: Record<string, LucideIcon> = {
  Bash: SquareTerminal, Read: FileText, Edit: FilePenLine, MultiEdit: FilePenLine, Write: FilePlus, NotebookEdit: FilePenLine,
  Grep: Search, Glob: Search, WebFetch: Globe, WebSearch: Globe, Task: Bot, Agent: Bot, TodoWrite: ListTodo, AskUserQuestion: MessageCircleQuestionMark,
  Thinking: Brain, read: FileText, edit: FilePenLine, execute: SquareTerminal, search: Search, fetch: Globe, think: Brain,
};
const FOLD_LINES = 14; // longer output shows its head and a "Show more"

/** Command or tool output: long output folds to its first lines. */
function Output({ text, isError }: { text: string; isError: boolean }) {
  const [all, setAll] = useState(false);
  const lines = text.split("\n");
  const folded = !all && lines.length > FOLD_LINES + 2;
  return (
    <div className="tool-out-wrap">
      <pre className="code-box tool-out" data-error={isError || undefined}>{folded ? lines.slice(0, FOLD_LINES).join("\n") : text || "(no output)"}</pre>
      {lines.length > FOLD_LINES + 2 && <button className="btn-ghost tool-more" onClick={() => setAll(!all)}>{all ? "Show less" : `Show ${lines.length - FOLD_LINES} more lines`}</button>}
    </div>
  );
}

/** A file the agent read: highlighted, with its real line numbers. */
function FileLines({ path, start, code }: { path: string; start: number; code: string }) {
  const end = start + code.split("\n").length - 1;
  const language = /\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? "text";
  return (
    <div className="file-lines prose" style={{ counterReset: `line ${start - 1}` }}>
      <p className="file-lines-label">{start === end ? `Line ${start}` : `Lines ${start}–${end}`}</p>
      <CodeBlock code={code} language={language} startLine={start} />
    </div>
  );
}

/** What a call returned: a read file as code, a thought as prose, the rest as text. */
function Result({ name, input, result }: { name: string; input: Record<string, unknown>; result: NonNullable<Extract<ChatItem, { kind: "tool" }>["result"]> }) {
  if (name === "Thinking") return <div className="thought"><Prose text={result.text} /></div>;
  const path = typeof input.file_path === "string" ? input.file_path : typeof input.path === "string" ? input.path : "";
  const lines = !result.isError && /^(Read|read)$/.test(name) ? numberedLines(result.text) : null;
  if (lines) return <FileLines path={path} {...lines} />;
  return <>
    {(result.text || !result.images) && <Output text={result.text} isError={result.isError} />}
    {result.images && <ChatImages srcs={result.images} name="Image from this tool call" />}
  </>;
}
export const toolIcon = (name: string) => icons[name] ?? Wrench;

/** Readable view of a tool's input: the command, an old/new diff for edits, else JSON. */
export function ToolInput({ name, input }: { name: string; input: Record<string, unknown> }) {
  if (name === "Bash" && typeof input.command === "string") return <pre className="code-box"><span className="prompt">$ </span>{input.command}</pre>;
  if ((name === "Edit" || name === "Write") && (typeof input.new_string === "string" || typeof input.content === "string")) {
    const removed = typeof input.old_string === "string" ? input.old_string.split("\n") : [];
    const added = String(input.new_string ?? input.content).split("\n");
    return (
      <pre className="code-box diff-box">
        {removed.map((l, i) => <div key={`-${i}`} className="del">- {l}</div>)}
        {added.map((l, i) => <div key={`+${i}`} className="add">+ {l}</div>)}
      </pre>
    );
  }
  return <pre className="code-box">{JSON.stringify(input, null, 2)}</pre>;
}

/** One tool call as a compact row: icon, name, its key argument, edit stat; expands to input and output. */
export function ToolRow({ item, folders }: { item: Extract<ChatItem, { kind: "tool" }>; folders: Folder[] }) {
  const [open, setOpen] = useState(false);
  const Icon = toolIcon(item.name);
  const { arg, added, removed } = toolSummary(item.name, item.input, folders);
  const pending = !item.result;
  const thinking = item.name === "Thinking";
  return (
    <li className="tool" data-open={open || undefined} data-error={item.result?.isError || undefined}>
      <button className="tool-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon size={16} strokeWidth={1.75} aria-hidden className="tool-icon" />
        <span className="tool-name">{thinking ? "Thought" : item.name}</span>
        {thinking ? <span className="tool-arg thought-peek">{!open && item.result?.text.split("\n")[0]}</span> : <code className="tool-arg">{arg}</code>}
        <span className="tool-meta">
          {item.result?.isError && <span className="tool-err">failed</span>}
          {pending && <span className="tool-pending" aria-label="running" />}
          {!!added && <span className="add">+{added}</span>}
          {!!removed && <span className="del">−{removed}</span>}
          <ChevronRight size={16} aria-hidden className="tool-chevron" />
        </span>
      </button>
      {open && (
        <div className="tool-body">
          {!thinking && !/^(Read|read)$/.test(item.name) && !(item.name === "Bash" && arg === item.input.command && arg.length <= 90) && <ToolInput name={item.name} input={item.input} />}
          {item.result && <Result name={item.name} input={item.input} result={item.result} />}
        </div>
      )}
    </li>
  );
}

/** Calls made one after another. Three or more finished ones fold into a line, so the answer stays the loudest thing. `live`: the agent may still add to this run, so it stays open. */
export function ToolRun({ run, folders, live }: { run: Extract<ChatItem, { kind: "tool" }>[]; folders: Folder[]; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const failed = run.filter((t) => t.result?.isError).length;
  const list = <ul className="tools">{run.map((t) => <ToolRow key={t.id} item={t} folders={folders} />)}</ul>;
  if (live || run.length < 3 || run.some((t) => !t.result)) return list;
  return (
    <div className="tool-run" data-open={open || undefined}>
      <button className="tool-run-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={16} aria-hidden className="tool-chevron" />
        <span>{runSummary(run.map((t) => t.name))}</span>
        {!!failed && <span className="tool-err">{failed} failed</span>}
      </button>
      {open && list}
    </div>
  );
}
