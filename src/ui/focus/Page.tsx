import type { Conversation, Feature, Folder, SessionState } from "@shared/types";
import { Focus, LayoutGrid, SquareTerminal, X } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { StateBadge } from "../canvas/StateBadge";
import { ChatView } from "../chat/ChatView";
import { api, subscribe } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "./focus.css";
import { GRID_MAX, move, parseGrid, pickPanes, type Scope } from "./model";

const SCOPE_KEY = "aide.focus.scope", GRID_KEY = "aide.focus.panes", TMUX_KEY = "aide.focus.tmux";
const RANGE = Array.from({ length: GRID_MAX }, (_, i) => i + 1);
const PRESETS = [{ cols: 2, rows: 1 }, { cols: 2, rows: 2 }, { cols: 4, rows: 1 }, { cols: 3, rows: 3 }];
const ALERTS: SessionState[] = ["needs-you", "done"];

/** Open conversations, folders and groups of every panel, kept live; an alert (needs you, done) is remembered until the pane is clicked. */
export function useFocusData(panelIds: string[]) {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [folders, setFolders] = useState<Record<string, Folder[]>>({});
  const [features, setFeatures] = useState<Feature[]>([]);
  const [rank, setRank] = useState<Record<string, number>>({}); // frozen on first sight so routine updates don't reshuffle panes
  const [alerts, setAlerts] = useState<Record<string, SessionState>>({});
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const key = panelIds.join();
  const fail = (err: Error) => setError(err.message);
  const seen = (cs: Conversation[]) => setRank((r) => Object.assign(Object.fromEntries(cs.map((c) => [c.id, c.updatedAt])), r));

  useEffect(() => {
    let stale = false;
    Promise.all(panelIds.map((id) => api("GET /api/panels/:id/conversations", { params: { id } }))).then((all) => {
      if (stale) return;
      setConvs(all.flat());
      seen(all.flat());
      setAlerts((a) => ({ ...Object.fromEntries(all.flat().filter((c) => c.state === "needs-you").map((c) => [c.id, c.state])), ...a }));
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
        if (ALERTS.includes(e.to)) {
          setAlerts((a) => ({ ...a, [e.convId]: e.to }));
          setRank((r) => ({ ...r, [e.convId]: Date.now() }));
          setHidden((h) => { const next = new Set(h); next.delete(e.convId); return next; });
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

  const clear = (id: string) => setAlerts((a) => { if (!a[id]) return a; const { [id]: _, ...rest } = a; return rest; });
  const hide = (id: string) => { clear(id); setHidden((h) => new Set(h).add(id)); };
  return { convs, folders, features, rank, alerts, hidden, setHidden, clear, hide, error };
}

/** Lives in App so alerts are caught while another section is on screen. */
export const FocusContext = createContext<ReturnType<typeof useFocusData> | null>(null);

/** Focus mode: up to five live conversations side by side; one that needs you or finishes comes back and glows until clicked. */
export default function FocusPage() {
  const { panels } = usePanelsContext();
  const data = useContext(FocusContext);
  if (!data) throw new Error("FocusPage outside <FocusContext.Provider>");
  const [scope, setScope] = useState<Scope>(() => (localStorage.getItem(SCOPE_KEY) as Scope | null) ?? "all");
  const [grid, setGrid] = useState(() => parseGrid(localStorage.getItem(GRID_KEY)));
  const [picking, setPicking] = useState(false);
  const [hover, setHover] = useState(grid);
  const [tmux, setTmux] = useState(() => localStorage.getItem(TMUX_KEY) === "1");
  const [prefix, setPrefix] = useState<"" | "ctrl-b" | "q">("");
  const [page, setPage] = useState(0);
  const panesRef = useRef<HTMLDivElement>(null);
  const last = useRef(0);
  const at = useRef(0); // the pane last clicked or focused: a click in a transcript leaves focus on the body
  const land = useRef<number | null>(null); // the pane to focus once a page turn has drawn
  useEffect(() => { localStorage.setItem(SCOPE_KEY, scope); localStorage.setItem(GRID_KEY, `${grid.cols}x${grid.rows}`); localStorage.setItem(TMUX_KEY, tmux ? "1" : "0"); }, [scope, grid, tmux]);

  // a deleted panel or a dissolved group falls back to everything
  const known = scope === "all" || panels.some((p) => scope === `panel:${p.id}`) || data.features.some((f) => scope === `feature:${f.id}`);
  const { panes: shown, page: pg, pages } = pickPanes(data.convs, { scope: known ? scope : "all", rank: data.rank, hidden: data.hidden, max: grid.cols * grid.rows, page });
  const cols = Math.min(grid.cols, shown.length || 1);
  const rows = Math.ceil(shown.length / cols) || 1;
  const nav = useRef({ cols, count: shown.length, pg, pages });
  nav.current = { cols, count: shown.length, pg, pages };
  useEffect(() => setPage(0), [scope, grid.cols, grid.rows]);

  const panes = () => Array.from(panesRef.current?.children ?? []) as HTMLElement[];
  const focusPane = (i: number) => {
    const el = panes()[Math.min(i, panes().length - 1)];
    if (el) (el.querySelector("textarea") ?? el).focus();
  };
  useEffect(() => { if (land.current !== null) focusPane(land.current); land.current = null; }, [pg]);

  // Left and right travel the panes and, past an edge, turn to the next (older) or previous page.
  // tmux mode adds Ctrl+B, then an arrow, o (next), ; (last), or q and a pane number. Capture phase so it works from inside a composer.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let armed: "" | "ctrl-b" | "q" = "";
    const arm = (s: typeof armed) => { armed = s; setPrefix(s); clearTimeout(timer); if (s) timer = setTimeout(() => arm(""), 2000); };
    const current = () => { const i = panes().findIndex((el) => el.contains(document.activeElement)); return i >= 0 ? i : at.current; };
    const go = (i: number) => { last.current = current(); focusPane(i); };
    const travel = (key: string) => {
      const { cols, count, pg, pages } = nav.current;
      const m = move(current(), key, cols, count);
      if (!m.turn) return go(m.i);
      if (pg + m.turn < 0 || pg + m.turn >= pages) return;
      land.current = m.i;
      setPage(pg + m.turn);
    };
    // plain arrows only where they would do nothing else: no field focused, or an empty composer
    const free = (el: Element | null) => !el || el === document.body || (!!panesRef.current?.contains(el) && el.tagName !== "SELECT"
      && !(el as HTMLElement).isContentEditable && !((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value));
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Control" || e.key === "Shift" || e.key === "Alt" || e.key === "Meta") return;
      if (!armed) {
        if (tmux && e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "b") { e.preventDefault(); e.stopPropagation(); arm("ctrl-b"); }
        else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && free(document.activeElement)) { e.preventDefault(); travel(e.key); }
        return;
      }
      const was = armed;
      arm("");
      e.preventDefault(); e.stopPropagation();
      if (was === "q") { if (/^\d$/.test(e.key)) go(+e.key); return; }
      if (e.key === "q") arm("q");
      else if (e.key === "o") go((current() + 1) % nav.current.count);
      else if (e.key === ";") go(last.current);
      else travel(e.key);
    };
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("keydown", onKey, true); clearTimeout(timer); setPrefix(""); };
  }, [tmux]);

  const panelName = (id: string) => panels.find((p) => p.id === id)?.name ?? "";

  return (
    <div className="focus" data-tmux={tmux || undefined}>
      <header className="page-head focus-bar">
        <h1>Focus</h1>
        <select className="focus-scope" aria-label="Show conversations from" value={known ? scope : "all"} onChange={(e) => setScope(e.target.value as Scope)}>
          <option value="all">All projects</option>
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
        <div className="focus-grid">
          <button className="btn-ghost" aria-haspopup="true" aria-expanded={picking} onClick={() => { setHover(grid); setPicking(!picking); }}>
            <LayoutGrid size={18} aria-hidden /> {grid.cols} × {grid.rows}
          </button>
          {picking && (
            <>
              <div className="focus-grid-away" onClick={() => setPicking(false)} />
              <div className="focus-grid-pop" role="dialog" aria-label="Pane grid" onKeyDown={(e) => e.key === "Escape" && setPicking(false)}>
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
        <button className="btn-ghost" aria-pressed={tmux} title="tmux keys: Ctrl+B then an arrow, o, ; or q and a number. Past the grid's edge an arrow turns the page." onClick={() => setTmux(!tmux)}>
          <SquareTerminal size={18} aria-hidden /> tmux
        </button>
        {pages > 1 && <span className="focus-page" title="← and → past the grid's edge turn the page">Page {pg + 1} of {pages}</span>}
        {prefix && <span className="focus-prefix" role="status">{prefix === "q" ? "pane number…" : "Ctrl+B …"}</span>}
        <span className="fill" />
        {data.error && <span className="form-error" role="alert">{data.error}</span>}
        {data.hidden.size > 0 && <button className="btn-ghost" onClick={() => data.setHidden(new Set())}>Show {data.hidden.size} hidden</button>}
      </header>
      {shown.length ? (
        <div ref={panesRef} className="focus-panes" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
          {shown.map((c, i) => (
            <section key={c.id} className="fp" tabIndex={-1} data-alert={data.alerts[c.id]} aria-label={c.title || "New conversation"}
              onPointerDownCapture={() => { at.current = i; data.clear(c.id); }} onFocusCapture={() => { at.current = i; data.clear(c.id); }}>
              <header className="fp-head">
                {tmux && <kbd className="fp-num">{i}</kbd>}
                <StateBadge state={c.state} />
                <h2 title={c.title}>{c.title || "New conversation"}</h2>
                {(!known || scope === "all") && panels.length > 1 && <span className="fp-panel">{panelName(c.panelId)}</span>}
                <button className="icon-btn" aria-label="Hide pane" title="Hide pane: it comes back when it needs you or finishes" onClick={() => data.hide(c.id)}><X size={18} aria-hidden /></button>
              </header>
              <ChatView conv={c} folders={data.folders[c.panelId] ?? []} compact />
            </section>
          ))}
        </div>
      ) : (
        <EmptyState icon={Focus} title="Nothing to focus on" text="Your latest open conversations show here side by side. Start one on the canvas."
          action="Go to the canvas" onAction={() => { location.hash = "#/canvas"; }} />
      )}
    </div>
  );
}
