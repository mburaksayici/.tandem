import type { Feature } from "@shared/types";
import { useReactFlow, ViewportPortal } from "@xyflow/react";
import { Ungroup } from "lucide-react";
import { useRef, useState } from "react";
import type { Pt } from "./lasso";

export const BOX_PAD = 44;
export const BOX_TOP = 72; // room for the label above the cards
export interface Box { feature: Feature; x: number; y: number; w: number; h: number }

/** The freehand loop: a full-canvas layer that records the pointer and hands back the closed shape in client coordinates. */
export function Lasso(props: { onDone: (loop: Pt[]) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const [loop, setLoop] = useState<Pt[]>([]);
  const r = layer.current?.getBoundingClientRect();
  const d = loop.map((p, i) => `${i ? "L" : "M"}${p.x - (r?.left ?? 0)} ${p.y - (r?.top ?? 0)}`).join("") + (loop.length > 2 ? "Z" : "");
  return (
    <div className="lasso" ref={layer} aria-label="Draw a loop around the conversations to group"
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
    <form className="feature-prompt" style={{ left: props.at.x, top: props.at.y }} onSubmit={(e) => { e.preventDefault(); name.trim() && props.onNew(name.trim()); }}
      onKeyDown={(e) => e.key === "Escape" && props.onCancel()}>
      <label>Group {n} as a feature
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

/** One rectangle per feature, drawn in canvas space around its members. Its label is the handle: drag it to move the whole group. */
export function FeatureBoxes(props: { boxes: Box[]; onUngroup: (f: Feature) => void; onMove: (f: Feature, dx: number, dy: number) => void; onDrop: (f: Feature) => void }) {
  const { getZoom } = useReactFlow();
  const last = useRef<Pt | null>(null);
  return (
    <ViewportPortal>
      {props.boxes.map(({ feature, x, y, w, h }) => (
        <div key={feature.id} className="feature-box" style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h }}>
          <header className="feature-label nopan nodrag"
            onPointerDown={(e) => { if ((e.target as Element).closest("button")) return; e.currentTarget.setPointerCapture(e.pointerId); last.current = { x: e.clientX, y: e.clientY }; }}
            onPointerMove={(e) => {
              if (!last.current) return;
              props.onMove(feature, (e.clientX - last.current.x) / getZoom(), (e.clientY - last.current.y) / getZoom());
              last.current = { x: e.clientX, y: e.clientY };
            }}
            onPointerUp={() => { if (last.current) { last.current = null; props.onDrop(feature); } }}>
            <span>{feature.name}</span>
            <button className="feature-ungroup" title="Ungroup" aria-label={`Ungroup ${feature.name}`} onClick={() => props.onUngroup(feature)}><Ungroup size={16} aria-hidden /></button>
          </header>
        </div>
      ))}
    </ViewportPortal>
  );
}
