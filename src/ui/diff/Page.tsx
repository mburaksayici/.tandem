import { keys, mod } from "../lib/keys";
import { mediaKind } from "@shared/media";
import type { ChangedFile, Conversation, TurnDiff } from "@shared/types";
import { ArrowLeft, FileDiff, FileText, MessageSquare, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useConversations } from "../canvas/useConversations";
import { ConvTitle } from "../chat/ConvTitle";
import { ChatView } from "../chat/ChatView";
import { api, serverUrl, subscribe } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { VscodeLogo } from "../shell/VscodeLogo";
import "./diff.css";
import { diffHash, parseDiffHash, peekCodeBack, setCodeBack } from "./route";

const DiffEditor = lazy(() => import("./DiffEditor").then((m) => ({ default: m.DiffEditor }))); // Monaco: loaded on first use, not at launch
const BOOT_TIMEOUT_MS = 45_000; // VS Code start + workbench + extension host + bridge; ~5 s measured

/** A conversation's turn diffs, kept live. */
function useTurnDiffs(convId: string | undefined) {
  const [diffs, setDiffs] = useState<TurnDiff[]>([]);
  const [loadedFor, setLoadedFor] = useState<string>(); // an empty list is an answer too
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDiffs([]);
    setError(null);
    if (!convId) return;
    let stale = false;
    api("GET /api/conversations/:id/diffs", { params: { id: convId } }).then((d) => { if (!stale) { setDiffs(d); setLoadedFor(convId); } }, (err: Error) => stale || setError(err.message));
    const unsubscribe = subscribe((e) => {
      if (e.type === "turn.diff" && e.diff.convId === convId) setDiffs((prev) => [...prev.filter((d) => d.turn !== e.diff.turn), e.diff].sort((a, b) => a.turn - b.turn));
    });
    return () => { stale = true; unsubscribe(); };
  }, [convId]);
  return { diffs, error, loaded: loadedFor === convId };
}

/** Working tree vs the last commit (turn 0) or vs main/master (turn -1), fetched fresh each time it is opened. */
function useChanges(convId: string | undefined, turn: number | undefined, route: unknown) {
  const [state, setState] = useState<{ diff?: TurnDiff; error?: string; loading: boolean }>({ loading: false });
  useEffect(() => {
    if (!convId || (turn !== 0 && turn !== -1)) return setState({ loading: false });
    let stale = false;
    setState({ loading: true });
    api("GET /api/conversations/:id/changes/:scope", { params: { id: convId, scope: turn === 0 ? "head" : "main" } })
      .then((diff) => stale || setState({ diff, loading: false }), (err: Error) => stale || setState({ error: err.message, loading: false }));
    return () => { stale = true; };
  }, [convId, turn, route]);
  return state;
}

const htmlTheme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
// tandem's colours, sent along so VS Code is painted in the style picked in Settings
const TOKENS = ["bg-app", "bg", "surface", "surface-2", "border", "text", "text-dim", "accent", "accent-fg", "ok", "err"];
const htmlLook = () => {
  const css = getComputedStyle(document.documentElement);
  return `theme=${htmlTheme()}&tokens=${encodeURIComponent(JSON.stringify(Object.fromEntries(TOKENS.map((t) => [t, css.getPropertyValue(`--${t}`).trim()]))))}`;
};

