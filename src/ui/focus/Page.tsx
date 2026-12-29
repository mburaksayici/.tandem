import { keys as shortcut } from "../lib/keys";
import type { Conversation, Feature, Folder, SessionState } from "@shared/types";
import { ChevronLeft, ChevronRight, Focus, Keyboard, LayoutGrid, Maximize2, Minimize2, Plus, X } from "lucide-react";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Choice, NewConversation, startIn, type Started } from "../canvas/NewConversation";
import { StateBadge } from "../canvas/StateBadge";
import { ConvTitle } from "../chat/ConvTitle";
import { ChatView } from "../chat/ChatView";
import { isDictating } from "../chat/Dictation";
import { api, subscribe } from "../lib/api";
import { draftAt, getDraft, NEW, onTalk } from "../lib/drafts";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "../canvas/canvas.css"; // the .expanded overlay
import "./focus.css";
import { autoGrid, GRID_MAX, move, parseGrid, pickPanes, type Scope } from "./model";

const SCOPE_KEY = "tandem.focus.scope", GRID_KEY = "tandem.focus.grid", OLD_GRID_KEY = "tandem.focus.panes", ALERTS_KEY = "tandem.alerts";
// earlier versions saved the default 5x1 by themselves, so that one is not a choice
const savedGrid = () => { const old = localStorage.getItem(OLD_GRID_KEY); return parseGrid(localStorage.getItem(GRID_KEY) ?? (old === "5x1" ? null : old)); };
const RANGE = Array.from({ length: GRID_MAX }, (_, i) => i + 1);
const PRESETS = [{ cols: 2, rows: 1 }, { cols: 2, rows: 2 }, { cols: 4, rows: 1 }, { cols: 3, rows: 3 }];
const ALERTS: SessionState[] = ["needs-you", "done", "error"];
const NO_FOLDERS: Folder[] = []; // stable, so a pane whose folders are still loading stays memoized
const latest = (c: Conversation) => Math.max(c.updatedAt, draftAt(c.id)); // typing counts as activity

