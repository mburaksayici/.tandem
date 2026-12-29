import { keys, mod } from "../lib/keys";
import type { HistoryHit } from "@shared/types";
import { CornerDownLeft, MessagesSquare, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Age, Snippet, Status } from "../history/HitBits";
import { go, readInHistory, useBringBack } from "../history/nav";
import { longEnough, useHistorySearch } from "../history/useHistorySearch";
import { sections } from "../shell/sections";
import "./palette.css";

const TOP = 6; // matches shown; recents are capped lower so "Go to" stays in view
type Item = { kind: "hit"; hit: HistoryHit } | { kind: "go"; section: (typeof sections)[number] };

function PaletteBox({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const query = q.trim();
  const { hits } = useHistorySearch(query, {}, 150);
  const searching = longEnough(query); // shorter: the recent ones stay
  const bringBack = useBringBack();
  const [sel, setSel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const items: Item[] = [
    ...(hits ?? []).slice(0, searching ? TOP : 4).map((hit) => ({ kind: "hit" as const, hit })),
    ...sections.filter((s) => s.label.toLowerCase().includes(query.toLowerCase())).map((section) => ({ kind: "go" as const, section })),
  ];
  useEffect(() => setSel(0), [hits]);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [sel]); // newer Chrome returns a Promise here

  const run = async (item: Item, bring: boolean) => {
    if (item.kind === "go") go(`#/${item.section.id}`);
    else if (!bring) readInHistory(item.hit);
    else {
      try {
        await bringBack(item.hit.conversation);
      } catch (err) {
        return setError((err as Error).message);
      }
    }
    onClose();
  };

  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // pages listen on window (Esc, ⌘↵); the palette owns the keys while open
    if (e.key === "Escape" || (mod(e) && e.key.toLowerCase() === "k")) { e.preventDefault(); onClose(); }
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
    if (e.key === "Enter" && items[sel]) { e.preventDefault(); void run(items[sel], mod(e)); }
  };

  const hitCount = items.filter((i) => i.kind === "hit").length;
  return (
    <div className="pal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pop pal" role="dialog" aria-modal aria-label="Search history and go to">
        <div className="pal-search">
          <Search size={20} aria-hidden />
          <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setError(null); }} onKeyDown={onKey} spellCheck={false}
            placeholder="Search history or jump to a section…" aria-label="Search history or jump to a section"
            role="combobox" aria-expanded aria-controls="pal-list" aria-activedescendant={items.length ? `pal-${sel}` : undefined} />
          <kbd>esc</kbd>
        </div>
        {error && <p className="form-error pal-error" role="alert">{error}</p>}
        <ul className="pal-list" id="pal-list" role="listbox" aria-label="Results" ref={list}>
          {items.map((item, i) => {
            const head = i === 0 && hitCount ? (searching ? "Conversations" : "Recent conversations") : i === hitCount ? "Go to" : null;
            return [
              head && <li key={`h-${head}`} className="pal-head" role="presentation">{head}</li>,
              <li key={item.kind === "hit" ? item.hit.conversation.id : item.section.id} id={`pal-${i}`} role="option"
                aria-selected={i === sel} className="pal-item" onMouseMove={() => i !== sel && setSel(i)}
                onClick={(e) => void run(item, mod(e))}>
                {item.kind === "hit" ? (
                  <>
                    <MessagesSquare size={18} className="pal-icon" aria-hidden />
                    <div className="pal-main">
                      <div className="pal-row">
                        <span className="pal-title">{item.hit.conversation.title || "Untitled conversation"}</span>
                        <Status conv={item.hit.conversation} />
                        <span className="pal-fill" />
                        <span className="pal-panel">{item.hit.panelName}</span>
                        <Age ts={item.hit.conversation.updatedAt} />
                      </div>
                      <div className="pal-sub">{item.hit.snippet ? <Snippet snippet={item.hit.snippet} /> : item.hit.conversation.summary}</div>
                    </div>
                  </>
                ) : (
                  <>
                    <item.section.icon size={18} className="pal-icon" aria-hidden />
                    <span className="pal-title">{item.section.label}</span>
                  </>
                )}
              </li>,
            ];
          })}
          {hits && items.length === 0 && <li className="pal-none" role="presentation">Nothing matches “{query}”.</li>}
        </ul>
        <div className="pal-foot" aria-hidden>
          <span><kbd>↑↓</kbd> move</span>
          <span><kbd><CornerDownLeft size={12} /></kbd> read in History</span>
          <span><kbd>{keys("⌘↵")}</kbd> bring back to canvas</span>
        </div>
      </div>
    </div>
  );
}

/** Opens the palette from a button (the title bar's search field). */
export const openPalette = () => window.dispatchEvent(new Event("tandem:palette"));

/** ⌘K from anywhere: search history, read or bring back a conversation, or jump to a section. */
export function Palette() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mod(e) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((o) => !o); }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("tandem:palette", onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("tandem:palette", onOpen); };
  }, []);
  return open ? <PaletteBox onClose={() => setOpen(false)} /> : null;
}