function useLook() {
  const [look, setLook] = useState(htmlLook);
  useEffect(() => {
    const watch = new MutationObserver(() => setLook(htmlLook()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-style"] });
    return () => watch.disconnect();
  }, []);
  return look;
}

/** One panel's VS Code window: loaded the first time VS Code mode shows that panel, then kept, so going back is instant. */
function Frame({ panelId, look, hidden }: { panelId: string; look: string; hidden: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [asks, setAsks] = useState(0); // bumped by folder changes, Retry, and the "not ready yet" poll
  useEffect(() => subscribe((e) => { if (e.type === "folders.updated" && e.panelId === panelId) setAsks((n) => n + 1); }), [panelId]);
  useEffect(() => {
    let stale = false, poll: ReturnType<typeof setTimeout> | undefined;
    // re-asked when folders or the look change: the server rewrites the workspace file and the open window follows it
    fetch(serverUrl(`/api/panels/${encodeURIComponent(panelId)}/vscode?${look}`))
      .then(async (res) => {
        const body = (await res.json()) as { url?: string; error?: string };
        if (stale) return;
        if (res.status === 503) { setStatus(body.error ?? null); poll = setTimeout(() => setAsks((n) => n + 1), 2000); return; } // still setting up
        if (!body.url) throw new Error(body.error ?? `VS Code: ${res.status}`);
        setUrl(body.url); setError(null); setStatus(null);
      })
      .catch((err: Error) => stale || setError(err.message));
    return () => { stale = true; clearTimeout(poll); };
  }, [panelId, asks, look]);
  return (
    <div className="vscode-frame" tabIndex={-1} aria-label="VS Code" hidden={hidden}>
      {url && <iframe src={url} title="VS Code" allow="clipboard-read; clipboard-write" />}
      {(error || !url) && (
        <div className="diff-status-bar" data-overlay role={error ? "alert" : "status"} aria-live="polite" data-error={!!error || undefined}>
          {error ?? status ?? "Starting VS Code…"}
          {error && <button className="expand-btn" onClick={() => { setError(null); setAsks((n) => n + 1); }}>Retry</button>}
        </div>
      )}
    </div>
  );
}

/** VS Code mode: each panel's VS Code window, ~0.5 GB apiece, so one loads only once its panel is shown there.
 *  Diff mode: the turn's changes in a light editor, and the chat; "Open in VS Code" hands the file to the window. */
export default function Workbench({ section = "diff" }: { section?: "diff" | "code" }) {
  const { panels, active } = usePanelsContext();
  const look = useLook();
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (section === "code" && active && !opened.has(active.id)) setOpened((o) => new Set(o).add(active.id));
  }, [section, active?.id]);
  return (
    <div className="diff">
      <div className="diff-code" hidden={section !== "code"}>
        {section === "code" && <CodeChat key={active?.id} />}
        <div className="code-frames">
          {panels.filter((p) => opened.has(p.id)).map((p) => <Frame key={p.id} panelId={p.id} look={look} hidden={p.id !== active?.id} />)}
        </div>
      </div>
      <DiffPage key={active?.id} visible={section === "diff"} />
    </div>
  );
}

/** VS Code mode's chat, left of the code: hidden until "Add to tandem Chat" (⌘L) sends lines, but mounted so its composer
 *  catches that first add. Shows the panel's most recent conversation, and stays on it while open.
 *  Reached from a path clicked in a chat: that chat, on the right, and Esc (here or in VS Code) goes back to it. */
function CodeChat() {
  const { active, folders } = usePanelsContext();
  const { convs } = useConversations(active?.id);
  const [from] = useState(peekCodeBack);
  useEffect(() => () => setCodeBack(null), []); // read once: the sidebar's VS Code entry later opens it plain
  const [open, setOpen] = useState(!!from);
  const [pinned, setPinned] = useState(from?.convId);
  useEffect(() => {
    if (!from) return;
    const back = () => { location.hash = from.hash; };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) back(); };
    window.addEventListener("keydown", onKey);
    const off = subscribe((e) => { if (e.type === "code.back" && e.panelId === active?.id) back(); });
    return () => { window.removeEventListener("keydown", onKey); off(); };
  }, [from, active?.id]);
  const HideIcon = from ? PanelRightClose : PanelLeftClose, ShowIcon = from ? PanelRightOpen : PanelLeftOpen;
  const newest = convs.toSorted((a, b) => b.updatedAt - a.updatedAt)[0];
  useEffect(() => { if (!open) setPinned(newest?.id); }, [open, newest?.id]);
  useEffect(() => subscribe((e) => { if (e.type === "code.added" && e.panelId === active?.id) setOpen(true); }), [active?.id]);
  const conv = convs.find((c) => c.id === pinned) ?? newest;
  return (
    <>
    {!open && <button className="code-chat-show" data-side={from ? "right" : undefined} aria-label="Show chat" title="Show chat" onClick={() => setOpen(true)}><ShowIcon size={16} aria-hidden /></button>}
    <aside className="diff-chat code-chat" data-side={from ? "right" : undefined} aria-label="Conversation" hidden={!open}>
      <header className="diff-chat-head">
        {from && <button className="icon-btn" aria-label="Back" title="Back to the chat (Esc)" onClick={() => { location.hash = from.hash; }}><ArrowLeft size={18} aria-hidden /></button>}
        {conv ? <ConvTitle conv={conv} /> : <h1>Conversation</h1>}
        <button className="icon-btn" aria-label="Hide chat" title="Hide chat" onClick={() => setOpen(false)}><HideIcon size={18} aria-hidden /></button>
      </header>
      {conv ? <ChatView key={conv.id} conv={conv} folders={folders} compact /> : <p className="diff-chat-none">No open conversation in this panel. Start one on the canvas to chat about this code.</p>}
    </aside>
    </>
  );
}

