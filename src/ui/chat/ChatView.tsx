import { keys } from "../lib/keys";
import { append, isDictating, MicButton, takeDictation, useLive } from "./Dictation";
import type { CodeRef, Conversation, Folder, TurnDiff } from "@shared/types";
import { AppWindow, ArrowDown, ArrowUp, AtSign, Check, Code, Copy, Ellipsis, FileDiff, FileText, FolderPlus, GitCompare, GitFork, ImagePlus, Maximize2, Minimize2, Plus, Quote, Smartphone, Square, X } from "lucide-react";
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChatActionsContext, ConvContext, Prose, useCopied, type ChatActions } from "./Prose";
import { FindBar } from "./FindBar";
import { ChatImages } from "./ChatImages";
import { quoted } from "./markdown";
import { SelectionBar } from "./SelectionBar";
import { StateBadge } from "../canvas/StateBadge";
import { FolderChips } from "../panels/Folders";
import "./chat.css";
import { api, subscribe } from "../lib/api";
import { getDraft, setDraft, talk } from "../lib/drafts";
import { isSameCode, refLabel, refPrompt } from "./codeRefs";
import { goToPlace, placeOf, readPlace, revisit, savePlace } from "./scroll";
import { SidePanel } from "./ChangedFiles";
import { ConvTitle } from "./ConvTitle";
import { ConvControls, ModelSelect, ModeSelect, PhoneItem, useAddFolder } from "./ConvControls";
import { ExternalLink } from "../repos/ExternalLink";
import { Menu } from "../shell/Menu";
import { PermissionCard } from "./PermissionCard";
import { sameItems, toTurns, type ChatItem } from "./render";
import { ToolRun } from "./ToolRow";
import { useChat, type Image, type Live } from "./useChat";
import { count } from "../lib/count";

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

/** Under a finished turn: copy its reply, quote it in yours, or fork from here. */
function TurnActions({ items, turn, onFork }: { items: ChatItem[]; turn: number; onFork: (turn: number) => void }) {
  const actions = useContext(ChatActionsContext);
  const [done, copy] = useCopied();
  const reply = items.filter((i): i is Extract<ChatItem, { kind: "text" }> => i.kind === "text").map((i) => i.text).join("\n\n");
  return (
    <div className="turn-actions">
      {reply && <button className="fork-btn" aria-label={`Copy the reply of turn ${turn}`} title="Copy this reply as Markdown" onClick={() => copy(reply)}>{done ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {done ? "Copied" : "Copy"}</button>}
      {reply && actions && <button className="fork-btn" aria-label={`Quote turn ${turn}`} title="Quote in your next message" onClick={() => actions.quote(quoted(reply))}><Quote size={16} aria-hidden /> Quote</button>}
      <button className="fork-btn" aria-label={`Fork from turn ${turn}`} title="Start a new conversation from this point. This one stays as it is." onClick={() => onFork(turn)}><GitFork size={16} aria-hidden /> Fork</button>
    </div>
  );
}

/** Text, notices and runs of consecutive tool calls (drawn as one compact list). */
export const Items = memo(function Items({ items, folders, live }: { items: ChatItem[]; folders: Folder[]; live?: boolean }) {
  const out: React.ReactNode[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.kind === "tool") {
      const run: Extract<ChatItem, { kind: "tool" }>[] = [];
      while (items[i]?.kind === "tool") run.push(items[i++] as Extract<ChatItem, { kind: "tool" }>);
      i--;
      out.push(<ToolRun key={item.id} run={run} folders={folders} live={live && i >= items.length - 1} />);
    } else if (item.kind === "image") {
      const run: string[] = [];
      while (items[i]?.kind === "image") run.push((items[i++] as Extract<ChatItem, { kind: "image" }>).src);
      i--;
      out.push(<ChatImages key={item.id} srcs={run} name="Attached image" />);
    } else if (item.kind === "user") out.push(<div key={item.id} className="msg-user">{item.text}</div>);
    else if (item.kind === "text") out.push(<Prose key={item.id} text={item.text} />);
    else out.push(<p key={item.id} className="notice">{item.text}</p>);
  }
  return <>{out}</>;
}, (a, b) => a.folders === b.folders && a.live === b.live && sameItems(a.items, b.items)); // a tool call must not redraw every turn above it

