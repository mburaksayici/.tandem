import { Check, ChevronDown } from "lucide-react";
import { useRef } from "react";
import { px } from "../lib/px";

export type SelectOption = { value: string; label: string; hint?: string };
export type SelectGroup = { label: string; value: string; options: SelectOption[]; onChange: (value: string) => void };

/** A drop-in for the composer's native selects: a quiet button, and a list in the top layer so no card or zoom clips it. */
export function Select(props: { label: string; value: string; options: SelectOption[]; onChange: (value: string) => void; disabled?: boolean; className?: string; title?: string; icon?: React.ReactNode; more?: SelectGroup[] }) { // more: related choices under the first list, each with its own pick
  const btn = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false); // a click on the button while open closes it, as light dismiss already did on the way down
  const current = props.options.find((o) => o.value === props.value);
  const opts = () => Array.from(list.current!.querySelectorAll<HTMLElement>("[role=option]"));
  const show = () => {
    const el = list.current!, r = btn.current!.getBoundingClientRect();
    el.showPopover();
    // opens up from the composer; down when the button sits too near the top
    const up = px(r.top) > el.offsetHeight + 16;
    el.style.left = `${Math.min(px(r.left), px(innerWidth) - el.offsetWidth - 8)}px`;
    el.style.top = `${up ? px(r.top) - el.offsetHeight - 6 : px(r.bottom) + 6}px`;
    el.toggleAttribute("data-up", up);
    (opts().find((o) => o.getAttribute("aria-selected") === "true") ?? opts()[0])?.focus();
  };
  const hide = () => { list.current!.hidePopover(); btn.current!.focus(); };
  const pick = (g: Omit<SelectGroup, "label">, value: string) => { hide(); if (value !== g.value) g.onChange(value); };
  const onListKey = (e: React.KeyboardEvent) => {
    const all = opts(), i = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) all[(to + all.length) % all.length]?.focus();
    else if (e.key === "Escape") hide(); // ours: the canvas would also shrink the card
    else if (e.key === "Tab") list.current!.hidePopover();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <>
      <button ref={btn} type="button" className={["sel", props.className].filter(Boolean).join(" ")} aria-label={props.label} title={props.title ?? current?.hint}
        aria-haspopup="listbox" disabled={props.disabled}
        onPointerDown={() => { wasOpen.current = list.current!.matches(":popover-open"); }} onClick={() => { if (!wasOpen.current) show(); wasOpen.current = false; }}>
        {props.icon}<span className="sel-label">{current?.label ?? props.value}</span>
        {!props.disabled && <ChevronDown size={14} aria-hidden />}
      </button>
      <div ref={list} popover="auto" role="listbox" aria-label={props.label} className="pop sel-pop" onKeyDown={onListKey}>
        {[props, ...(props.more ?? [])].map((g, i) => (
          <div key={g.label} role="group" aria-label={g.label}>
            {i > 0 && <p className="sel-head">{g.label}</p>}
            {g.options.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={o.value === g.value} className="sel-opt" onClick={() => pick(g, o.value)}>
                <span className="sel-mark">{o.value === g.value && <Check size={14} aria-hidden />}</span>
                <span className="sel-text">{o.label}{o.hint && <small>{o.hint}</small>}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </>
  );
}
