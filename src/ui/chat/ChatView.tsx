import { append, isDictating, MicButton, takeDictation, useLive } from "./Dictation";
import type { CodeRef, Conversation, Folder, PermissionMode, TurnDiff } from "@shared/types";
import { AppWindow, ArrowUp, AtSign, ChevronDown, Code, FileDiff, FileText, FolderPlus, GitCompare, GitFork, ImageOff, ImagePlus, Maximize2, Minimize2, Plus, Square, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Prose } from "./Prose";
import { StateBadge } from "../canvas/StateBadge";
import { FolderChips } from "../panels/Folders";
import "./chat.css";
import { api, serverUrl, subscribe } from "../lib/api";
import { getDraft, setDraft } from "../lib/drafts";
import { isSameCode, refLabel, refPrompt } from "./codeRefs";
import { ChangedFiles } from "./ChangedFiles";
import { ConvControls, ConvSettings, useAddFolder } from "./ConvControls";
import { PermissionCard } from "./PermissionCard";
import { toTurns, type ChatItem } from "./render";
import { ToolRow } from "./ToolRow";
import { useChat, type Image } from "./useChat";

/** Opens the Diff section on the working tree: "head" = uncommitted, "main" = whole branch. */
function openDiff(convId: string, scope: "head" | "main") {
  const hash = `#/diff/${convId}/${scope}`;
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
}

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

/** An image the user sent; Claude Code may have cleaned up the transcript it lives in. */
function TranscriptImage({ src }: { src: string }) {
  const [gone, setGone] = useState(false);
  if (gone) return <span className="msg-image-gone"><ImageOff size={16} aria-hidden /> Image no longer in Claude's history</span>;
  return <a href={src} target="_blank" rel="noreferrer"><img src={src} alt="Attached image" onError={() => setGone(true)} /></a>;
}

/** Text, notices and runs of consecutive tool calls (drawn as one compact list). */
export const Items = memo(function Items({ items, folders }: { items: ChatItem[]; folders: Folder[] }) {
  const out: React.ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.kind === "tool") {
      const run: Extract<ChatItem, { kind: "tool" }>[] = [];
      while (items[i]?.kind === "tool") run.push(items[i++] as Extract<ChatItem, { kind: "tool" }>);
      i--;
      out.push(<ul key={item.id} className="tools">{run.map((t) => <ToolRow key={t.id} item={t} folders={folders} />)}</ul>);
    } else if (item.kind === "image") {
      const run: string[] = [];
      while (items[i]?.kind === "image") run.push((items[i++] as Extract<ChatItem, { kind: "image" }>).src);
      i--;
      out.push(<div key={item.id} className="msg-images">{run.map((src, k) => <TranscriptImage key={k} src={serverUrl(src)} />)}</div>);
    } else if (item.kind === "user") out.push(<div key={item.id} className="msg-user">{item.text}</div>);
    else if (item.kind === "text") out.push(<Prose key={item.id} text={item.text} />);
    else out.push(<p key={item.id} className="notice">{item.text}</p>);
  }
  return <>{out}</>;
});

const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** The "@word" being typed at the caret, if any. */
const mentionAt = (text: string, caret: number) => /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
const MAX_IMAGE = 5 * 1024 * 1024;

/** Files the user pasted, dropped or picked -> base64 images; anything else is reported. */
export async function toImages(files: Iterable<File>, onError: (message: string) => void): Promise<(Image & { url: string })[]> {
  const out: (Image & { url: string })[] = [];
  for (const f of files) {
    if (!(IMAGE_TYPES as readonly string[]).includes(f.type)) { onError(`${f.name}: only PNG, JPEG, GIF and WebP images can be attached.`); continue; }
    if (f.size > MAX_IMAGE) { onError(`${f.name} is over 5 MB.`); continue; }
    const url = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => fail(r.error); r.readAsDataURL(f); });
    out.push({ mediaType: f.type as Image["mediaType"], data: url.slice(url.indexOf(",") + 1), url });
  }
  return out;
}

let copied: (CodeRef & { panelId: string }) | null = null; // the lines last selected in VS Code, for any composer's paste