/** The reply being written. It alone redraws as text arrives; `onGrow` keeps the view at the bottom. */
function LiveText({ live, onGrow }: { live: Live; onGrow: () => void }) {
  // plain state, not useSyncExternalStore: the text must leave in the same render that brings the stored message
  const [text, setText] = useState(live.text);
  useLayoutEffect(() => { setText(live.text()); return live.subscribe(setText); }, [live]);
  useLayoutEffect(onGrow, [text]);
  return text ? <Prose text={text} live /> : null;
}

const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** The "@word" being typed at the caret, if any. */
const mentionAt = (text: string, caret: number) => /(^|\s)@([^\s@]*)$/.exec(text.slice(0, caret));

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
const MAX_IMAGE = 5 * 1024 * 1024;

/** Files the user pasted, dropped or picked -> base64 images; anything else is reported. */
export async function toImages(files: Iterable<File>, onError: (message: string) => void): Promise<(Image & { url: string })[]> {
  const out: (Image & { url: string })[] = [];
  for (const f of files) {
    if (!(IMAGE_TYPES as readonly string[]).includes(f.type)) { onError(`${f.name} can't be attached. Use a PNG, JPEG, GIF or WebP image.`); continue; }
    if (f.size > MAX_IMAGE) { onError(`${f.name} is too big. Images can be up to 5 MB.`); continue; }
    const url = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => fail(r.error); r.readAsDataURL(f); });
    out.push({ mediaType: f.type as Image["mediaType"], data: url.slice(url.indexOf(",") + 1), url });
  }
  return out;
}

let copied: (CodeRef & { panelId: string }) | null = null; // the lines last selected in VS Code, for any composer's paste

