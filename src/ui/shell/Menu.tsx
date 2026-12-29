import { useEffect, useRef, useState } from "react";

/** A quiet header button with a drop-down list. A click outside, a pick, or Esc closes the list and nothing else. */
export function Menu(props: { label: string; title?: string; button: React.ReactNode; className?: string; pressed?: boolean; disabled?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setOpen(false);
    const onKey = (e: KeyboardEvent) => { // capture: before the canvas or the chat takes Esc for itself
      if (e.key !== "Escape") return;
      e.stopPropagation();
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey, true); };
  }, [open]);
  return (
    <div className="head-menu-wrap" ref={box}>
      <button type="button" className={["head-btn", props.className].filter(Boolean).join(" ")} aria-label={props.label} title={props.title ?? props.label} aria-haspopup="menu" aria-expanded={open}
        aria-pressed={props.pressed} disabled={props.disabled} onClick={() => setOpen(!open)}>{props.button}</button>
      {open && <div className="pop composer-menu head-menu" role="menu" aria-label={props.label} onClick={() => setOpen(false)}>{props.children}</div>}
    </div>
  );
}
