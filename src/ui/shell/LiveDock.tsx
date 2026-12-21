import { PanelRightClose, PanelRightOpen } from "lucide-react";
import type { Panel } from "@shared/types";
import { StateBadge } from "../canvas/StateBadge";
import { useConversations } from "../canvas/useConversations";
import type { PanelsState } from "../panels/usePanels";

/** One panel's running conversations, by name. Renders nothing when none run. */
function PanelGroup(props: { panel: Panel; onOpen: (convId: string) => void }) {
  const { convs } = useConversations(props.panel.id);
  const running = convs.filter((c) => c.state === "running");
  if (running.length === 0) return null;
  return (
    <section className="live-group">
      <h3>{props.panel.name}</h3>
      {running.map((c) => (
        <button key={c.id} className="live-row" title={c.title} onClick={() => props.onOpen(c.id)}>
          <StateBadge state={c.state} /><span>{c.title || "New conversation"}</span>
        </button>
      ))}
    </section>
  );
}

/** Right-hand column: conversations that are running right now, grouped by panel. */
export function LiveDock(props: { panels: PanelsState; open: boolean; onToggle: () => void }) {
  if (!props.open) return (
    <aside className="live-dock" data-collapsed>
      <button className="icon-btn" aria-label="Show running conversations" title="Show running conversations" onClick={props.onToggle}><PanelRightOpen size={18} /></button>
    </aside>
  );
  return (
    <aside className="live-dock" aria-label="Running conversations">
      <header className="live-head">
        <b>Running</b>
        <button className="icon-btn" aria-label="Hide running conversations" title="Hide" onClick={props.onToggle}><PanelRightClose size={18} /></button>
      </header>
      {props.panels.panels.map((p) => <PanelGroup key={p.id} panel={p} onOpen={(id) => { props.panels.select(p.id); location.hash = `#/canvas/${id}`; }} />)}
    </aside>
  );
}