/** Which conversation and which changes VS Code shows; the files themselves are listed in VS Code's side bar. */
function Pickers(props: { convs: Conversation[]; diff: TurnDiff; turns: TurnDiff[]; onTurn: (turn: number) => void }) {
  return (
    <div className="diff-pickers">
      <label className="diff-turn">
        <span>Chat</span>
        <select value={props.diff.convId} onChange={(e) => { location.hash = `#/diff/${encodeURIComponent(e.target.value)}`; }}>
          {props.convs.map((c) => <option key={c.id} value={c.id}>{c.title || "New conversation"}</option>)}
        </select>
      </label>
      <label className="diff-turn">
        <span>Show</span>
        <select value={props.diff.turn} onChange={(e) => props.onTurn(Number(e.target.value))}>
          <option value={0}>Since last commit</option>
          <option value={-1}>Branch vs main{props.diff.turn === -1 && props.diff.label ? ` (${props.diff.label})` : ""}</option>
          {props.turns.map((d) => <option key={d.turn} value={d.turn}>Turn {d.turn} · {d.files.length} file{d.files.length === 1 ? "" : "s"}</option>)}
        </select>
      </label>
    </div>
  );
}

const fileKey = (f: ChangedFile) => `${f.folderId}:${f.path}`;

/** Before and after of a changed image, video or sound, side by side; an added file has no before, a deleted one no after. */
function MediaDiff({ diff, file }: { diff: TurnDiff; file: ChangedFile }) {
  const kind = mediaKind(file.path)!;
  const src = (side: "before" | "after") =>
    serverUrl(`/api/conversations/${encodeURIComponent(diff.convId)}/diffs/${diff.turn}/raw?${new URLSearchParams({ folderId: file.folderId, path: file.path, side })}`);
  const sides = (["before", "after"] as const).filter((s) => !(s === "before" && file.status === "A") && !(s === "after" && file.status === "D"));
  return (
    <div className="media-diff">
      {sides.map((side) => (
        <figure key={side} data-side={side}>
          <figcaption>{side === "before" ? "Before" : "After"}</figcaption>
          {kind === "image" ? <img src={src(side)} alt={`${file.path}, ${side}`} />
            : kind === "video" ? <video src={src(side)} controls muted loop />
            : <audio src={src(side)} controls />}
        </figure>
      ))}
    </div>
  );
}

/** Both sides of one changed file; binary files and media are not fetched as text. */
function useFileSides(diff: TurnDiff | undefined, file: ChangedFile | undefined) {
  const [state, setState] = useState<{ key?: string; before?: string; after?: string; error?: string }>({});
  const key = diff && file && `${diff.convId}:${diff.turn}:${fileKey(file)}`;
  useEffect(() => {
    if (!diff || !file || file.binary || mediaKind(file.path)) return;
    let stale = false;
    api("GET /api/conversations/:id/diffs/:turn/file", { params: { id: diff.convId, turn: String(diff.turn) }, query: { folderId: file.folderId, path: file.path } })
      .then((s) => stale || setState({ key, ...s }), (err: Error) => stale || setState({ key, error: err.message }));
    return () => { stale = true; };
  }, [key]);
  return state.key === key ? state : {};
}

