// Arrow-key travel across the whole app: top bar, sidebar, every page's controls, Focus panes and canvas cards, open dialogs.
import { useEffect } from "react";

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;
type Dir = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

/** Focus panes and canvas cards: arrows land on them whole; Enter goes inside. */
const PANES = ".fp, .react-flow__node";
const CONTROLS = 'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';
const REGIONS = ".topbar, .sidebar, main.content";

/** The rect closest to `from` in direction `dir`; straying sideways costs double, rects that overlap sideways stray nothing. -1 when nothing lies that way. */
export function nearest(from: Rect, rects: Rect[], dir: Dir): number {
  const across = dir === "ArrowLeft" || dir === "ArrowRight";
  const span = (r: Rect) => (across ? [r.left, r.left + r.width, r.top, r.top + r.height] : [r.top, r.top + r.height, r.left, r.left + r.width]) as [number, number, number, number];
  const [a0, a1, s0, s1] = span(from);
  const sign = dir === "ArrowRight" || dir === "ArrowDown" ? 1 : -1;
  let best = -1, bestScore = Infinity;
  rects.forEach((r, i) => {
    const [b0, b1, t0, t1] = span(r);
    const ahead = sign * ((b0 + b1) - (a0 + a1)) / 2;
    const aside = Math.max(0, t0 - s1, s0 - t1);
    const score = ahead + 2 * aside;
    const past = sign > 0 ? b1 > a1 : b0 < a0; // reaches beyond our leading edge: a sidebar's corner button is not left of a full-width item
    if (ahead > 1 && past && score < bestScore) { best = i; bestScore = score; }
  });
  return best;
}

const shown = (el: HTMLElement) => el.getClientRects().length > 0 && !el.closest("[hidden], [inert]");
/** Where arrows can land inside `root`: whole panes and cards, and every control outside them. */
const stops = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>(`${PANES}, ${CONTROLS}`))
  .filter((el) => shown(el) && (el.matches(PANES) || !el.parentElement?.closest(PANES)));

/** Focus the closest of `pool` from `from` that way; false when nothing lies that way. */
function step(from: HTMLElement, pool: HTMLElement[], dir: Dir) {
  const os = pool.filter((o) => o !== from && !o.contains(from) && !from.contains(o));
  const next = os[nearest(from.getBoundingClientRect(), os.map((o) => o.getBoundingClientRect()), dir)];
  next?.focus();
  return !!next;
}

const toSidebar = () => {
  const side = document.querySelector(".sidebar");
  (side?.querySelector<HTMLElement>('.side-item[aria-current="page"]') ?? (side && stops(side)[0]))?.focus();
};

/** Into the page: its top-left pane or card (on screen if any), else its top-left control. */
function intoPage() {
  const main = document.querySelector("main.content");
  if (!main) return;
  const view = main.getBoundingClientRect();
  const all = stops(main);
  const panes = all.filter((el) => el.matches(PANES));
  const pool = panes.length ? panes : all;
  const seen = pool.filter((el) => { const r = el.getBoundingClientRect(); return r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom; });
  const corner = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.left + r.top; };
  (seen.length ? seen : pool).sort((a, b) => corner(a) - corner(b))[0]?.focus();
}

const CARET_TYPES = /^(text|search|email|url|password|tel)$/;
/** Arrows are ours only where they would do nothing else. A text field lets go at the caret's end, a single-line one up and down too;
 *  a chat composer only when empty (Esc steps out of a draft in Focus). */
export function free(el: Element | null, dir: Dir) {
  if (!el || el === document.body) return true;
  if ((el as HTMLElement).isContentEditable) return false;
  if (el instanceof HTMLSelectElement) return dir === "ArrowLeft" || dir === "ArrowRight"; // up and down pick an option
  const field = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && CARET_TYPES.test(el.type));
  if (el instanceof HTMLInputElement && !field) return !/^(radio|range|number|date|datetime-local|month|week|time)$/.test(el.type);
  if (!field) return true;
  const f = el as HTMLInputElement | HTMLTextAreaElement;
  if (!f.value) return true;
  if (f.closest(".fp, .composer")) return false;
  if (f instanceof HTMLInputElement && (dir === "ArrowUp" || dir === "ArrowDown")) return true;
  const at = dir === "ArrowLeft" || dir === "ArrowUp" ? 0 : f.value.length;
  return f.selectionStart === at && f.selectionEnd === at;
}

/** One window listener. Bubble phase, so a page that handles an arrow itself (Focus turning pages, a list picking) wins by calling preventDefault. */
export function useArrowNav() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Enter on a canvas card opens it, as a click does
      if (e.key === "Enter" && document.activeElement?.classList.contains("react-flow__node")) { e.preventDefault(); (document.activeElement as HTMLElement).click(); return; }
      if (e.defaultPrevented || !e.key.startsWith("Arrow") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const dir = e.key as Dir;
      const el = document.activeElement as HTMLElement | null;
      if (!free(el, dir)) return;
      const region = el?.closest(REGIONS);
      if (!el || !region) { // nothing focused yet
        if (dir === "ArrowLeft") toSidebar(); else intoPage();
        e.preventDefault();
        return;
      }
      // an open dialog or popover keeps the arrows inside it
      const dialog = el.closest('[role="dialog"], dialog');
      if (dialog) { if (step(el, stops(dialog), dir)) e.preventDefault(); return; }
      const from = el.closest<HTMLElement>(PANES) ?? el;
      const own = stops(region);
      // from a pane or card, its neighbours come first; a control above or beside them comes next
      const moved = (from.matches(PANES) && step(from, own.filter((o) => o.matches(PANES)), dir)) || step(from, own, dir);
      if (!moved) {
        if ((dir === "ArrowLeft" || dir === "ArrowRight") && el.closest("[data-pan]")) return; // the page pans sideways to show more (Timeline)
        if (region.matches("main.content") && dir === "ArrowLeft") toSidebar();
        else if (region.matches(".sidebar") && dir === "ArrowRight") intoPage();
        else if (!step(from, Array.from(document.querySelectorAll(REGIONS)).filter((r) => r !== region).flatMap(stops), dir)) return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
