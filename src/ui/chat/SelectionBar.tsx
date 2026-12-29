// Select words in a reply: quote them in your next message, copy them, or find them in the conversation.
import { Copy, Quote, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { quoted } from "./markdown";
import { copyText } from "./Prose";
import { px } from "../lib/px";

const MAX_QUOTE = 4000;


export function SelectionBar({ root, onQuote, onFind }: { root: React.RefObject<HTMLElement | null>; onQuote: (text: string) => void; onFind: (text: string) => void }) {
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null);
  useEffect(() => {
    const check = () => {
      const sel = getSelection();
      const text = sel?.toString().trim() ?? "";
      const node = sel?.anchorNode;
      const inside = node && root.current?.contains(node) && (node.parentElement ?? (node as Element)).closest?.(".prose, .msg-user");
      if (!sel || sel.isCollapsed || !text || !inside) return setAt(null);
      const r = sel.getRangeAt(0).getBoundingClientRect();
      setAt({ x: r.left + r.width / 2, y: r.top, text });
    };
    const onUp = () => setTimeout(check, 0); // after the click has moved the selection
    const onChange = () => { if (getSelection()?.isCollapsed) setAt(null); };
    const hide = () => setAt(null);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keyup", onUp);
    document.addEventListener("selectionchange", onChange);
    root.current?.addEventListener("scroll", hide, true);
    const el = root.current;
    return () => {
      document.removeEventListener("mouseup", onUp); document.removeEventListener("keyup", onUp); document.removeEventListener("selectionchange", onChange);
      el?.removeEventListener("scroll", hide, true);
    };
  }, [root]);
  if (!at) return null;
  const tooLong = at.text.length > MAX_QUOTE;
  const done = (f: () => void) => () => { f(); getSelection()?.removeAllRanges(); setAt(null); };
  return createPortal( // on <body>, like the path menu: fixed inside the transformed canvas would be offset
    <div className="pop selection-bar" role="toolbar" aria-label="Selection actions" style={{ left: px(at.x), top: Math.max(8, px(at.y) - 44) }}
      onMouseDown={(e) => e.preventDefault() /* keep the selection while clicking */}>
      <button className="btn-ghost" disabled={tooLong} title={tooLong ? "Too long to quote. Select less text." : "Quote in your reply"} onClick={done(() => onQuote(quoted(at.text)))}><Quote size={16} aria-hidden /> Quote</button>
      <button className="btn-ghost" onClick={done(() => void copyText(at.text))}><Copy size={16} aria-hidden /> Copy</button>
      <button className="btn-ghost" onClick={done(() => onFind(at.text.split("\n")[0]!.slice(0, 200)))}><Search size={16} aria-hidden /> Find</button>
    </div>,
    document.body,
  );
}
