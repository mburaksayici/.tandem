import { PANEL_KEY, panelMod } from "../lib/keys";
import { Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import "./panels.css";
import { MAX_PANELS, type PanelsState } from "./usePanels";
import { px } from "../lib/px";

export interface PanelScope { all: boolean; pick: (panelId: string | null) => void }

/** "Mobile app" -> "MA", for the rail. */
const initials = (name: string) => (name.match(/[\p{L}\p{N}]+/gu) ?? ["?"]).slice(0, 2).map((w) => [...w][0]).join("").toUpperCase();

/**
 * Panel tabs in the top bar. Cmd+1..4 switch, double-click renames, right-click or × removes (soft: History restores it).
 * In Focus (`focus` set) a tab also scopes the panes to its panel, and an "All" tab shows every panel's.
 * In Channels (`news` set) they stand in the sidebar's rail as initials, with a number while agents wait there and a dot for anything else new.
 */
export function PanelTabs({ state, focus, news }: { state: PanelsState; focus?: PanelScope; news?: (panelId: string) => { waiting: number; unread: boolean } }) {
  const { panels, active } = state;
  const select = (id: string) => { state.select(id); focus?.pick(id); };
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; left: number; top?: number; confirm: boolean; error?: string } | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!panelMod(e) || e.shiftKey || !/^Digit[1-4]$/.test(e.code)) return;
      const target = panels[Number(e.code.slice(5)) - 1];
      if (!target) return;
      e.preventDefault();
      select(target.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panels, state.select, focus]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest(".tab-menu")) setMenu(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", close); };
  }, [menu]);

  const openMenu = (id: string, el: Element, confirm: boolean) => {
    const r = el.closest(".tab")!.getBoundingClientRect();
    setMenu(news ? { id, left: px(r.right) + 8, top: px(r.top), confirm } : { id, left: px(r.left), confirm });
  };

  const commitRename = (id: string, name: string) => {
    setRenaming(null);
    const trimmed = name.trim().slice(0, 80);
    if (trimmed && trimmed !== panels.find((p) => p.id === id)?.name) state.rename(id, trimmed).catch((err: Error) => setAddError(err.message));
  };

  const remove = (id: string) =>
    state.remove(id).then(() => setMenu(null), (err: Error) => setMenu((m) => m && { ...m, error: err.message }));

  const menuPanel = panels.find((p) => p.id === menu?.id);

  return (
    <div className={news ? "tabs panel-rail" : "tabs"} role="tablist" aria-orientation={news && "vertical"} aria-label="Panels">
      {focus && panels.length > 1 && (
        <div className="tab" role="tab" aria-selected={focus.all} tabIndex={0} title="Show conversations from every panel"
          onClick={() => focus.pick(null)} onKeyDown={(e) => e.key === "Enter" && focus.pick(null)}>
          <span className="tab-name">All</span>
        </div>
      )}
      {panels.map((p, i) => (
        <div key={p.id} className="tab" role="tab" aria-selected={!focus?.all && p.id === active?.id} tabIndex={0}
          title={`${p.name}  ${PANEL_KEY}${i + 1}`}
          onClick={() => select(p.id)}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget === e.target && select(p.id)}
          onDoubleClick={() => setRenaming(p.id)}
          onContextMenu={(e) => { e.preventDefault(); openMenu(p.id, e.currentTarget, false); }}>
          {renaming === p.id ? (
            <input className="tab-rename" autoFocus defaultValue={p.name} aria-label="Panel name" maxLength={80}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => commitRename(p.id, e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (e.key === "Escape") setRenaming(null);
              }} />
          ) : (
            <span className="tab-name" aria-label={p.name}>{news ? initials(p.name) : p.name}</span>
          )}
          {news && <PanelNews {...news(p.id)} />}
          {!news && panels.length > 1 && renaming !== p.id && (
            <button className="tab-close" aria-label={`Remove ${p.name}`}
              onClick={(e) => { e.stopPropagation(); openMenu(p.id, e.currentTarget, true); }}>
              <X size={14} aria-hidden />
            </button>
          )}
        </div>
      ))}
      <button className="tab-add" aria-label="Add panel" title={panels.length >= MAX_PANELS ? `Up to ${MAX_PANELS} panels` : "Add panel"}
        disabled={panels.length >= MAX_PANELS}
        onClick={() => { setAddError(null); state.add().catch((err: Error) => setAddError(err.message)); }}>
        <Plus size={18} aria-hidden />
      </button>
      {addError && <span className="tab-error" role="alert">{addError}</span>}

      {menu && menuPanel && (
        <div className="pop tab-menu" role="menu" style={{ left: menu.left, top: menu.top }}>
          {menu.confirm ? (
            <>
              <p>Remove <b>{menuPanel.name}</b>? Close its open conversations first. Then you can bring the panel back from History at any time. Your files are not touched.</p>
              {menu.error && <p className="tab-menu-error" role="alert">{menu.error}</p>}
              <div className="tab-menu-row">
                <button className="btn-ghost" onClick={() => setMenu(null)}>Cancel</button>
                <button className="btn-danger" autoFocus onClick={() => remove(menuPanel.id)}>Remove panel</button>
              </div>
            </>
          ) : (
            <>
              <button role="menuitem" onClick={() => { setMenu(null); setRenaming(menuPanel.id); }}>Rename</button>
              <button role="menuitem" disabled={panels.length === 1} onClick={() => setMenu({ ...menu, confirm: true })}>Remove…</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const PanelNews = ({ waiting, unread }: { waiting: number; unread: boolean }) =>
  waiting ? <span className="side-badge" aria-label={`${waiting} ${waiting === 1 ? "needs" : "need"} you`}>{waiting}</span> : unread ? <span className="rail-dot" role="img" aria-label="New activity" /> : null;
