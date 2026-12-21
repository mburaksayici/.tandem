import type { ChangedFile, Conversation, TurnDiff } from "@shared/types";
import { FileDiff, MessageSquare, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useConversations } from "../canvas/useConversations";
import { ChatView } from "../chat/ChatView";
import { api, serverUrl, subscribe } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "./diff.css";
import { diffHash, parseDiffHash } from "./route";

const BOOT_TIMEOUT_MS = 45_000; // VS Code start + workbench + extension host + bridge; ~5 s measured

/** A conversation's turn diffs, kept live. */
function useTurnDiffs(convId: string | undefined) {
  const [diffs, setDiffs] = useState<TurnDiff[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDiffs([]);
    if (!convId) return;
    let stale = false;
    api("GET /api/conversations/:id/diffs", { params: { id: convId } }).then((d) => stale || setDiffs(d), (err: Error) => stale || setError(err.message));
    const unsubscribe = subscribe((e) => {
      if (e.type === "turn.diff" && e.diff.convId === convId) setDiffs((prev) => [...prev.filter((d) => d.turn !== e.diff.turn), e.diff].sort((a, b) => a.turn - b.turn));
    });
    return () => { stale = true; unsubscribe(); };
  }, [convId]);
  return { diffs, error };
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
// AIDE's colours, sent along so VS Code is painted in the style picked in Settings
const TOKENS = ["bg-app", "bg", "surface", "surface-2", "border", "text", "text-dim", "accent", "accent-fg"];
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