/** The turn's changed files and the picked one's diff, next to the chat. Kept mounted while hidden, so the picked file survives. */
function DiffPage({ visible }: { visible: boolean }) {
  const { active, folders } = usePanelsContext();
  const { convs, loaded } = useConversations(active?.id);
  const [route, setRoute] = useState(() => parseDiffHash(location.hash));
  useEffect(() => {
    const onHash = () => location.hash.startsWith("#/diff") && setRoute(parseDiffHash(location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // no route: the most recently active conversation of this panel
  const convId = route?.convId ?? convs.toSorted((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
  const conv = convs.find((c) => c.id === convId);
  const { diffs, error: diffsError, loaded: diffsLoaded } = useTurnDiffs(convId);
  const turns = diffs.filter((d) => d.files.length > 0);
  const compared = useChanges(convId, route?.turn ?? undefined, route);
  const scoped = route?.turn === 0 || route?.turn === -1;
  const diff = scoped ? (compared.diff?.files.length ? compared.diff : undefined) : turns.find((d) => d.turn === route?.turn) ?? (route?.turn ? undefined : turns.at(-1));

  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { if (route?.file) setPicked(route.file); }, [route]); // "Open diff" on a path in the chat
  const file = diff?.files.find((f) => fileKey(f) === picked) ?? diff?.files[0]; // a new turn on screen opens its first file
  const sides = useFileSides(diff, file);
  const [openError, setOpenError] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const attempt = useRef(0); // the newest open wins; older retry loops stop
  const ready = useRef(false);

  /** VS Code mode, with this file's diff open in the panel's window (the window may still be booting). */
  const openInVscode = async (d: TurnDiff, f: ChangedFile) => {
    const mine = ++attempt.current;
    setOpenError(null);
    location.hash = "#/code";
    const started = Date.now();
    for (;;) {
      try {
        await api("POST /api/vscode/open-diff", { body: { convId: d.convId, turn: d.turn, folderId: f.folderId, path: f.path } });
        return void (ready.current = true);
      } catch (err) {
        if (mine !== attempt.current) return;
        // until the window's bridge says hello, the server answers 409: keep trying while VS Code boots
        if (ready.current || Date.now() - started > BOOT_TIMEOUT_MS) return setOpenError((err as Error).message);
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mod(e) && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); setChatOpen((o) => !o); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!visible) return null;
  if (!diff || !file) {
    const waiting = !loaded || (scoped ? compared.loading : convId && !diffsLoaded && !diffsError);
    if (waiting) return <div className="diff-main diff-empty" />;
    const what = route?.turn === 0 ? "Nothing uncommitted" : route?.turn === -1 ? "This branch matches the base branch" : null;
    return (
      <div className="diff-main diff-empty">
        <EmptyState icon={FileDiff} title={what ?? (route?.turn ? `Turn ${route.turn} changed no files` : "No changes to review yet")}
          text={(scoped ? compared.error : diffsError) ?? "When an agent edits files in a conversation, each turn's changes show here, next to the chat."}
          action="Go to the canvas" onAction={() => { location.hash = "#/canvas"; }} />
      </div>
    );
  }

  const folder = folders.find((f) => f.id === file.folderId);
  const multiFolder = new Set(diff.files.map((f) => f.folderId)).size > 1;
  const media = !!mediaKind(file.path);
  const status = openError ?? sides.error ?? (media ? null : file.binary ? "Binary file: open it in VS Code to see it." : sides.before === undefined ? "Loading…" : null);
  return (
    <>
      <div className="diff-main">
        <nav className="diff-files" aria-label="Changed files">
          <header className="diff-files-head">
            <h2>{diff.label ? `vs ${diff.label}` : `Turn ${diff.turn}`} <b>{diff.files.length}</b></h2>
            <button className="expand-btn" title="Open this diff in the panel's VS Code window, to edit it there" onClick={() => void openInVscode(diff, file)}><VscodeLogo size={16} /> Open in VS Code</button>
          </header>
          <ul>
            {diff.files.map((f) => (
              <li key={fileKey(f)}>
                <button className="changed-file" data-status={f.status} aria-current={f === file || undefined} title={f.oldPath ? `${f.oldPath} → ${f.path}` : f.path} onClick={() => setPicked(fileKey(f))}>
                  <FileText size={14} aria-hidden />
                  <span className="changed-name">{f.path.split("/").at(-1)}</span>
                  <span className="changed-dir">{[multiFolder && folders.find((x) => x.id === f.folderId)?.name, f.path.includes("/") && f.path.slice(0, f.path.lastIndexOf("/"))].filter(Boolean).join("/")}</span>
                  <span className="changed-n"><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        <div className="diff-view" tabIndex={-1} aria-label="Diff">
          {media && <MediaDiff key={`${diff.turn}:${fileKey(file)}`} diff={diff} file={file} />}
          {!media && sides.before !== undefined && sides.after !== undefined && !file.binary && (
            <Suspense>
              <DiffEditor before={sides.before} after={sides.after} path={file.path} panelId={conv?.panelId ?? active!.id}
                absPath={folder && file.status !== "D" ? `${folder.path}/${file.path}` : null} />
            </Suspense>
          )}
          {status && <div className="diff-status-bar" data-overlay role={openError || sides.error ? "alert" : "status"} aria-live="polite" data-error={!!(openError || sides.error) || undefined}>{status}</div>}
        </div>
      </div>

      {chatOpen ? (
        <aside className="diff-chat" aria-label="Conversation">
          <header className="diff-chat-head">
            {conv ? <ConvTitle conv={conv} /> : <h1>Conversation</h1>}
            {conv && <button className="expand-btn" title="Back to this conversation, full screen" onClick={() => { location.hash = `#/canvas/${conv.id}`; }}><MessageSquare size={18} aria-hidden /> Back to chat</button>}
            <button className="icon-btn" aria-label="Hide chat" title={`Hide chat (${keys("⇧⌘L")})`} onClick={() => setChatOpen(false)}><PanelRightClose size={18} aria-hidden /></button>
          </header>
          <Pickers convs={convs} diff={diff} turns={turns} onTurn={(t) => { location.hash = diffHash(diff.convId, t); }} />
          {conv ? <ChatView key={conv.id} conv={conv} folders={folders} compact /> : <p className="diff-chat-none">This conversation is closed or on another panel. Reopen it from History to keep chatting.</p>}
        </aside>
      ) : (
        <div className="diff-chat-show">
          {conv && <button className="expand-btn" title="Back to this conversation, full screen" onClick={() => { location.hash = `#/canvas/${conv.id}`; }}><MessageSquare size={18} aria-hidden /> Back to chat</button>}
          <button className="icon-btn" aria-label="Show chat" title={`Show chat (${keys("⇧⌘L")})`} onClick={() => setChatOpen(true)}><PanelRightOpen size={18} aria-hidden /></button>
        </div>
      )}
    </>
  );
}
