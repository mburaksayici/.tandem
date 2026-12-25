// ⌘F / Ctrl+F inside a chat: every match highlighted, Enter / ⇧Enter steps through them, Esc closes.
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

const MAX_MATCHES = 2000;
const hasHighlights = typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight !== "undefined";

/** Every case-insensitive match of `q` in the text under `root`, skipping the find bar itself. Pure DOM, no mutation. */
export function findRanges(root: Node, q: string): Range[] {
  const needle = q.toLowerCase();
  if (!needle) return [];
  const out: Range[] = [];
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => ((n.parentElement?.closest(".find-bar, .composer, script, style") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)),
  });
  for (let n = walk.nextNode(); n && out.length < MAX_MATCHES; n = walk.nextNode()) {
    const text = (n.nodeValue ?? "").toLowerCase();
    for (let i = text.indexOf(needle); i >= 0 && out.length < MAX_MATCHES; i = text.indexOf(needle, i + needle.length)) {
      const r = document.createRange();
      r.setStart(n, i); r.setEnd(n, i + needle.length);
      out.push(r);
    }
  }
  return out;
}

export function FindBar({ root, initial, onClose, onOpen }: { root: React.RefObject<HTMLElement | null>; initial: string; onClose: () => void; onOpen: () => void }) {
  const [q, setQ] = useState(initial);
  const [ranges, setRanges] = useState<Range[]>([]);
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { setQ(initial); input.current?.focus(); input.current?.select(); }, [initial]);
  useEffect(onOpen, []); // draw every turn, so the search covers the whole conversation
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // capture on window: the canvas also listens there and would shrink the chat on the same Esc
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && bar.current?.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  useEffect(() => {
    const t = setTimeout(() => { const r = root.current ? findRanges(root.current, q) : []; setRanges(r); setAt(0); }, 120);
    return () => clearTimeout(t);
  }, [q, root]);

  useEffect(() => {
    const cur = ranges[at];
    if (hasHighlights) {
      CSS.highlights.set("tandem-find", new Highlight(...ranges));
      if (cur) CSS.highlights.set("tandem-find-current", new Highlight(cur)); else CSS.highlights.delete("tandem-find-current");
    }
    cur?.startContainer.parentElement?.scrollIntoView({ block: "center" });
    return () => { if (hasHighlights) { CSS.highlights.delete("tandem-find"); CSS.highlights.delete("tandem-find-current"); } };
  }, [ranges, at]);

  const step = (d: number) => ranges.length && setAt((i) => (i + d + ranges.length) % ranges.length);
  return (
    <div className="find-bar" role="search" ref={bar}>
      <label className="search find-input"><Search size={16} aria-hidden />
      <input ref={input} value={q} placeholder="Find in conversation" aria-label="Find in conversation"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
        }} /></label>
      <span className="find-count" aria-live="polite">{q ? (ranges.length ? `${at + 1} of ${ranges.length}${ranges.length >= MAX_MATCHES ? "+" : ""}` : "No matches") : ""}</span>
      <button className="icon-btn" aria-label="Previous match" title="Previous (⇧Enter)" disabled={!ranges.length} onClick={() => step(-1)}><ChevronUp size={16} aria-hidden /></button>
      <button className="icon-btn" aria-label="Next match" title="Next (Enter)" disabled={!ranges.length} onClick={() => step(1)}><ChevronDown size={16} aria-hidden /></button>
      <button className="icon-btn" aria-label="Close find" title="Close (Esc)" onClick={onClose}><X size={16} aria-hidden /></button>
    </div>
  );
}
