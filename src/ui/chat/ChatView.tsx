import type { Conversation, Folder, TurnDiff } from "@shared/types";
import { AppWindow, ArrowUp, FileDiff, Minimize2, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { StateBadge } from "../canvas/StateBadge";
import { FolderChips } from "../panels/Folders";
import "./chat.css";
import { PermissionCard } from "./PermissionCard";
import { toTurns, type ChatItem } from "./render";
import { ToolRow } from "./ToolRow";
import { useChat } from "./useChat";

const Prose = ({ text, live }: { text: string; live?: boolean }) => (
  <div className="prose"><Streamdown mode={live ? "streaming" : "static"} isAnimating={live} controls={false}>{text}</Streamdown></div>
);

/** "3 files changed +42 −7": opens the Diff section on this turn (agent K's page reads the hash). */
export function TurnDiffRow({ diff }: { diff: TurnDiff }) {
  const added = diff.files.reduce((n, f) => n + f.added, 0);
  const removed = diff.files.reduce((n, f) => n + f.removed, 0);
  return (
    <button className="turn-diff" onClick={() => {
      const hash = `#/diff/${diff.convId}/${diff.turn}`;
      if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
      else location.hash = hash;
    }}>
      <FileDiff size={16} aria-hidden />
      <span>{diff.files.length} file{diff.files.length === 1 ? "" : "s"} changed</span>
      <span className="add">+{added}</span><span className="del">−{removed}</span>
      <span className="turn-diff-files">{diff.files.slice(0, 3).map((f) => f.path.split("/").at(-1)).join(", ")}{diff.files.length > 3 ? "…" : ""}</span>
    </button>
  );
}

/** Text, notices and runs of consecutive tool calls (drawn as one compact list). */
export function Items({ items, folders }: { items: ChatItem[]; folders: Folder[] }) {
  const out: React.ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.kind === "tool") {
      const run: Extract<ChatItem, { kind: "tool" }>[] = [];
      while (items[i]?.kind === "tool") run.push(items[i++] as Extract<ChatItem, { kind: "tool" }>);
      i--;
      out.push(<ul key={item.id} className="tools">{run.map((t) => <ToolRow key={t.id} item={t} folders={folders} />)}</ul>);
    } else if (item.kind === "user") out.push(<div key={item.id} className="msg-user">{item.text}</div>);
    else if (item.kind === "text") out.push(<Prose key={item.id} text={item.text} />);
    else out.push(<p key={item.id} className="notice">{item.text}</p>);
  }
  return <>{out}</>;
}

function Composer({ running, onSend, onStop }: { running: boolean; onSend: (text: string) => Promise<void>; onStop: () => void }) {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  useLayoutEffect(() => { // grow with the text, up to a third of the window
    const el = ref.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight / 3)}px`;
  }, [text]);
  const send = () => {
    const prompt = text.trim();
    if (!prompt) return;
    setText("");
    void onSend(prompt);
  };
  return (
    <div className="composer">
      <textarea ref={ref} rows={1} value={text} placeholder={running ? "Add to the conversation while Claude works…" : "Reply to Claude…"}
        aria-label="Message" onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
        }} />
      {running && (
        <button className="btn-ghost composer-stop" onClick={onStop} title="Stop (interrupt the turn)">
          <Square size={14} fill="currentColor" aria-hidden /> Stop
        </button>
      )}
      <button className="composer-send" aria-label="Send" disabled={!text.trim()} onClick={send}><ArrowUp size={20} aria-hidden /></button>
    </div>
  );
}

/** A conversation in full: header, turns with tool calls and turn diffs, pending permissions, composer. */
export function ChatView(props: { conv: Conversation; folders: Folder[] } & (
  | { compact?: false; onCollapse: () => void; onClose: () => void }
  | { compact: true } // a side column (Diff mode): no header, tighter spacing; the host draws its own
)) {
  const { conv } = props;
  const chat = useChat(conv.id);
  const turns = useMemo(() => toTurns(chat.messages), [chat.messages]);
  const convFolders = conv.folderIds.map((id) => props.folders.find((f) => f.id === id)).filter((f): f is Folder => !!f);
  const running = conv.state === "running" || conv.state === "needs-you";
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // follow new content only while the user is at the bottom

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [turns, chat.streaming, chat.permissions]);

  return (
    <div className="chat" data-compact={props.compact || undefined}>
      {!props.compact && <header className="chat-head">
        <StateBadge state={conv.state} />
        <h1 className="chat-title" title={conv.title}>{conv.title || "New conversation"}</h1>
        <FolderChips folders={convFolders} />
        <span className="chat-head-fill" />
        <button className="icon-btn" aria-label={conv.isApp ? "Show in Apps" : "Save as internal app"} title={conv.isApp ? "Show in Apps" : "Save as internal app"}
          onClick={() => { location.hash = conv.isApp ? "#/apps" : `#/apps/flag/${conv.id}`; }}><AppWindow size={18} aria-hidden /></button>
        <button className="icon-btn" aria-label="Back to canvas" title="Back to canvas (Esc)" onClick={props.onCollapse}><Minimize2 size={18} aria-hidden /></button>
        <button className="icon-btn" aria-label="Close conversation" title="Close: moves it to History (⌘W)" onClick={props.onClose}><X size={20} aria-hidden /></button>
      </header>}

      <div className="chat-scroll" ref={scroller}
        onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <div className="chat-col">
          {turns.map((t, i) => {
            const diff = chat.diffs.find((d) => d.turn === t.turn);
            return (
              <section key={t.turn} className="turn" aria-label={`Turn ${t.turn}`}>
                <Items items={t.items} folders={props.folders} />
                {i === turns.length - 1 && chat.streaming && <Prose text={chat.streaming} live />}
                {diff && diff.files.length > 0 && <TurnDiffRow diff={diff} />}
              </section>
            );
          })}
          {conv.state === "running" && !chat.streaming && <p className="working" aria-live="polite">Claude is working</p>}
          {chat.permissions.map((p) => (
            <PermissionCard key={p.id} request={p} folders={props.folders} onAnswer={(allow, message) => chat.answer(p.id, allow, message)} />
          ))}
          {chat.error && <p className="form-error" role="alert">{chat.error}</p>}
        </div>
      </div>

      <footer className="chat-foot">
        <Composer running={running} onSend={chat.send} onStop={chat.interrupt} />
      </footer>
    </div>
  );
}
