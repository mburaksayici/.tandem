import { PanelRightClose, PanelRightOpen } from "lucide-react";
import { useState } from "react";
import { StateBadge } from "../canvas/StateBadge";
import { useConversations } from "../canvas/useConversations";
import { ChatView } from "../chat/ChatView";
import type { PanelsState } from "../panels/usePanels";

const SHOWN = 3;

/** Right-hand column: the latest open conversations stacked live, so you watch them without switching pages. */
export function LiveDock(props: { panels: PanelsState; open: boolean; onToggle: () => void }) {
  const { convs } = useConversations(props.panels.active?.id);
  const [focus, setFocus] = useState<string | null>(null);
  const latest = [...convs].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, SHOWN);

  if (!props.open) return (
    <aside className="live-dock" data-collapsed>
      <button className="icon-btn" aria-label="Show live conversations" title="Show live conversations" onClick={props.onToggle}><PanelRightOpen size={18} /></button>
    </aside>
  );
  return (
    <aside className="live-dock" aria-label="Active conversations">
      <header className="live-head">
        <b>Active conversations</b>
        <button className="icon-btn" aria-label="Hide live conversations" title="Hide" onClick={props.onToggle}><PanelRightClose size={18} /></button>
      </header>
      {latest.length === 0 && <p className="live-none">No open conversations.</p>}
      {latest.map((c) => (
        <section key={c.id} className="live-item" data-focus={focus === c.id || undefined} onClick={() => setFocus(c.id)}>
          <header><StateBadge state={c.state} /><span title={c.title}>{c.title || "New conversation"}</span></header>
          <ChatView conv={c} folders={props.panels.folders} compact />
        </section>
      ))}
    </aside>
  );
}
