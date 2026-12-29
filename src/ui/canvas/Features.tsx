import type { GroupProposal } from "@shared/api";
import type { AgentKind, Feature } from "@shared/types";
import { useReactFlow, ViewportPortal } from "@xyflow/react";
import { Maximize2, Plus, Ungroup } from "lucide-react";
import { useRef, useState } from "react";
import { AGENTS, agentOf } from "../chat/agents";
import { CARD_W, FocusRing, type CardNode } from "./Card";
import { arrange, type Pt } from "./lasso";
import { count } from "../lib/count";
import { px } from "../lib/px";

export const BOX_PAD = 44;
export const BOX_TOP = 72; // room for the label above the cards
/** Every card in a tidy spot: a block per feature (framed) plus one for the ungrouped, newest block first. */
export function tidyLayout<C extends { id: string; featureId?: string | null; updatedAt: number; x: number; y: number }>(convs: C[], cardH: number, aspect: number): C[] {
  const blocks = new Map<string, string[]>(); // feature id ("" = none) -> cards newest first; first seen = newest block
  for (const c of [...convs].sort((a, b) => b.updatedAt - a.updatedAt)) blocks.set(c.featureId ?? "", [...(blocks.get(c.featureId ?? "") ?? []), c.id]);
  const at = arrange([...blocks].map(([f, ids]) => ({ ids, boxed: !!f })), { w: CARD_W, h: cardH, gap: 56, side: BOX_PAD, top: BOX_TOP, between: 96 }, aspect);
  return convs.map((c) => ({ ...c, ...at.get(c.id) }));
}
/** tidyLayout for a canvas where the Show filter hides some cards: those in `onShow` pack without gaps, the hidden ones wait below. */
export function tidyShown<C extends Parameters<typeof tidyLayout>[0][number]>(convs: C[], onShow: Set<string>, cardH: number, aspect: number): C[] {
  const seen = tidyLayout(convs.filter((c) => onShow.has(c.id)), cardH, aspect);
  const below = Math.max(0, ...seen.map((c) => c.y + cardH)) + 240;
  const at = new Map([...seen, ...tidyLayout(convs.filter((c) => !onShow.has(c.id)), cardH, aspect).map((c) => ({ ...c, y: c.y + below }))].map((c) => [c.id, c]));
  return convs.map((c) => at.get(c.id)!);
}
export interface Box { feature: Feature; x: number; y: number; w: number; h: number }

/** A line from each fork to the conversation it came from, under the cards. Both must be on show. */
export function ForkLines({ nodes }: { nodes: CardNode[] }) {
  const mid = new Map(nodes.map((n) => [n.id, { x: n.position.x + CARD_W / 2, y: n.position.y + (n.data.open ? 80 : (n.measured?.height ?? 160) / 2) }]));
  const lines = nodes.flatMap((n) => { const a = mid.get(n.data.conv.forkedFrom ?? ""); return a ? [{ id: n.id, a, b: mid.get(n.id)! }] : []; });
  if (!lines.length) return null;
  return (
    <ViewportPortal>
      <svg className="fork-lines" aria-hidden>
        {lines.map(({ id, a, b }) => { const bend = (b.x - a.x) / 2; return <path key={id} d={`M${a.x} ${a.y}C${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`} />; })}
      </svg>
    </ViewportPortal>
  );
}

/** The freehand loop: a full-canvas layer that records the pointer and hands back the closed shape in client coordinates. */
export function Lasso(props: { onDone: (loop: Pt[]) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const [loop, setLoop] = useState<Pt[]>([]);
  const r = layer.current?.getBoundingClientRect();
  const d = loop.map((p, i) => `${i ? "L" : "M"}${px(p.x - (r?.left ?? 0))} ${px(p.y - (r?.top ?? 0))}`).join("") + (loop.length > 2 ? "Z" : "");
  return (
    <div className="lasso" ref={layer} aria-label="Draw around conversations to group them"
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setLoop([{ x: e.clientX, y: e.clientY }]); }}
      onPointerMove={(e) => loop.length && setLoop((l) => [...l, { x: e.clientX, y: e.clientY }])}
      onPointerUp={() => { const l = loop; setLoop([]); props.onDone(l); }}
      onPointerCancel={() => setLoop([])}>
      <svg><path d={d} className="lasso-path" /></svg>
    </div>
  );
}

