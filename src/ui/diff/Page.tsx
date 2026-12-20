import type { ChangedFile, Conversation, Folder, TurnDiff } from "@shared/types";
import { FileDiff, MessageSquare, PanelRightClose, PanelRightOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useConversations } from "../canvas/useConversations";
import { ChatView } from "../chat/ChatView";
import { api, serverUrl, subscribe } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "./diff.css";
import { diffHash, parseDiffHash } from "./route";

const fileKey = (f: Pick<ChangedFile, "folderId" | "path">) => `${f.folderId}\0${f.path}`;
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

const htmlTheme = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");

/** The VS Code workbench for the panel: started on first use, then kept (the page itself stays mounted, see App). */
function useVscodeUrl(panelId: string | undefined, folderCount: number, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState(htmlTheme);
  useEffect(() => {
    const watch = new MutationObserver(() => setTheme(htmlTheme()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!panelId || !enabled) return;
    let stale = false;
    // re-asked when folders or the theme change: the server rewrites the workspace file and the open window follows it
    fetch(serverUrl(`/api/panels/${encodeURIComponent(panelId)}/vscode?theme=${theme}`))
      .then(async (res) => {
        const body = (await res.json()) as { url?: string; error?: string };
        if (!body.url) throw new Error(body.error ?? `VS Code: ${res.status}`);
        if (!stale) setUrl(body.url);
      })
      .catch((err: Error) => stale || setError(err.message));
    return () => { stale = true; };
  }, [panelId, folderCount, enabled, theme]);
  return { url, error };
}

function FileRow(props: { file: ChangedFile; selected: boolean; onOpen: () => void }) {
  const { file } = props;
  const slash = file.path.lastIndexOf("/");
  return (
    <li>
      <button className="diff-file" aria-current={props.selected || undefined} title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path} onClick={props.onOpen}>
        <span className="diff-status" data-status={file.status}>{file.status}</span>
        <span className="diff-name">{file.path.slice(slash + 1)}<span className="diff-dir">{slash > 0 ? file.path.slice(0, slash) : ""}</span></span>
        {file.binary ? <span className="diff-num">bin</span> : <span className="diff-num"><span className="add">+{file.added}</span> <span className="del">−{file.removed}</span></span>}
      </button>
    </li>
  );
}

function ChangedFiles(props: { convs: Conversation[]; diff: TurnDiff; turns: TurnDiff[]; folders: Folder[]; selected: string | null; onOpen: (f: ChangedFile) => void; onTurn: (turn: number) => void }) {
  const folderIds = [...new Set(props.diff.files.map((f) => f.folderId))];
  // ↑/↓ walk the list; Enter/Space open (they are buttons)
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLButtonElement>(".diff-file")];
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    e.preventDefault();
  };
  return (
    <nav className="diff-files" aria-label="Changed files" onKeyDown={onKeyDown}>
      <label className="diff-turn">
        <span>Chat</span>
        <select value={props.diff.convId} onChange={(e) => { location.hash = `#/diff/${encodeURIComponent(e.target.value)}`; }}>
          {props.convs.map((c) => <option key={c.id} value={c.id}>{c.title || "New conversation"}</option>)}
        </select>
      </label>
      <label className="diff-turn">
        <span>Turn</span>
        <select value={props.diff.turn} onChange={(e) => props.onTurn(Number(e.target.value))}>
          {props.turns.map((d) => <option key={d.turn} value={d.turn}>{d.turn} · {d.files.length} file{d.files.length === 1 ? "" : "s"}</option>)}
        </select>
      </label>
      {folderIds.map((folderId) => (
        <section key={folderId}>
          {folderIds.length > 1 && <h2 className="diff-folder">{props.folders.find((f) => f.id === folderId)?.name ?? "removed folder"}</h2>}
          <ul>{props.diff.files.filter((f) => f.folderId === folderId).map((f) => <FileRow key={fileKey(f)} file={f} selected={props.selected === fileKey(f)} onOpen={() => props.onOpen(f)} />)}</ul>
        </section>
      ))}
    </nav>
  );
}

export default function DiffPage() {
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
  const diff = turns.find((d) => d.turn === route?.turn) ?? (route?.turn ? undefined : turns.at(-1));

  const vscode = useVscodeUrl(active?.id, folders.length, !!diff);
  const [phase, setPhase] = useState<"starting" | "connecting" | "ready">("starting");
  const [selected, setSelected] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const attempt = useRef(0); // the newest open wins; older retry loops stop
  const ready = useRef(false);

  const open = async (d: TurnDiff, f: ChangedFile) => {
    const mine = ++attempt.current;
    setSelected(fileKey(f));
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

  // a new turn (or conversation) on screen: open its first file
  const shown = diff && `${diff.convId}:${diff.turn}`;
  useEffect(() => { if (diff && vscode.url) void open(diff, diff.files[0]!); }, [shown, vscode.url]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); setChatOpen((o) => !o); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!diff) {
    const waiting = !loaded || (convId && !diffs.length && !diffsError);
    if (waiting) return <div className="diff-empty" />;
    return (
      <div className="diff-empty">
        <EmptyState icon={FileDiff} title={route?.turn ? `Turn ${route.turn} changed no files` : "No changes to review yet"}
          text={diffsError ?? "When Claude edits files in a conversation, each turn's changes open here in VS Code, next to the chat."}
          action="Go to the canvas" onAction={() => { location.hash = "#/canvas"; }} />
      </div>
    );
  }

  const status = vscode.error ?? openError ?? (phase === "starting" ? "Starting VS Code…" : phase === "connecting" ? "Opening the diff…" : null);
  return (
    <div className="diff" data-chat={chatOpen || undefined}>
      <ChangedFiles convs={convs} diff={diff} turns={turns} folders={folders} selected={selected}
        onOpen={(f) => void open(diff, f)} onTurn={(t) => { location.hash = diffHash(diff.convId, t); }} />

      <div className="diff-code">
        {vscode.url && (
          <iframe src={vscode.url} title="VS Code" allow="clipboard-read; clipboard-write"
            onLoad={() => setPhase((p) => (p === "starting" ? "connecting" : p))} />
        )}
        {status && (
          <div className="diff-status-bar" role={vscode.error || openError ? "alert" : "status"} aria-live="polite"
            data-error={!!(vscode.error || openError) || undefined} data-overlay={phase !== "ready" || undefined}>
            {status}
          </div>
        )}
      </div>

      {chatOpen ? (
        <aside className="diff-chat" aria-label="Conversation">
          <header className="diff-chat-head">
            <h1 title={conv?.title}>{conv?.title || "Conversation"}</h1>
            {conv && <button className="icon-btn" aria-label="Open conversation" title="Open this conversation full screen" onClick={() => { location.hash = `#/canvas/${conv.id}`; }}><MessageSquare size={18} aria-hidden /></button>}
            <button className="icon-btn" aria-label="Hide chat" title="Hide chat (⇧⌘L)" onClick={() => setChatOpen(false)}><PanelRightClose size={18} aria-hidden /></button>
          </header>
          {conv ? <ChatView conv={conv} folders={folders} compact /> : <p className="diff-chat-none">This conversation is closed or on another panel. Reopen it from History to keep chatting.</p>}
        </aside>
      ) : (
        <button className="diff-chat-show icon-btn" aria-label="Show chat" title="Show chat (⇧⌘L)" onClick={() => setChatOpen(true)}><PanelRightOpen size={18} aria-hidden /></button>
      )}
    </div>
  );
}