function Composer(props: { conv: Conversation; running: boolean; settings: React.ReactNode; model: React.ReactNode; compact?: boolean; reading?: boolean; codeTarget?: boolean; onError: (message: string) => void;
  attachRef: React.MutableRefObject<(files: File[]) => void>; quoteRef: React.MutableRefObject<(text: string) => void>; onSend: (text: string, images: Image[]) => Promise<boolean>; onStop: () => void }) {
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
    else if (codeTarget && e.panelId === panelId) { setRefs((p) => [...p, e.ref]); requestAnimationFrame(() => ref.current?.focus()); } // ⌘L in VS Code; next frame: a hidden chat shows first
  }), [panelId, codeTarget]);
  const fileInput = useRef<HTMLInputElement>(null);
  const addFolder = useAddFolder(props.conv, onError);
  useEffect(() => { if (!props.compact && !props.reading) ref.current?.focus(); }, [props.compact]);
  useGrow(ref, shown, !!live);
  const attach = async (files: Iterable<File>) => {
    const added = await toImages([...files], onError); // copy now: input, paste and drop lists empty after the event
    setImages((prev) => [...prev, ...added].slice(0, 8));
  };
  props.attachRef.current = (files) => void attach(files); // the whole chat is the drop zone, see ChatView
  props.quoteRef.current = (quote) => { // Reply / Quote: the quote goes at the end of the draft, the caret after it
    setText((t) => (t.trim() ? `${t.trimEnd()}\n\n` : "") + quote);
    requestAnimationFrame(() => { const el = ref.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  };
  const canSend = !!text.trim() || !!live || isDictating(convId) || images.length > 0 || refs.length > 0;
  const withRefs = (draft: string) => [...refs.map(refPrompt), draft].filter(Boolean).join("\n\n");
  const send = async () => {
    if (!canSend) return;
    talk(convId);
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
    const timer = setTimeout(() => void api("GET /api/conversations/:id/files", { params: { id: convId }, query: { q: query } }).then((f) => !stale && (setFiles(f), setPick(0)), () => undefined),
      query ? 120 : 0); // lists the repo's files each time, so wait for a pause in the typing
    return () => { stale = true; clearTimeout(timer); };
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
  const [menu, setMenu] = useState<"add" | null>(null);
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
              <button aria-label={`Remove attachment ${i + 1}`} onClick={() => setImages((p) => p.filter((_, k) => k !== i))}><X size={14} aria-hidden /></button>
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
              <button aria-label={`Remove ${refLabel(r)}`} onClick={() => setRefs((p) => p.filter((_, k) => k !== i))}><X size={14} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <textarea ref={ref} rows={1} value={shown} readOnly={!!live} placeholder={running ? "Add a message while it works…" : props.compact ? "Reply…" : "Reply…  @ files · / commands · paste or drop images"}
        aria-label="Message" onChange={(e) => { talk(convId); setText(e.target.value); setCaret(e.target.selectionStart); setDismissed(false); setSlashPick(0); }}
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
          <button className="composer-icon" aria-label="Add images, folders or files" title="Add images, folders or files" aria-expanded={menu === "add"} onClick={() => setMenu((m) => (m === "add" ? null : "add"))}><Plus size={18} aria-hidden /></button>
          {menu === "add" && (
            <div className="pop composer-menu composer-menu-left" role="menu">
              <button role="menuitem" onClick={() => { setMenu(null); fileInput.current?.click(); }}><ImagePlus size={16} aria-hidden /> Attach images<span className="dim">or paste or drop them</span></button>
              <button role="menuitem" onClick={() => { setMenu(null); void addFolder(); }}><FolderPlus size={16} aria-hidden /> Add folder…<span className="dim">to this conversation</span></button>
              <button role="menuitem" onClick={() => { setMenu(null); startMention(); }}><AtSign size={16} aria-hidden /> Mention a file<span className="dim">@</span></button>
            </div>
          )}
        </div>
        {props.settings}
        <span className="chat-head-fill" />
        {props.model}
        <MicButton to={convId} agent={props.conv.agent} onText={(said) => setText(append(said))} onError={onError} />
        {/* one place for Stop and Send: Send takes it once there is something to send, and Stop steps to the left */}
        {running && <button className="composer-stop" onClick={onStop} aria-label="Stop" title="Stop this turn"><Square size={14} fill="currentColor" aria-hidden /></button>}
        {(!running || canSend) && <button className="composer-send" aria-label="Send" title="Send (Enter)" disabled={!canSend} onClick={() => void send()}><ArrowUp size={18} aria-hidden /></button>}
      </div>
    </div>
  );
}

/** A conversation in full: header, turns with tool calls and turn diffs, pending permissions, composer. */
export function ChatView(props: { conv: Conversation; folders: Folder[]; latestOnly?: boolean; reading?: boolean; side?: boolean } & ( // reading: full screen opens on the transcript, not in the text box; side: a compact chat with room for the Summary / Changes panel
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
  const [left] = useState(() => placeOf(conv.id)); // where the user left this chat, if that is under six hours ago
  const returnTo = useRef(left); // until the messages are in
  const pinned = useRef(!left); // follow new content only while the user is at the bottom
  const [away, setAway] = useState(false); // far enough up to offer the way down
  const checkAway = () => { const el = scroller.current; if (el) setAway(el.scrollHeight - el.scrollTop - el.clientHeight > el.clientHeight / 2); };
  const toLatest = () => {
    pinned.current = true;
    savePlace(conv.id, null);
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
    setAway(false);
  };
  // a pane can stay open for days: coming back to it counts as opening it
  const visit = () => { if (!pinned.current && !returnTo.current && !revisit(conv.id)) toLatest(); };
  const attachRef = useRef<(files: File[]) => void>(() => undefined);
  const quoteRef = useRef<(text: string) => void>(() => undefined);
  const actions = useMemo<ChatActions>(() => ({ quote: (t) => quoteRef.current(t), attach: (f) => attachRef.current(f), diffs: chat.diffs }), [chat.diffs]);
  const [find, setFind] = useState<string | null>(null); // the find bar's opening text; null = closed
  const [dragging, setDragging] = useState(false);
  // a chat opens on its latest turns, as many as fill the view, and keeps what follows; scrolling up draws the rest, keeping
  // the view where it was. latestOnly (Focus, many chats at once): the last turn, whatever its height
  const [all, setAll] = useState(!!left); // back at a remembered place: any turn may be the one
  const [first, setFirst] = useState<number | null>(null); // the oldest turn drawn
  const fromBottom = useRef<number | null>(null);
  const showAll = () => { const el = scroller.current; if (all || !el) return; fromBottom.current = el.scrollHeight - el.scrollTop; setAll(true); };
  const shownTurns = all ? turns : props.latestOnly || first === null ? turns.slice(-1) : turns.filter((t) => t.turn >= first);
  const jumpTo = useRef<number | null>(null); // a turn not drawn yet: scrolled to once showAll has drawn it
  const jump = (turn: number) => {
    const el = scroller.current?.querySelector(`[data-turn="${turn}"]`);
    if (el) el.scrollIntoView({ block: "start" });
    else if (!all) { jumpTo.current = turn; showAll(); }
  };
  // on the canvas the fork opens; in Focus it arrives as its own pane
  const fork = (turn: number) => api("POST /api/conversations/:id/fork", { params: { id: conv.id }, body: { turn } })
    .then((copy) => { talk(copy.id); if (props.onCollapse) location.hash = `#/canvas/${copy.id}`; }, (err: Error) => chat.setError(err.message));

  useEffect(() => { if (props.reading) scroller.current?.focus({ preventScroll: true }); }, []);
  const pin = () => { const el = scroller.current; if (el && pinned.current) el.scrollTop = el.scrollHeight; };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (all || props.latestOnly || !turns.length || !el) return;
    if (first === null) setFirst(turns.at(-1)!.turn);
    else if (el.clientHeight && el.scrollHeight <= el.clientHeight) { // room left: a few turns more
      const older = turns.filter((t) => t.turn < first).slice(-3)[0];
      if (older) setFirst(older.turn);
    }
  }, [turns, first, all]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && returnTo.current && turns.length) {
      if (!goToPlace(el, returnTo.current)) pinned.current = true;
      returnTo.current = null;
    }
    pin();
    checkAway();
  }, [turns, first, chat.streaming, chat.permissions]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && fromBottom.current !== null) el.scrollTop = el.scrollHeight - fromBottom.current;
    fromBottom.current = null;
    if (jumpTo.current !== null) jump(jumpTo.current);
    jumpTo.current = null;
  }, [all]);

  return (
    <ConvContext.Provider value={conv}><ChatActionsContext.Provider value={actions}>
    <div className="chat" data-compact={props.compact || undefined} data-dragging={dragging || undefined} onPointerEnter={visit} onFocusCapture={visit}
      onKeyDownCapture={(e) => { // ⌘F / Ctrl+F finds in this chat, not in the canvas around it
        if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "f") { e.preventDefault(); e.stopPropagation(); setFind(getSelection()?.toString().split("\n")[0]?.slice(0, 200) ?? ""); }
      }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false); }}
      onDrop={(e) => { setDragging(false); if (!e.dataTransfer.files.length) return; e.preventDefault(); attachRef.current([...e.dataTransfer.files]); }}>
      {(!props.compact || props.onExpand) && <header className="chat-head">
        <StateBadge state={conv.state} />
        <ConvTitle conv={conv} className="chat-title" />
        <FolderChips folders={convFolders} />
        <span className="chat-head-fill" />
        {conv.tokens > 0 && <span className="chat-usage" title="Tokens and cost of this conversation so far">{formatTokens(conv.tokens)} tokens · ${conv.costUsd.toFixed(2)}</span>}
        {conv.remoteUrl && <ExternalLink href={conv.remoteUrl} className="icon-btn" title="Phone access is on. Open this chat on claude.ai"><Smartphone size={16} aria-label="Phone access is on. Open this chat on claude.ai" /></ExternalLink>}
        <button className="head-btn" title="Files changed since the last commit" onClick={() => openDiff(conv.id, "head")}><FileDiff size={16} aria-hidden /> Changes</button>
        <Menu label="More" className="head-icon" button={<Ellipsis size={18} aria-hidden />}>
          <button role="menuitem" onClick={() => openDiff(conv.id, "main")}><GitCompare size={16} aria-hidden /> Everything on this branch<span className="dim">against main</span></button>
          <button role="menuitem" onClick={() => { location.hash = conv.isApp ? "#/apps" : `#/apps/flag/${conv.id}`; }}><AppWindow size={16} aria-hidden /> {conv.isApp ? "Show in Apps" : "Save as an app"}</button>
          <PhoneItem conv={conv} onError={chat.setError} />
          {props.onExpand && <button role="menuitem" onClick={props.onCollapse}><Minimize2 size={16} aria-hidden /> Back to a card<span className="dim">Esc</span></button>}
        </Menu>
        {props.onExpand
          ? <button className="icon-btn" aria-label="Full screen" title="Full screen (F)" onClick={props.onExpand}><Maximize2 size={18} aria-hidden /></button>
          : <button className="icon-btn" aria-label="Exit full screen" title="Exit full screen" onClick={props.onCollapse}><Minimize2 size={18} aria-hidden /></button>}
        <button className="icon-btn" aria-label="Close and move to History" title={`Close and move to History  ${keys("⌘W")}`} onClick={props.onClose}><X size={18} aria-hidden /></button>
      </header>}

      <div className="chat-body"><div className="chat-main">
      {find !== null && <FindBar root={scroller} initial={find} onOpen={showAll} onClose={() => setFind(null)} />}
      <SelectionBar root={scroller} onQuote={actions.quote} onFind={setFind} />
      <div className="chat-scroll" ref={scroller} tabIndex={props.compact ? undefined : -1} onWheel={(e) => e.deltaY < 0 && showAll()}
        onScroll={(e) => {
          const el = e.currentTarget, wasPinned = pinned.current;
          if (!el.clientHeight || returnTo.current) return; // hidden, or not back at its place yet
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          savePlace(conv.id, pinned.current ? null : readPlace(el));
          checkAway();
          if (wasPinned && !pinned.current) showAll();
        }}>
        <div className="chat-col">
          {shownTurns.length < turns.length && <button className="btn-ghost chat-earlier" onClick={showAll}>Show {count(turns.length - shownTurns.length, "earlier turn")}</button>}
          {shownTurns.map((t) => {
            const diff = chat.diffs.find((d) => d.turn === t.turn);
            return (
              <section key={t.turn} className="turn" data-turn={t.turn} aria-label={`Turn ${t.turn}`} data-latest={t === turns.at(-1) || undefined}>
                <Items items={t.items} folders={props.folders} live={running && t === turns.at(-1)} />
                {t === turns.at(-1) && chat.streaming && <LiveText live={chat.live} onGrow={() => { pin(); checkAway(); }} />}
                {diff && diff.files.length > 0 && <TurnDiffRow diff={diff} />}
                {!(running && t === turns.at(-1)) && <TurnActions items={t.items} turn={t.turn} onFork={fork} />}
              </section>
            );
          })}
          {conv.state === "running" && !chat.streaming && <p className="working" aria-live="polite"><StateBadge state="running" />Working…</p>}
          {chat.permissions.map((p) => (
            <PermissionCard key={p.id} request={p} agent={conv.agent} folders={props.folders} onAnswer={(...a) => chat.answer(p, ...a)} />
          ))}
          {chat.error && <p className="form-error" role="alert">{chat.error}</p>}
        </div>
      </div>

      <footer className="chat-foot">
        {away && <button className="btn-ghost chat-latest" aria-label="Go to the latest message" title="Go to the latest message"
          onClick={() => { toLatest(); scroller.current?.closest<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true }); /* this button goes away; keep the keyboard in the chat */ }}><ArrowDown size={18} aria-hidden /></button>}
        <Composer conv={conv} running={running} compact={props.compact} reading={props.reading} codeTarget={props.compact && !props.onExpand} attachRef={attachRef} quoteRef={quoteRef} onSend={(...a) => { toLatest(); return chat.send(...a); }} onStop={chat.interrupt} onError={chat.setError}
          settings={<><ConvControls conv={conv} folders={props.folders} onError={chat.setError} /><ModeSelect conv={conv} onError={chat.setError} /></>}
          model={<ModelSelect conv={conv} onError={chat.setError} />} />
      </footer>
      </div>
      {(!props.compact || props.side) && <SidePanel convId={conv.id} steps={conv.steps} onJump={jump} folders={props.folders} diffs={chat.diffs} refresh={chat.diffs.length} onOpen={() => openDiff(conv.id, "head")} />}
      </div>
    </div>
    </ChatActionsContext.Provider></ConvContext.Provider>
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