/** Name a new feature, or put the lassoed conversations into one that exists. */
export function FeaturePrompt(props: { count: number; features: Feature[]; at: Pt; onNew: (name: string) => void; onJoin: (f: Feature) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const n = `${props.count} conversation${props.count === 1 ? "" : "s"}`;
  return (
    <form className="pop feature-prompt" style={{ left: props.at.x, top: props.at.y }} onSubmit={(e) => { e.preventDefault(); name.trim() && props.onNew(name.trim()); }}
      onKeyDown={(e) => e.key === "Escape" && props.onCancel()}>
      <label>Group {n}
        <input autoFocus value={name} maxLength={80} placeholder="Name it, e.g. Dark mode" onChange={(e) => setName(e.target.value)} />
      </label>
      {props.features.length > 0 && (
        <div className="feature-join"><span className="dim">or add to</span>
          {props.features.map((f) => <button type="button" key={f.id} className="link-btn" onClick={() => props.onJoin(f)}>{f.name}</button>)}
        </div>
      )}
      <div className="feature-actions">
        <button type="button" className="bar-btn" onClick={props.onCancel}>Cancel</button>
        <button className="bar-btn bar-primary" disabled={!name.trim()}>Group</button>
      </div>
    </form>
  );
}

/** The AI's proposed groups to review: pick the agent that runs the call, how many groups and which existing ones to keep (the rest are sorted again), tick what to apply, rename new groups. Nothing changes until Apply. */
export function SuggestPanel(props: {
  agent: AgentKind; onAgent: (a: AgentKind) => void; count: number; onCount: (n: number) => void; busy: boolean; proposals: GroupProposal[] | null; titles: Map<string, string>;
  groups: { id: string; name: string; count: number }[]; keep: string[]; onKeep: (ids: string[]) => void; toSort: number;
  onRun: () => void; onApply: (picks: GroupProposal[]) => void; onClose: () => void;
}) {
  const [off, setOff] = useState<Set<number>>(new Set());
  const [names, setNames] = useState<Record<number, string>>({});
  const props_ = props.proposals;
  const picks = (props_ ?? []).map((p, i) => ({ ...p, name: names[i]?.trim() || p.name })).filter((_, i) => !off.has(i));
  return (
    <section className="pop suggest-panel" aria-label="Suggested groups" onKeyDown={(e) => e.key === "Escape" && props.onClose()}>
      <header>
        <strong>Suggest groups</strong>
        <button className="link-btn" onClick={props.onClose}>Close</button>
      </header>
      <div className="suggest-run">
        <select aria-label="Agent that suggests groups" value={props.agent} disabled={props.busy} onChange={(e) => props.onAgent(e.target.value as AgentKind)}>
          {AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        <label className="suggest-max">Make
          <input type="number" min={1} max={12} value={props.count} disabled={props.busy} aria-label="New groups to make"
            onChange={(e) => props.onCount(Math.min(12, Math.max(1, Math.round(+e.target.value) || 1)))} /> new groups
        </label>
        <button className="bar-btn bar-primary" disabled={props.busy} onClick={() => { setOff(new Set()); setNames({}); props.onRun(); }}>{props.busy ? `Reading ${count(props.toSort, "title")}…` : props_ ? "Suggest again" : "Suggest"}</button>
      </div>
      {props.groups.length > 0 && (
        <fieldset className="suggest-keep" disabled={props.busy}>
          <legend>Keep groups</legend>
          {props.groups.map((g) => (
            <label key={g.id}>
              <input type="checkbox" checked={props.keep.includes(g.id)} onChange={(e) => props.onKeep(e.target.checked ? [...props.keep, g.id] : props.keep.filter((id) => id !== g.id))} />
              <span>{g.name}</span><span className="dim">{g.count}</span>
            </label>
          ))}
          <p className="dim">Ticked groups stay and may grow. The rest are sorted again.</p>
        </fieldset>
      )}
      <p className="dim">Sorts {props.toSort} conversation{props.toSort === 1 ? "" : "s"} by title, including hidden ones. Uses one {agentOf(props.agent).label} request. Nothing moves until you apply.</p>
      {props_ && !props_.length && <p>These conversations have no clear topics in common.</p>}
      {props_?.map((p, i) => (
        <div key={i} className="suggest-item" data-off={off.has(i) || undefined}>
          <label className="suggest-head">
            <input type="checkbox" checked={!off.has(i)} onChange={() => setOff((o) => { const n = new Set(o); n.has(i) ? n.delete(i) : n.add(i); return n; })} />
            {p.featureId ? <span>Add to <b>{p.name}</b></span> : <input className="suggest-name" aria-label="Group name" maxLength={80} value={names[i] ?? p.name} onChange={(e) => setNames((s) => ({ ...s, [i]: e.target.value }))} />}
          </label>
          <ul>{p.convIds.map((id) => <li key={id}>{props.titles.get(id) ?? id}</li>)}</ul>
        </div>
      ))}
      {props_ && picks.length > 0 && (
        <div className="feature-actions"><button className="bar-btn bar-primary" onClick={() => props.onApply(picks)}>Apply {count(picks.length, "group")}</button></div>
      )}
    </section>
  );
}

/** One rectangle per feature, drawn in canvas space under its members. Drag it to move the whole group; a click starts a new conversation in it. */
export function FeatureBoxes(props: { boxes: Box[]; onUngroup: (f: Feature) => void; onMove: (f: Feature, dx: number, dy: number) => void; onDrop: (f: Feature) => void; onNew: (f: Feature) => void; onEnter?: (f: Feature) => void }) {
  const { getZoom } = useReactFlow();
  const last = useRef<Pt | null>(null);
  const travel = useRef(0); // screen pixels moved since the press: a few = a click
  return (
    <ViewportPortal>
      {props.boxes.map(({ feature, x, y, w, h }) => (
        <div key={feature.id} data-id={feature.id} className="feature-box nopan nodrag" style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h }}
          title={`New conversation in ${feature.name}. Drag to move the group.`}
          // arrows travel the groups; Enter opens one as a subpanel, where they travel its cards
          tabIndex={props.onEnter ? -1 : undefined} aria-label={props.onEnter ? `${feature.name}: Enter opens it` : undefined}
          onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget && props.onEnter) { e.preventDefault(); e.currentTarget.blur(); props.onEnter(feature); } }}
          onPointerDown={(e) => { if ((e.target as Element).closest("button")) return; e.currentTarget.setPointerCapture(e.pointerId); last.current = { x: e.clientX, y: e.clientY }; travel.current = 0; }}
          onPointerMove={(e) => {
            if (!last.current) return;
            const dx = px(e.clientX - last.current.x), dy = px(e.clientY - last.current.y);
            travel.current += Math.abs(dx) + Math.abs(dy);
            props.onMove(feature, dx / getZoom(), dy / getZoom());
            last.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={() => {
            if (!last.current) return;
            last.current = null;
            if (travel.current < 5) props.onNew(feature); else props.onDrop(feature);
          }}>
          <FocusRing />
          <header className="feature-label">
            <span>{feature.name}</span>
            <button className="feature-ungroup" title={`New conversation in ${feature.name}`} aria-label={`New conversation in ${feature.name}`} onClick={() => props.onNew(feature)}><Plus size={16} aria-hidden /></button>
            {props.onEnter && <button className="feature-ungroup" title="Show only this group" aria-label={`Show only ${feature.name}`} onClick={() => props.onEnter!(feature)}><Maximize2 size={16} aria-hidden /></button>}
            <button className="feature-ungroup" title="Ungroup. The conversations stay." aria-label={`Ungroup ${feature.name}`} onClick={() => props.onUngroup(feature)}><Ungroup size={16} aria-hidden /></button>
          </header>
        </div>
      ))}
    </ViewportPortal>
  );
}
