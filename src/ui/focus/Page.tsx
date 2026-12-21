import type { Conversation, Feature, Folder, SessionState } from "@shared/types";
import { Focus, X } from "lucide-react";
import { createContext, useContext, useEffect, useState } from "react";
import { StateBadge } from "../canvas/StateBadge";
import { ChatView } from "../chat/ChatView";
import { api, subscribe } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "./focus.css";
import { MAX_PANES, pickPanes, type Scope } from "./model";

const SCOPE_KEY = "aide.focus.scope", PANES_KEY = "aide.focus.panes";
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
  const [max, setMax] = useState(() => Number(localStorage.getItem(PANES_KEY)) || MAX_PANES);
  useEffect(() => { localStorage.setItem(SCOPE_KEY, scope); localStorage.setItem(PANES_KEY, String(max)); }, [scope, max]);

  // a deleted panel or a dissolved group falls back to everything
  const known = scope === "all" || panels.some((p) => scope === `panel:${p.id}`) || data.features.some((f) => scope === `feature:${f.id}`);
  const shown = pickPanes(data.convs, { scope: known ? scope : "all", rank: data.rank, hidden: data.hidden, max });
  const panelName = (id: string) => panels.find((p) => p.id === id)?.name ?? "";

  return (
    <div className="focus">
      <header className="focus-bar">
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
        <span className="focus-label" id="focus-panes-label">Panes</span>
        <div className="focus-seg" role="group" aria-labelledby="focus-panes-label">
          {Array.from({ length: MAX_PANES }, (_, i) => i + 1).map((n) => <button key={n} aria-pressed={max === n} onClick={() => setMax(n)}>{n}</button>)}
        </div>
        <span className="fill" />
        {data.error && <span className="form-error" role="alert">{data.error}</span>}
        {data.hidden.size > 0 && <button className="btn-ghost" onClick={() => data.setHidden(new Set())}>Show {data.hidden.size} hidden</button>}
      </header>
      {shown.length ? (
        <div className="focus-panes" style={{ gridTemplateColumns: `repeat(${shown.length}, minmax(0, 1fr))` }}>
          {shown.map((c) => (
            <section key={c.id} className="fp" data-alert={data.alerts[c.id]} aria-label={c.title || "New conversation"}
              onPointerDownCapture={() => data.clear(c.id)} onFocusCapture={() => data.clear(c.id)}>
              <header className="fp-head">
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
