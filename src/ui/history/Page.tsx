import { keys, mod } from "../lib/keys";
import type { Folder, HistoryHit, Panel } from "@shared/types";
import { History, RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { FolderChips } from "../panels/Folders";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "./history.css";
import { Age, Snippet, Status } from "./HitBits";
import { pendingReadFor, useBringBack } from "./nav";
import { ReadView } from "./ReadView";
import { longEnough, useHistorySearch } from "./useHistorySearch";

const DAY = 864e5;
const RANGES = [
  { id: "any", label: "Any time", days: 0 }, { id: "7d", label: "7 days", days: 7 }, { id: "30d", label: "30 days", days: 30 },
  { id: "6mo", label: "6 months", days: 182 }, { id: "1y", label: "1 year", days: 365 },
] as const;

/** Folders of every panel: history spans panels, the panels context only loads the active one's. */
function useAllFolders(panels: Panel[]) {
  const [folders, setFolders] = useState<Folder[]>([]);
  const ids = panels.map((p) => p.id).join();
  useEffect(() => {
    let stale = false;
    Promise.all(panels.map((p) => api("GET /api/panels/:id/folders", { params: { id: p.id } }))).then(
      (lists) => stale || setFolders(lists.flat()),
      (err: Error) => console.error("[history] folders failed:", err),
    );
    return () => { stale = true; };
  }, [ids]);
  return folders;
}

function Chip(props: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button aria-pressed={props.on} onClick={props.onClick}>{props.children}</button>;
}

/** Removed panels: soft deleted, so their conversations stay searchable here and the panel comes back with one click. */
function useRemovedPanels(live: Panel[]) {
  const [removed, setRemoved] = useState<Panel[]>([]);
  const ids = live.map((p) => p.id).join();
  useEffect(() => { api("GET /api/panels/removed").then(setRemoved, (err: Error) => console.error("[history] removed panels failed:", err)); }, [ids]);
  return removed;
}

export default function HistoryPage() {
  const { panels } = usePanelsContext();
  const removed = useRemovedPanels(panels);
  const folders = useAllFolders(useMemo(() => [...panels, ...removed], [panels, removed]));
  const [q, setQ] = useState("");
  const [panelId, setPanelId] = useState<string>();
  const [folderId, setFolderId] = useState<string>();
  const [range, setRange] = useState<(typeof RANGES)[number]["id"]>("any");
  const from = useMemo(() => {
    const days = RANGES.find((r) => r.id === range)!.days;
    return days ? Date.now() - days * DAY : undefined;
  }, [range]);
  const [deleted, setDeleted] = useState<Set<string>>(new Set());
  const { hits: found, error } = useHistorySearch(q.trim(), { panelId, folderId, from });
  const hits = useMemo(() => found?.filter((h) => !deleted.has(h.conversation.id)) ?? null, [found, deleted]);
  const [sel, setSel] = useState(0);
  const [reading, setReading] = useState<HistoryHit | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const bringBack = useBringBack();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);

  // the palette opens a read view through `#/history/<convId>`
  useEffect(() => {
    const onHash = () => {
      const hit = pendingReadFor(location.hash.split("/")[2]);
      if (!hit) return;
      setReading(hit);
      history.replaceState(null, "", "#/history");
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => setSel(0), [hits]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [sel]); // newer Chrome returns a Promise here
  useEffect(() => { if (!reading) input.current?.focus(); }, [reading]);
  useEffect(() => { // ⌘F / Ctrl+F jumps to the search box
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") { e.preventDefault(); input.current?.focus(); input.current?.select(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const restore = async (hit: HistoryHit) => {
    setBusy(true);
    setActionError(null);
    try {
      await bringBack(hit.conversation);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (hit: HistoryHit) => {
    setBusy(true);
    setActionError(null);
    try {
      await api("DELETE /api/conversations/:id", { params: { id: hit.conversation.id } });
      setDeleted((d) => new Set(d).add(hit.conversation.id));
      setReading(null);
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (reading) {
    return <ReadView hit={reading} folders={folders} busy={busy} error={actionError}
      onBack={() => { setReading(null); setActionError(null); }} onBringBack={() => void restore(reading)} onDelete={() => void remove(reading)} />;
  }

  const onKey = (e: React.KeyboardEvent) => {
    const n = hits?.length ?? 0;
    // with no results, or above the first, the app's arrows take it: the filters, the top bar
    if (e.key === "ArrowDown" && n) { e.preventDefault(); setSel((s) => Math.min(s + 1, n - 1)); }
    if (e.key === "ArrowUp" && sel > 0) { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
    if (e.key === "Enter" && hits?.[sel]) { e.preventDefault(); mod(e) ? void restore(hits[sel]) : setReading(hits[sel]); }
    if (e.key === "Escape" && q) { e.preventDefault(); setQ(""); }
  };

  const panelFolders = folders.filter((f) => !panelId || f.panelId === panelId);
  const filtered = !!(panelId || folderId || from);
  const query = longEnough(q) ? q.trim() : ""; // shorter: the recent ones stay

  return (
    <div className="history">
      <header className="page-head"><div className="page-head-in">
        <h1>History</h1>
        <div className="search hsearch">
          <Search size={18} aria-hidden />
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} autoFocus spellCheck={false}
            placeholder="Search every conversation, open or closed…" aria-label="Search every conversation"
            role="combobox" aria-expanded aria-controls="history-results" aria-activedescendant={hits?.length ? `hit-${sel}` : undefined} />
          <span className="hsearch-keys" aria-hidden><span><kbd>↑↓</kbd> move</span><span><kbd>↵</kbd> read</span><span><kbd>{keys("⌘↵")}</kbd> bring back</span></span>
        </div>
      </div></header>
      <div className="history-top">
        <div className="hfilters">
          <div className="seg" role="group" aria-label="Date range">
            {RANGES.map((r) => <Chip key={r.id} on={range === r.id} onClick={() => setRange(r.id)}>{r.label}</Chip>)}
          </div>
          {panels.length > 1 && (
            <div className="seg" role="group" aria-label="Panel">
              <Chip on={!panelId} onClick={() => { setPanelId(undefined); setFolderId(undefined); }}>All panels</Chip>
              {panels.map((p) => <Chip key={p.id} on={panelId === p.id} onClick={() => { setPanelId(p.id); setFolderId(undefined); }}>{p.name}</Chip>)}
            </div>
          )}
          {removed.length > 0 && (
            <div className="seg" role="group" aria-label="Removed panels">
              {removed.map((p) => (
                <button key={p.id} title={`Bring ${p.name} back to the top bar`}
                  onClick={() => api("POST /api/panels/:id/restore", { params: { id: p.id } }).then(() => setActionError(null), (err: Error) => setActionError(err.message))}>
                  <RotateCcw size={14} aria-hidden /> Bring back {p.name}
                </button>
              ))}
            </div>
          )}
          <select value={folderId ?? ""} onChange={(e) => setFolderId(e.target.value || undefined)} aria-label="Folder">
            <option value="">All folders</option>
            {panelFolders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
      </div>

      <div className="history-body">
        {error && <p className="form-error" role="alert">{error}</p>}
        {actionError && <p className="form-error" role="alert">{actionError}</p>}
        {hits && hits.length > 0 && (
          <p className="hcount" aria-live="polite">
            {query ? `${hits.length}${hits.length === 50 ? "+" : ""} conversation${hits.length === 1 ? " matches" : "s match"} “${query}”` : q.trim() ? "Recent conversations. Type 3 letters to search." : "Recent conversations"}
          </p>
        )}
        {hits?.length === 0 && (query || filtered ? (
          <div className="hnone">
            <p>No conversation matches{query && ` “${query}”`}{filtered ? " with these filters." : ". Try fewer words."}</p>
            {filtered && <button className="btn-ghost" onClick={() => { setPanelId(undefined); setFolderId(undefined); setRange("any"); }}>Clear filters</button>}
          </div>
        ) : (
          <EmptyState icon={History} title="No conversations yet"
            text="Every conversation is kept here, open or closed. Months later you can still find it and bring it back."
            action="Go to the canvas" onAction={() => { location.hash = "#/canvas"; }} />
        ))}
        <ul className="hits" id="history-results" role="listbox" aria-label="Conversations" ref={list}>
          {hits?.map((hit, i) => {
            const c = hit.conversation;
            return (
              <li key={c.id} id={`hit-${i}`} className="hit" role="option" aria-selected={i === sel}
                onMouseMove={() => i !== sel && setSel(i)} onClick={() => setReading(hit)}>
                <div className="hit-top">
                  <span className="hit-title">{c.title || "New conversation"}</span>
                  <Status conv={c} />
                  <span className="hit-fill" />
                  {panels.length + removed.length > 1 && <span className="hit-panel">{hit.panelName}</span>}
                  <FolderChips folders={c.folderIds.flatMap((id) => folders.filter((f) => f.id === id))} max={1} />
                  <Age ts={c.updatedAt} />
                </div>
                {c.summary && <p className="hit-summary">{c.summary.replace(/`/g, "")}</p>}
                {hit.snippet && (query || !c.summary) && <p className="hit-snippet"><Snippet snippet={hit.snippet} /></p>}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