/** Open conversations, folders and groups of every panel, kept live; an alert (needs you, done, failed) is remembered, over restarts too, until the conversation is looked at or works on. Also the scope, which the panel tabs set. */
export function useFocusData(panelIds: string[]) {
  const [scope, setScope] = useState<Scope>(() => (localStorage.getItem(SCOPE_KEY) as Scope | null) ?? "all");
  useEffect(() => localStorage.setItem(SCOPE_KEY, scope), [scope]);
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [folders, setFolders] = useState<Record<string, Folder[]>>({});
  const [features, setFeatures] = useState<Feature[]>([]);
  const [rank, setRank] = useState<Record<string, number>>({}); // frozen on first sight so panes stay put; "Newest first" refreshes it
  const [alerts, setAlerts] = useState<Record<string, SessionState>>(() => JSON.parse(localStorage.getItem(ALERTS_KEY) ?? "{}"));
  useEffect(() => localStorage.setItem(ALERTS_KEY, JSON.stringify(alerts)), [alerts]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const [talking, setTalking] = useState<string | null>(null); // last typed, dictated or sent in: holds the first pane until the user talks in another
  const talkingRef = useRef(talking);
  talkingRef.current = talking;
  useEffect(() => onTalk((id) => {
    if (talkingRef.current === id) return; // every keystroke comes here
    setTalking(id);
    setRank((r) => ({ ...r, [id]: Date.now() })); // second, not back to its old place, once the user talks in another
  }), []);
  const [error, setError] = useState<string | null>(null);
  const key = panelIds.join();
  const fail = (err: Error) => setError(err.message);
  const seen = (cs: Conversation[]) => setRank((r) => (cs.every((c) => c.id in r) ? r : { ...Object.fromEntries(cs.map((c) => [c.id, latest(c)])), ...r }));

  useEffect(() => {
    if (!panelIds.length) return; // still loading: no reason to drop the saved alerts
    let stale = false;
    Promise.all(panelIds.map((id) => api("GET /api/panels/:id/conversations", { params: { id } }))).then((all) => {
      if (stale) return;
      setConvs(all.flat());
      seen(all.flat());
      setAlerts((a) => Object.fromEntries(all.flat().filter((c) => c.state === "needs-you" || a[c.id] === c.state).map((c) => [c.id, c.state]))); // closed or moved on since: no longer news
    }, fail);
    panelIds.forEach((id) => api("GET /api/panels/:id/folders", { params: { id } }).then((f) => stale || setFolders((p) => ({ ...p, [id]: f })), fail));
    const unsubscribe = subscribe((e) => {
      if (e.type === "conversation.updated" && panelIds.includes(e.conversation.panelId)) {
        const c = e.conversation;
        seen([c]);
        setConvs((prev) => (c.status === "closed" ? prev.filter((p) => p.id !== c.id) : prev.some((p) => p.id === c.id) ? prev.map((p) => (p.id === c.id ? c : p)) : [...prev, c]));
      }
      if (e.type === "state.changed") {
        setConvs((prev) => prev.map((c) => (c.id === e.convId ? { ...c, state: e.to } : c)));
        if (e.to === "running") clear(e.convId); // answered or sent on, wherever that was
        if (ALERTS.includes(e.to)) {
          setAlerts((a) => ({ ...a, [e.convId]: e.to }));
          if (hiddenRef.current.has(e.convId)) { // a hidden pane comes back at the front, behind the one being talked in; a shown one glows where it is
            setRank((r) => ({ ...r, [e.convId]: Date.now() }));
            setHidden((h) => { const next = new Set(h); next.delete(e.convId); return next; });
          }
        }
      }
      if (e.type === "folders.updated") setFolders((p) => ({ ...p, [e.panelId]: e.folders }));
    });
    return () => { stale = true; unsubscribe(); };
  }, [key]);

  // groups follow their members, as on the canvas
  const memberKey = convs.map((c) => c.featureId).join();
  useEffect(() => {
    let stale = false;
    Promise.all(panelIds.map((id) => api("GET /api/panels/:id/features", { params: { id } }))).then((f) => stale || setFeatures(f.flat()), fail);
    return () => { stale = true; };
  }, [key, memberKey]);

  // stable, so memoized panes skip re-rendering when another conversation changes
  const clear = useCallback((id: string) => setAlerts((a) => { if (!a[id]) return a; const { [id]: _, ...rest } = a; return rest; }), []);
  const hide = useCallback((id: string) => { clear(id); setTalking((t) => (t === id ? null : t)); setHidden((h) => new Set(h).add(id)); }, [clear]);
  const reorder = () => setRank(Object.fromEntries(convs.map((c) => [c.id, latest(c)])));
  return { scope, setScope, convs, folders, features, rank, talking, alerts, hidden, setHidden, clear, hide, reorder, error };
}

/** Lives in App so alerts are caught while another section is on screen. */
export const FocusContext = createContext<ReturnType<typeof useFocusData> | null>(null);

/** The conversation on screen counts as looked at, once the window has the focus: its alert goes. */
export function useSeen(convId: string | undefined) {
  const data = useContext(FocusContext);
  const alert = convId && data?.alerts[convId], clear = data?.clear;
  useEffect(() => {
    if (!alert || !clear) return;
    const look = () => { if (document.hasFocus()) clear(convId); };
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [convId, alert, clear]);
}

/** One conversation in the grid. Memoized: an event elsewhere must not re-render every pane's transcript. */
const Pane = memo(function Pane(props: { conv: Conversation; index: number; alert?: SessionState; panel?: string; folders: Folder[];
  at: React.RefObject<number>; onClear: (id: string) => void; onHide: (id: string) => void;
  zoomed: boolean; covered: boolean; onZoom: (id: string | null) => void }) {
  const { conv: c, index: i } = props;
  const zoom = () => props.onZoom(props.zoomed ? null : c.id);
  const touch = () => { props.at.current = i; props.onClear(c.id); };
  return (
    <section className="fp" tabIndex={-1} data-alert={props.alert} data-zoomed={props.zoomed || undefined} inert={props.covered} aria-label={c.title || "New conversation"} onPointerDownCapture={touch} onFocusCapture={touch}
      onKeyDown={(e) => {
        // Esc steps out of the text so arrows travel; Enter steps back in. Open pickers stop Esc before it gets here.
        // On the pane itself, Space starts or stops dictating, and Enter while dictating sends what was said, as the pane's own buttons do.
        // F enlarges the pane to the whole grid and back, as a video player's full screen; Esc on an enlarged pane also puts it back.
        const pane = e.currentTarget, on = e.target === pane;
        if (e.key === "Escape" && e.target instanceof HTMLTextAreaElement) pane.focus();
        else if (on && e.key === "Escape" && props.zoomed) props.onZoom(null);
        else if (on && e.key.toLowerCase() === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); zoom(); }
        else if (on && e.key === " ") { e.preventDefault(); if (!e.repeat) pane.querySelector<HTMLElement>(".composer-mic")?.click(); }
        else if (on && e.key === "Enter") { e.preventDefault(); if (isDictating(c.id)) pane.querySelector<HTMLElement>(".composer-send")?.click(); else pane.querySelector("textarea")?.focus(); }
      }}>
      <header className="fp-head">
        <StateBadge state={c.state} />
        <ConvTitle conv={c} as="h2" />
        {props.panel && <span className="fp-panel">{props.panel}</span>}
        <button className="icon-btn" aria-label={props.zoomed ? "Back to the grid" : "Enlarge pane"} title={props.zoomed ? "Back to the grid (Esc)" : "Enlarge pane (F)"} onClick={zoom}>
          {props.zoomed ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
        </button>
        <button className="icon-btn" aria-label="Hide pane" title="Hide until it needs you or finishes" onClick={() => props.onHide(c.id)}><X size={14} aria-hidden /></button>
      </header>
      <ChatView conv={c} folders={props.folders} compact latestOnly side={props.zoomed} />
    </section>
  );
});

/** Focus mode: up to five live conversations side by side; one that needs you or finishes comes back and glows until clicked. */
export default function FocusPage() {
  const { panels, active, folders, select } = usePanelsContext();
  const data = useContext(FocusContext);
  if (!data) throw new Error("FocusPage outside <FocusContext.Provider>");
  const { scope } = data;
  const [chosen, setChosen] = useState(savedGrid);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(() => document.querySelector("main.content")?.clientWidth ?? innerWidth);
  useEffect(() => { const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width)); ro.observe(root.current!); return () => ro.disconnect(); }, []);
  const grid = chosen ?? autoGrid(width);
  const setGrid = (g: { cols: number; rows: number }) => { setChosen(g); localStorage.setItem(GRID_KEY, `${g.cols}x${g.rows}`); };
  const [picking, setPicking] = useState(false);
  const [hover, setHover] = useState(grid);
  const [keys, setKeys] = useState(false); // the key guide: opens when asked, never by itself
  const [page, setPage] = useState(0);
  const [first, setFirst] = useState(data.talking);
  if (first !== data.talking) { setFirst(data.talking); setPage(0); } // while rendering, so a pane typed in on a later page is never unmounted
  const [zoom, setZoom] = useState<string | null>(null); // the enlarged pane; the others stay drawn under it, so they keep their place
  const [composing, setComposing] = useState(() => !!getDraft(NEW)); // a half-written new conversation reopens
  const [group, setGroup] = useState(""); // the new conversation's group, "" = none
  const panesRef = useRef<HTMLDivElement>(null);
  const newBtn = useRef<HTMLButtonElement>(null);
  const at = useRef(0); // the pane last clicked or focused: a click in a transcript leaves focus on the body
  const land = useRef<number | null>(null); // the pane to focus once a page turn has drawn

  // a deleted panel or a dissolved group falls back to everything
  const known = scope === "all" || panels.some((p) => scope === `panel:${p.id}`) || data.features.some((f) => scope === `feature:${f.id}`);
  const { panes: shown, elsewhere, page: pg, pages } = pickPanes(data.convs, { scope: known ? scope : "all", rank: data.rank, hidden: data.hidden, max: grid.cols * grid.rows, page, talking: data.talking });
  const cols = Math.min(grid.cols, shown.length || 1);
  const rows = Math.ceil(shown.length / cols) || 1;
  const zoomed = shown.some((c) => c.id === zoom) ? zoom : null; // a pane closed, hidden or paged away is not enlarged
  const nav = useRef({ cols, count: shown.length, pg, pages, zoomed });
  nav.current = { cols, count: shown.length, pg, pages, zoomed };
  useEffect(() => setPage(0), [scope, grid.cols, grid.rows]);
  useEffect(() => { if (data.talking) at.current = 0; }, [data.talking]);

  const panes = () => Array.from(panesRef.current?.children ?? []) as HTMLElement[];
  // a pane the browser moves loses its scroll: read it before the new order is drawn, put it back after
  const order = shown.map((c) => c.id).join(), drawn = useRef(order);
  const scrolls = drawn.current === order ? [] : panes().map((el) => el.querySelector(".chat-scroll")).map((el) => ({ el, top: el?.scrollTop ?? 0 }));
  useLayoutEffect(() => { drawn.current = order; scrolls.forEach(({ el, top }) => { if (el?.isConnected) el.scrollTop = top; }); }, [order]);
  const focusPane = (i: number) => {
    const el = panes()[Math.min(i, panes().length - 1)];
    const t = el?.querySelector("textarea");
    (t && !t.value ? t : el)?.focus(); // a pane with a draft takes focus itself, so the arrows keep travelling
  };
  useEffect(() => { if (land.current !== null) focusPane(land.current); land.current = null; }, [pg]);

  // Arrows travel the panes; left and right past an edge turn to the next (older) or previous page.
  // Capture phase so it works from inside an empty composer.
  useEffect(() => {
    const current = () => { const i = panes().findIndex((el) => el.contains(document.activeElement)); return i >= 0 ? i : at.current; };
    /** false = nothing that way: the app's arrows take it (left of the first pane is the sidebar). */
    const travel = (key: string) => {
      const { cols, count, pg, pages, zoomed } = nav.current;
      if (zoomed) return false; // an enlarged pane is alone: the arrows leave for the bar and sidebar
      const i = current(), m = move(i, key, cols, count);
      if (!m.turn && m.i === i && panes()[i]?.contains(document.activeElement)) { // off the top row: "New conversation" first; off the bottom: the page's controls
        if (key !== "ArrowUp" || !newBtn.current || newBtn.current.disabled) return false;
        newBtn.current.focus();
        return true;
      }
      if (!m.turn) { focusPane(m.i); return true; }
      if (pg + m.turn < 0 || pg + m.turn >= pages) return false;
      land.current = m.i;
      setPage(pg + m.turn);
      return true;
    };
    // plain arrows only where they would do nothing else: no field focused, or an empty composer
    const free = (el: Element | null) => !el || el === document.body || (!!panesRef.current?.contains(el) && el.tagName !== "SELECT"
      && !(el as HTMLElement).isContentEditable && !((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value && !el.readOnly));
    const onKey = (e: KeyboardEvent) => {
      if (e.key.startsWith("Arrow") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && free(document.activeElement) && travel(e.key)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const closeKeys = () => setKeys(false);

  // the new conversation joins a group of the active panel, at first the one Focus shows
  const groups = data.features.filter((f) => f.panelId === active?.id);
  const compose = () => { setGroup(groups.find((f) => scope === `feature:${f.id}`)?.id ?? ""); setComposing(true); };

  // N or C (tmux's new window) outside a text field, or ⌘N / Ctrl+N anywhere as on the canvas: a new conversation. e.code: any keyboard layout
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || !!el?.isContentEditable;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.code === "KeyN" || e.code === "KeyC") && !typing;
      const chord = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === "KeyN";
      if (!active || composing || e.defaultPrevented || !(plain || chord)) return;
      e.preventDefault();
      compose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // the new conversation is the freshest, so it takes the first pane (the only one in 1x1)
  const create = async (...started: Started) => {
    await startIn(active!.id, group, ...started);
    setPage(0);
    setComposing(false);
  };

  // the panel tabs follow the picker: a panel or group selects its panel
  const pick = (s: Scope) => {
    data.setScope(s);
    const panelId = s.startsWith("panel:") ? s.slice(6) : data.features.find((f) => s === `feature:${f.id}`)?.panelId;
    if (panelId) select(panelId);
  };

  const panelName = (id: string) => panels.find((p) => p.id === id)?.name ?? "";

  return (
    <div className="focus" ref={root}>
      <header className="page-head focus-bar">
        <h1>Focus</h1>
        <select className="focus-scope" aria-label="Show conversations from" value={known ? scope : "all"} onChange={(e) => pick(e.target.value as Scope)}>
          <option value="all">All panels</option>
          {panels.map((p) => {
            const groups = data.features.filter((f) => f.panelId === p.id);
            return (
              <optgroup key={p.id} label={p.name}>
                <option value={`panel:${p.id}`}>{p.name}: all</option>
                {groups.map((f) => <option key={f.id} value={`feature:${f.id}`}>{f.name}</option>)}
              </optgroup>
            );
          })}
        </select>
        {pages > 1 && (
          <span className="focus-page" data-waiting={elsewhere.some((c) => c.state === "needs-you") || undefined}>
            <button className="icon-btn" aria-label="Previous page" title="Previous page (← past the first pane)" disabled={pg === 0} onClick={() => setPage(pg - 1)}><ChevronLeft size={16} aria-hidden /></button>
            {pg + 1} of {pages}
            <button className="icon-btn" aria-label="Next page" title="Next page (→ past the last pane)" disabled={pg + 1 === pages} onClick={() => setPage(pg + 1)}><ChevronRight size={16} aria-hidden /></button>
            {elsewhere.some((c) => c.state === "needs-you") && <span>Needs you on another page</span>}
          </span>
        )}
        <span className="fill" />
        {data.error && <span className="form-error" role="alert">{data.error}</span>}
        <div className="focus-grid">
          <button className="head-btn" aria-haspopup="true" aria-label={`Panes: ${grid.cols} across, ${grid.rows} down`} title={`Panes: ${grid.cols} across, ${grid.rows} down`} aria-expanded={picking} onClick={() => { setHover(grid); setPicking(!picking); }}>
            <LayoutGrid size={16} aria-hidden /> {grid.cols} × {grid.rows}
          </button>
          {picking && (
            <>
              <div className="focus-grid-away" onClick={() => setPicking(false)} />
              <div className="pop focus-grid-pop" role="dialog" aria-label="Number of panes" onKeyDown={(e) => e.key === "Escape" && setPicking(false)}>
                <div className="focus-presets">
                  {PRESETS.map((g) => <button key={`${g.cols}x${g.rows}`} className="btn-ghost" onClick={() => { setGrid(g); setPicking(false); }}>{g.cols}×{g.rows}</button>)}
                </div>
                <div className="focus-cells" onMouseLeave={() => setHover(grid)}>
                  {RANGE.flatMap((r) => RANGE.map((c) => (
                    <button key={`${c}x${r}`} aria-label={`${c} columns by ${r} rows`} data-on={c <= hover.cols && r <= hover.rows ? "" : undefined}
                      onMouseEnter={() => setHover({ cols: c, rows: r })} onFocus={() => setHover({ cols: c, rows: r })}
                      onClick={() => { setGrid({ cols: c, rows: r }); setPicking(false); }} />
                  )))}
                </div>
                <p className="focus-grid-size">{hover.cols} × {hover.rows}: {hover.cols * hover.rows} panes</p>
              </div>
            </>
          )}
        </div>
        <div className="focus-grid">
          <button className="head-btn head-icon" aria-haspopup="true" aria-label="Keyboard in Focus" aria-expanded={keys} title="Keyboard help" onClick={() => (keys ? closeKeys() : setKeys(true))}>
            <Keyboard size={16} aria-hidden />
          </button>
          {keys && (
            <>
              <div className="focus-grid-away" onClick={closeKeys} />
              <div className="pop focus-grid-pop focus-keys" role="dialog" aria-label="Keyboard in Focus" onKeyDown={(e) => e.key === "Escape" && closeKeys()}>
                <ul>
                  <li><span><kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd></span><span>Move between panes. Past an edge, go to the next page.</span></li>
                  <li><span><kbd>N</kbd> <kbd>C</kbd></span><span>New conversation. While typing, use <kbd>{shortcut("⌘N")}</kbd>.</span></li>
                  <li><span><kbd>Esc</kbd></span><span>Leave the reply box, so the arrows move again.</span></li>
                  <li><span><kbd>Enter</kbd></span><span>Go back into the reply box.</span></li>
                  <li><span><kbd>F</kbd></span><span>Enlarge the pane, or put it back.</span></li>
                  <li><span><kbd>Space</kbd></span><span>Start or stop dictating. <kbd>Enter</kbd> sends what you said.</span></li>
                </ul>
                <div className="focus-keys-actions">
                  <button className="btn-ghost" autoFocus onClick={closeKeys}>Got it</button>
                </div>
              </div>
            </>
          )}
        </div>
        <button className="head-btn" title="Put the most recently active conversations first" onClick={() => { data.reorder(); setPage(0); }}>Newest first</button>
        {data.hidden.size > 0 && <button className="head-btn" onClick={() => data.setHidden(new Set())}>Show {data.hidden.size} hidden</button>}
        <button ref={newBtn} className="btn-ghost" disabled={!active} title="New conversation (N or C)" aria-keyshortcuts="N C" onClick={compose}><Plus size={16} aria-hidden /> New conversation</button>
      </header>
      {shown.length ? (
        <div ref={panesRef} className="focus-panes" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
          {shown.map((c, i) => (
            <Pane key={c.id} conv={c} index={i} alert={data.alerts[c.id]} panel={(!known || scope === "all") && panels.length > 1 ? panelName(c.panelId) : undefined}
              folders={data.folders[c.panelId] ?? NO_FOLDERS} at={at} onClear={data.clear} onHide={data.hide}
              zoomed={zoomed === c.id} covered={!!zoomed && zoomed !== c.id} onZoom={setZoom} />
          ))}
        </div>
      ) : (
        <EmptyState icon={Focus} {...data.hidden.size
          ? { title: `${data.hidden.size} hidden`, text: "A hidden conversation comes back by itself when it needs you or finishes.", action: "Show them", onAction: () => data.setHidden(new Set()) }
          : known && scope !== "all"
          ? { title: "No open conversations here", text: "Other panels or groups may have some.", action: "Show all panels", onAction: () => pick("all") }
          : { title: "No open conversations", text: "Your latest open conversations appear here side by side.", action: "New conversation", onAction: compose }} />
      )}
      {composing && (
        <div className="expanded" data-fill>
          <div className="expanded-box">
            <NewConversation folders={folders} onCreate={create} onCancel={() => setComposing(false)} onConnectFolders={() => { location.hash = "#/canvas"; }}>
              {groups.length > 0 && <Choice legend="Group" items={[{ id: "", name: "None" }, ...groups]} chosen={group} onChoose={setGroup} />}
            </NewConversation>
          </div>
        </div>
      )}
    </div>
  );
}
