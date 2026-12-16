import { Bell } from "lucide-react";
import { PanelTabs } from "../panels/PanelTabs";
import type { PanelsState } from "../panels/usePanels";

/** Doubles as the window's title bar in Tauri (drag region; the traffic lights sit in `.brand`). */
export function TopBar(props: { needsYouCount: number; panels: PanelsState }) {
  const waiting = props.needsYouCount > 0;
  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="brand" data-tauri-drag-region>AIDE</div>
      <PanelTabs state={props.panels} />
      <div className="topbar-fill" data-tauri-drag-region />
      <div className="needs-you" data-waiting={waiting || undefined} role="status" aria-live="polite">
        <Bell size={18} strokeWidth={1.75} aria-hidden />
        <span>{waiting ? "Needs you" : "Nothing needs you"}</span>
        {waiting && <span className="count">{props.needsYouCount}</span>}
      </div>
    </header>
  );
}
