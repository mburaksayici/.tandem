import { Bell, Plus } from "lucide-react";

/** Doubles as the window's title bar in Tauri (drag region; the traffic lights sit in `.brand`). */
export function TopBar(props: { needsYouCount: number }) {
  const waiting = props.needsYouCount > 0;
  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>AIDE</div>
      {/* shortcut: one static panel tab until panels land (Cmd+1..3 are reserved for them) */}
      <div className="tabs" role="tablist" aria-label="Panels">
        <button role="tab" aria-selected="true" className="tab">Panel 1</button>
        <button className="tab-add" aria-label="Add panel" disabled>
          <Plus size={18} aria-hidden />
        </button>
      </div>
      <div className="topbar-fill" data-tauri-drag-region />
      <div className="needs-you" data-waiting={waiting || undefined} role="status" aria-live="polite">
        <Bell size={18} strokeWidth={1.75} aria-hidden />
        <span>{waiting ? "Needs you" : "Nothing needs you"}</span>
        {waiting && <span className="count">{props.needsYouCount}</span>}
      </div>
    </header>
  );
}