/** One panel's VS Code window: loaded at launch and never reloaded, so opening it is instant. */
function Frame({ panelId, look, hidden, start, onLoad }: { panelId: string; look: string; hidden: boolean; start: boolean; onLoad: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [foldersChanged, setFoldersChanged] = useState(0);
  useEffect(() => subscribe((e) => { if (e.type === "folders.updated" && e.panelId === panelId) setFoldersChanged((n) => n + 1); }), [panelId]);
  useEffect(() => {
    let stale = false;
    // re-asked when folders or the look change: the server rewrites the workspace file and the open window follows it
    fetch(serverUrl(`/api/panels/${encodeURIComponent(panelId)}/vscode?${look}`))
      .then(async (res) => {
        const body = (await res.json()) as { url?: string; error?: string };
        if (!body.url) throw new Error(body.error ?? `VS Code: ${res.status}`);
        if (!stale) { setUrl(body.url); setError(null); }
      })
      .catch((err: Error) => stale || setError(err.message));
    return () => { stale = true; };
  }, [panelId, foldersChanged, look]);
  return (
    <div className="vscode-frame" hidden={hidden}>
      {url && start && <iframe src={url} title="VS Code" allow="clipboard-read; clipboard-write" onLoad={onLoad} />}
      {(error || !url) && (
        <div className="diff-status-bar" data-overlay role={error ? "alert" : "status"} aria-live="polite" data-error={!!error || undefined}>
          {error ?? "Starting VS Code…"}
        </div>
      )}
    </div>
  );
}

/** Diff mode and VS Code mode share every panel's VS Code window; Diff adds the turn's changes and the chat. */
export default function Workbench({ section = "diff" }: { section?: "diff" | "code" }) {
  const { panels, active } = usePanelsContext();
  const look = useLook();
  // the active panel's window loads first: windows loading the same scripts at once can fail (Chrome: ERR_CACHE_WRITE_FAILURE)
  const [warm, setWarm] = useState(false);
  return (
    <div className="diff">
      <div className="diff-code">
        {panels.map((p) => (
          <Frame key={p.id} panelId={p.id} look={look} hidden={p.id !== active?.id} start={warm || p.id === active?.id} onLoad={() => setWarm(true)} />
        ))}
      </div>
      <DiffPage key={active?.id} visible={section === "diff"} />
    </div>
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

/** The diff on top of the panel's VS Code: kept mounted while hidden, so its state and open file survive. */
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
  const { diffs, error: diffsError } = useTurnDiffs(convId);
  const turns = diffs.filter((d) => d.files.length > 0);
  const compared = useChanges(convId, route?.turn ?? undefined, route);
  const scoped = route?.turn === 0 || route?.turn === -1;
  const diff = scoped ? (compared.diff?.files.length ? compared.diff : undefined) : turns.find((d) => d.turn === route?.turn) ?? (route?.turn ? undefined : turns.at(-1));

  const [phase, setPhase] = useState<"opening" | "ready">("opening");
  const [openError, setOpenError] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const attempt = useRef(0); // the newest open wins; older retry loops stop
  const ready = useRef(false);

  const open = async (d: TurnDiff, f: ChangedFile) => {
    const mine = ++attempt.current;
    setOpenError(null);
    const started = Date.now();
    for (;;) {
      try {
        await api("POST /api/vscode/open-diff", { body: { convId: d.convId, turn: d.turn, folderId: f.folderId, path: f.path } });
        ready.current = true;
        if (mine === attempt.current) setPhase("ready");
        return;
      } catch (err) {
        if (mine !== attempt.current) return;
        // until the window's bridge says hello, the server answers 409: keep trying while VS Code boots
        if (ready.current || Date.now() - started > BOOT_TIMEOUT_MS) return setOpenError((err as Error).message);
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  };

  // a new turn (or conversation) on screen: open its first file, once Diff mode is showing (not while VS Code mode is)
  const shown = diff && `${diff.convId}:${diff.turn}`;
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!visible || !diff || opened.current === shown) return;
    opened.current = shown;
    void open(diff, diff.files[0]!);
  }, [shown, visible]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); setChatOpen((o) => !o); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!visible) return null;
  if (!diff) {
    const waiting = !loaded || (scoped ? compared.loading : convId && !diffs.length && !diffsError);
    if (waiting) return <div className="diff-over diff-empty" />;
    const what = route?.turn === 0 ? "Nothing uncommitted" : route?.turn === -1 ? "This branch matches the base branch" : null;
    return (
      <div className="diff-over diff-empty">
        <EmptyState icon={FileDiff} title={what ?? (route?.turn ? `Turn ${route.turn} changed no files` : "No changes to review yet")}
          text={(scoped ? compared.error : diffsError) ?? "When Claude edits files in a conversation, each turn's changes open here in VS Code, next to the chat."}
          action="Go to the canvas" onAction={() => { location.hash = "#/canvas"; }} />
      </div>
    );
  }

  const status = openError ?? (phase === "opening" ? "Opening the diff…" : null);
  return (
    <>
      {status && (
        <div className="diff-over">
          <div className="diff-status-bar" role={openError ? "alert" : "status"} aria-live="polite"
            data-error={!!openError || undefined} data-overlay={phase !== "ready" || undefined}>
            {status}
          </div>
        </div>
      )}

      {chatOpen ? (
        <aside className="diff-chat" aria-label="Conversation">
          <header className="diff-chat-head">
            <h1 title={conv?.title}>{conv?.title || "Conversation"}</h1>
            {conv && <button className="expand-btn" title="Back to this conversation, full screen" onClick={() => { location.hash = `#/canvas/${conv.id}`; }}><MessageSquare size={18} aria-hidden /> Back to chat</button>}
            <button className="icon-btn" aria-label="Hide chat" title="Hide chat (⇧⌘L)" onClick={() => setChatOpen(false)}><PanelRightClose size={18} aria-hidden /></button>
          </header>
          <Pickers convs={convs} diff={diff} turns={turns} onTurn={(t) => { location.hash = diffHash(diff.convId, t); }} />
          {conv ? <ChatView conv={conv} folders={folders} compact /> : <p className="diff-chat-none">This conversation is closed or on another panel. Reopen it from History to keep chatting.</p>}
        </aside>
      ) : (
        <div className="diff-chat-show">
          {conv && <button className="expand-btn" title="Back to this conversation, full screen" onClick={() => { location.hash = `#/canvas/${conv.id}`; }}><MessageSquare size={18} aria-hidden /> Back to chat</button>}
          <button className="icon-btn" aria-label="Show chat" title="Show chat (⇧⌘L)" onClick={() => setChatOpen(true)}><PanelRightOpen size={18} aria-hidden /></button>
        </div>
      )}
    </>
  );
}