function Composer(props: { conv: Conversation; running: boolean; settings: React.ReactNode; compact?: boolean; codeTarget?: boolean; onError: (message: string) => void;
  attachRef: React.MutableRefObject<(files: File[]) => void>; onSend: (text: string, images: Image[]) => Promise<boolean>; onFork: (text: string) => Promise<void>; onStop: () => void }) {
  const { running, onSend, onStop, onError } = props;
  const convId = props.conv.id;
  const [text, setText] = useState(() => getDraft(convId));
  useEffect(() => setDraft(convId, text), [convId, text]);
  const live = useLive(convId); // words being typed out by the mic, shown after the draft until they are committed
  const shown = live ? append(live)(text) : text;
  const [images, setImages] = useState<(Image & { url: string })[]>([]);
  const [refs, setRefs] = useState<CodeRef[]>([]);
  const ref = useRef<HTMLTextAreaElement>(null);
  const plainPaste = useRef(false); // ⇧⌘V: paste the code itself, not a pill
  const panelId = props.conv.panelId, codeTarget = props.codeTarget;
  useEffect(() => subscribe((e) => {
    if (e.type !== "code.copied" && e.type !== "code.added") return;
    if (e.type === "code.copied") copied = { ...e.ref, panelId: e.panelId };
    else if (codeTarget && e.panelId === panelId) { setRefs((p) => [...p, e.ref]); ref.current?.focus(); } // ⌘L in VS Code
  }), [panelId, codeTarget]);
  const fileInput = useRef<HTMLInputElement>(null);
  const addFolder = useAddFolder(props.conv, onError);
  useEffect(() => { if (!props.compact) ref.current?.focus(); }, [props.compact]);
  useGrow(ref, shown, !!live);
  const attach = async (files: Iterable<File>) => {
    const added = await toImages([...files], onError); // copy now: input, paste and drop lists empty after the event
    setImages((prev) => [...prev, ...added].slice(0, 8));
  };
  props.attachRef.current = (files) => void attach(files); // the whole chat is the drop zone, see ChatView
  const canSend = !!text.trim() || !!live || isDictating(convId) || images.length > 0 || refs.length > 0;
  const withRefs = (draft: string) => [...refs.map(refPrompt), draft].filter(Boolean).join("\n\n");
  const send = async () => {
    if (!canSend) return;
    const said = await takeDictation(convId); // sending while dictating sends what was said so far
    const [draft, pics, sent] = [(said ? append(said)(text) : text).trim(), images, refs];
    if (!draft && !pics.length && !sent.length) return;
    setText("");
    setImages([]);
    setRefs([]);
    setMenu(null);
    // a failed send puts the draft back
    if (!(await onSend(withRefs(draft), pics.map(({ mediaType, data }) => ({ mediaType, data }))))) {
      setText((t) => t || draft); setImages((p) => (p.length ? p : pics)); setRefs((p) => (p.length ? p : sent));
    }
  };
  const fork = () => {
    const prompt = text.trim();
    if (!prompt) return;
    setText("");
    setRefs([]);
    setMenu(null);
    void props.onFork(withRefs(prompt));
  };

  // "@" opens a file picker over the conversation's folders; picking writes `@path`, which Claude Code reads as a file mention
  const [caret, setCaret] = useState(0);
  const [files, setFiles] = useState<string[]>([]);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const mention = dismissed ? null : mentionAt(text, caret);
  const query = mention?.[2];
  useEffect(() => {
    if (query === undefined) return setFiles([]);
    let stale = false;
    void api("GET /api/conversations/:id/files", { params: { id: convId }, query: { q: query } }).then((f) => !stale && (setFiles(f), setPick(0)), () => undefined);
    return () => { stale = true; };
  }, [query, convId]);
  const choose = (path: string) => {
    const at = caret - (query?.length ?? 0) - 1;
    const next = `${text.slice(0, at)}@${path} ${text.slice(caret)}`;
    setText(next);
    setDismissed(false);
    requestAnimationFrame(() => { const pos = at + path.length + 2; ref.current?.setSelectionRange(pos, pos); setCaret(pos); });
  };
  const startMention = () => {
    const el = ref.current!;
    const at = el.selectionStart;
    const pre = at > 0 && !/\s/.test(text[at - 1]!) ? " @" : "@";
    setText(text.slice(0, at) + pre + text.slice(at));
    setDismissed(false);
    requestAnimationFrame(() => { el.focus(); const pos = at + pre.length; el.setSelectionRange(pos, pos); setCaret(pos); });
  };
  const [menu, setMenu] = useState<"send" | "add" | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setMenu(null);
    // capture: Esc closes the menu before the canvas sees it and closes the whole window
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(null); } };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey, true); };
  }, [menu]);
  // "/" at the start lists the agent's slash commands and skills; picking one writes `/name `
  const slash = /^\/(\S*)$/.exec(text)?.[1];
  const [commands, setCommands] = useState<{ name: string; description: string }[]>([]);
  const [slashPick, setSlashPick] = useState(0);
  const hasSlash = slash !== undefined;
  useEffect(() => {
    if (hasSlash) void api("GET /api/conversations/:id/commands", { params: { id: convId } }).then(setCommands, () => undefined);
  }, [hasSlash, convId]);
  const slashHits = slash === undefined ? [] : commands.filter((c) => c.name.toLowerCase().includes(slash.toLowerCase())).sort((a, b) => +b.name.startsWith(slash) - +a.name.startsWith(slash)).slice(0, 12);
  const slashOpen = slashHits.length > 0 && !dismissed;
  const popup = query !== undefined && files.length > 0;

  return (
    <div className="composer" ref={box}>
      {popup && (
        <ul className="pop mention" role="listbox" aria-label="Files">
          <li className="mention-tabs"><span>Files <b>{files.length}</b></span></li>
          {files.map((f, i) => (
            <li key={f} role="option" aria-selected={i === pick} data-active={i === pick || undefined}
              onMouseDown={(e) => { e.preventDefault(); choose(f); }}>
              <FileText size={16} aria-hidden /><span className="mention-name">{f.split("/").at(-1)}</span><span className="mention-dir">{f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""}</span>
            </li>
          ))}
        </ul>
      )}
      {slashOpen && (
        <ul className="pop mention" role="listbox" aria-label="Commands">
          <li className="mention-tabs"><span>Commands <b>{slashHits.length}</b></span></li>
          {slashHits.map((c, i) => (
            <li key={c.name} role="option" aria-selected={i === slashPick} data-active={i === slashPick || undefined}
              onMouseDown={(e) => { e.preventDefault(); setText(`/${c.name} `); }}>
              <span className="mention-name">/{c.name}</span><span className="mention-dir">{c.description}</span>
            </li>
          ))}
        </ul>
      )}
      {images.length > 0 && (
        <ul className="composer-images" aria-label="Attached images">
          {images.map((img, i) => (
            <li key={img.url.slice(-32) + i}>
              <img src={img.url} alt={`Attachment ${i + 1}`} />
              <button aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((p) => p.filter((_, k) => k !== i))}><X size={12} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      {refs.length > 0 && (
        <ul className="composer-refs" aria-label="Code references">
          {refs.map((r, i) => (
            <li key={`${r.absPath}:${r.start}:${i}`} title={`${r.path}:${r.start}-${r.end}${r.where ? ` · ${r.where}` : ""}`}>
              <Code size={14} aria-hidden /><span>{refLabel(r)}</span>
              {r.where && <span className="dim">{r.where.replace(/^branch /, "")}</span>}
              <button aria-label={`Remove ${refLabel(r)}`} onClick={() => setRefs((p) => p.filter((_, k) => k !== i))}><X size={12} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={ref} rows={1} value={shown} readOnly={!!live} placeholder={running ? (props.compact ? "Add while Claude works…" : "Add to the conversation while Claude works…") : props.compact ? "Reply…" : "Reply to Claude…  @ files · / commands · paste or drop images"}
        aria-label="Message" onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(false); setSlashPick(0); }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onPaste={(e) => {
          const plain = plainPaste.current;
          plainPaste.current = false;
          if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); return; }
          const code = copied;
          if (!plain && code && code.panelId === panelId && isSameCode(e.clipboardData.getData("text/plain"), code)) { e.preventDefault(); setRefs((p) => [...p, code]); }
        }}
        onKeyDown={(e) => {
          plainPaste.current = (e.metaKey || e.ctrlKey) && (e.shiftKey || e.altKey) && e.key.toLowerCase() === "v";
          if (slashOpen) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSlashPick((p) => (p + (e.key === "ArrowDown" ? 1 : slashHits.length - 1)) % slashHits.length); return; }
            if ((e.key === "Tab" || (e.key === "Enter" && slash !== slashHits[slashPick]!.name)) && !e.nativeEvent.isComposing) { e.preventDefault(); setText(`/${slashHits[slashPick]!.name} `); return; }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDismissed(true); return; }
          }
          if (popup) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setPick((p) => (p + (e.key === "ArrowDown" ? 1 : files.length - 1)) % files.length); return; }
            if ((e.key === "Enter" || e.key === "Tab") && !e.nativeEvent.isComposing) { e.preventDefault(); choose(files[pick]!); return; }
            if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setDismissed(true); return; }
          }
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); }
        }} />
      <input ref={fileInput} type="file" accept={IMAGE_TYPES.join(",")} multiple hidden onChange={(e) => { void attach(e.target.files ?? []); e.target.value = ""; }} />
      <div className="composer-bar">
        <div className="composer-add">
          <button className="composer-icon" aria-label="Add" title="Attach images, add folders, mention files" aria-expanded={menu === "add"} onClick={() => setMenu((m) => (m === "add" ? null : "add"))}><Plus size={18} aria-hidden /></button>
          {menu === "add" && (
            <div className="pop composer-menu composer-menu-left" role="menu">
              <button role="menuitem" onClick={() => { setMenu(null); fileInput.current?.click(); }}><ImagePlus size={16} aria-hidden /> Attach images<span className="dim">or paste, drop</span></button>
              <button role="menuitem" onClick={() => { setMenu(null); void addFolder(); }}><FolderPlus size={16} aria-hidden /> Add folder…<span className="dim">to this conversation</span></button>
              <button role="menuitem" onClick={() => { setMenu(null); startMention(); }}><AtSign size={16} aria-hidden /> Mention a file<span className="dim">@</span></button>
            </div>
          )}
        </div>
        {props.settings}
        <span className="chat-head-fill" />
        <MicButton to={convId} agent={props.conv.agent} onText={(said) => setText(append(said))} onError={onError} />
        {running && (
          <button className="composer-stop" onClick={onStop} aria-label="Stop" title="Stop (interrupt the turn)">
            <Square size={12} fill="currentColor" aria-hidden />
          </button>
        )}
        <div className="composer-split">
          <button className="composer-send" aria-label="Send" title="Send (Enter)" disabled={!canSend} onClick={() => void send()}><ArrowUp size={18} aria-hidden /></button>
          <button className="composer-more" aria-label="More send options" aria-expanded={menu === "send"} disabled={!text.trim()} onClick={() => setMenu((m) => (m === "send" ? null : "send"))}><ChevronDown size={14} aria-hidden /></button>
          {menu === "send" && (
            <div className="pop composer-menu" role="menu">
              <button role="menuitem" onClick={() => void send()}><ArrowUp size={14} aria-hidden /> Send</button>
              <button role="menuitem" onClick={fork}><GitFork size={14} aria-hidden /> Fork and send<span className="dim">a new card, same history</span></button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** A conversation in full: header, turns with tool calls and turn diffs, pending permissions, composer. */
export function ChatView(props: { conv: Conversation; folders: Folder[]; latestOnly?: boolean } & (
  | { compact?: false; onExpand?: undefined; onCollapse: () => void; onClose: () => void }
  | { compact: true; onExpand?: undefined; onCollapse?: undefined; onClose?: undefined } // a side column (Diff mode): no header, tighter spacing; the host draws its own
  | { compact: true; onExpand: () => void; onCollapse: () => void; onClose: () => void } // the small canvas window: header with a big full-screen button
)) {
  const { conv } = props;
  const chat = useChat(conv.id);
  const turns = useMemo(() => toTurns(chat.messages), [chat.messages]);
  const convFolders = conv.folderIds.map((id) => props.folders.find((f) => f.id === id)).filter((f): f is Folder => !!f);
  const running = conv.state === "running" || conv.state === "needs-you";
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true); // follow new content only while the user is at the bottom
  const attachRef = useRef<(files: File[]) => void>(() => undefined);
  const [dragging, setDragging] = useState(false);
  // latestOnly: mount with the last turn only; scrolling up draws the rest, keeping the view where it was
  const [all, setAll] = useState(!props.latestOnly);
  const fromBottom = useRef<number | null>(null);
  const showAll = () => { const el = scroller.current; if (all || !el) return; fromBottom.current = el.scrollHeight - el.scrollTop; setAll(true); };
  const shownTurns = all ? turns : turns.slice(-1);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [turns, chat.streaming, chat.permissions]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && fromBottom.current !== null) el.scrollTop = el.scrollHeight - fromBottom.current;
    fromBottom.current = null;
  }, [all]);

  return (
    <div className="chat" data-compact={props.compact || undefined} data-dragging={dragging || undefined}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { setDragging(false); if (!e.dataTransfer.files.length) return; e.preventDefault(); attachRef.current([...e.dataTransfer.files]); }}>
      {(!props.compact || props.onExpand) && <header className="chat-head">
        <StateBadge state={conv.state} />
        <h1 className="chat-title" title={conv.title}>{conv.title || "New conversation"}</h1>
        <FolderChips folders={convFolders} />
        <span className="chat-head-fill" />
        {conv.tokens > 0 && <span className="chat-usage" title="Tokens (input + output) and cost so far in this conversation">{formatTokens(conv.tokens)} tokens · ${conv.costUsd.toFixed(2)}</span>}
        <button className="icon-btn" aria-label="Diff since last commit" title="Diff: files changed since the last commit" onClick={() => openDiff(conv.id, "head")}><FileDiff size={18} aria-hidden /></button>
        <button className="icon-btn" aria-label="Diff branch vs main" title="Diff: everything this branch changed compared with main" onClick={() => openDiff(conv.id, "main")}><GitCompare size={18} aria-hidden /></button>
        <button className="icon-btn" aria-label={conv.isApp ? "Show in Apps" : "Save as internal app"} title={conv.isApp ? "Show in Apps" : "Save as internal app"}
          onClick={() => { location.hash = conv.isApp ? "#/apps" : `#/apps/flag/${conv.id}`; }}><AppWindow size={18} aria-hidden /></button>
        {props.onExpand
          ? <button className="icon-btn" aria-label="Full screen" title="Full screen" onClick={props.onExpand}><Maximize2 size={18} aria-hidden /></button>
          : <button className="icon-btn" aria-label="Back to small window" title="Back to small window (Esc)" onClick={props.onCollapse}><Minimize2 size={18} aria-hidden /></button>}
        {props.onExpand && <button className="icon-btn" aria-label="Hide window" title="Hide window (Esc)" onClick={props.onCollapse}><ChevronDown size={18} aria-hidden /></button>}
        <button className="icon-btn" aria-label="Close conversation" title="Close: moves it to History (⌘W)" onClick={props.onClose}><X size={18} aria-hidden /></button>
      </header>}

      <div className="chat-body"><div className="chat-main">
      <div className="chat-scroll" ref={scroller} onWheel={(e) => e.deltaY < 0 && showAll()}
        onScroll={(e) => { const el = e.currentTarget; const wasPinned = pinned.current; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; if (wasPinned && !pinned.current) showAll(); }}>
        <div className="chat-col">
          {shownTurns.length < turns.length && <button className="btn-ghost chat-earlier" onClick={showAll}>Show {turns.length - shownTurns.length} earlier turns</button>}
          {shownTurns.map((t) => {
            const diff = chat.diffs.find((d) => d.turn === t.turn);
            return (
              <section key={t.turn} className="turn" aria-label={`Turn ${t.turn}`}>
                <Items items={t.items} folders={props.folders} />
                {t === turns.at(-1) && chat.streaming && <Prose text={chat.streaming} live />}
                {diff && diff.files.length > 0 && <TurnDiffRow diff={diff} />}
              </section>
            );
          })}
          {conv.state === "running" && !chat.streaming && <p className="working" aria-live="polite"><StateBadge state="running" />Working…</p>}
          {chat.permissions.map((p) => (
            <PermissionCard key={p.id} request={p} folders={props.folders} onAnswer={async (allow, message, mode) => {
              const setMode = (permissionMode: PermissionMode) => api("PATCH /api/conversations/:id", { params: { id: conv.id }, body: { permissionMode } }).catch(() => undefined);
              // switch before allowing, so the agent's next call already sees the new mode
              if (mode) await setMode(mode);
              // approving a plan leaves plan mode, so the stored mode must follow or a resume would plan again
              if ((await chat.answer(p.id, allow, message)) && allow && p.toolName === "ExitPlanMode") await setMode("acceptEdits");
            }} />
          ))}
          {chat.error && <p className="form-error" role="alert">{chat.error}</p>}
        </div>
      </div>

      <footer className="chat-foot">
        <Composer conv={conv} running={running} compact={props.compact} codeTarget={props.compact && !props.onExpand} attachRef={attachRef} onSend={chat.send} onStop={chat.interrupt} onError={chat.setError}
          settings={<><ConvControls conv={conv} folders={props.folders} onError={chat.setError} /><ConvSettings conv={conv} onError={chat.setError} /></>}
          onFork={(prompt) => api("POST /api/conversations/:id/fork", { params: { id: conv.id }, body: { prompt } })
            .then(() => { if (!props.compact) props.onCollapse(); }, (err: Error) => chat.setError(err.message))} />
        {!props.compact && <p className="chat-hint"><GitFork size={14} aria-hidden /><span>The send button's menu has <b>Fork and send</b>: branch from here into a new card.</span></p>}
      </footer>
      </div>
      {!props.compact && <ChangedFiles convId={conv.id} folders={props.folders} diffs={chat.diffs} refresh={`${conv.state}${chat.diffs.length}`} onOpen={() => openDiff(conv.id, "head")} />}
      </div>
    </div>
  );
}

/** Grow a text box with its text, up to a third of the window; while words are dictated in, keep the newest in view. */
export function useGrow(ref: React.RefObject<HTMLTextAreaElement | null>, text: string, following: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight / 3)}px`;
    if (following) el.scrollTop = el.scrollHeight;
  }, [text, following]);
}
