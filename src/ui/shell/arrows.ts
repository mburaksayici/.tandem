// Arrow-key travel across the app: up and down the sidebar, right into the page's panes or cards, left back out.
import { useEffect } from "react";

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;
type Dir = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

/** What arrows move between inside a page: Focus panes, canvas cards, and anything marked `data-nav`. */
const TARGETS = ".fp, .react-flow__node, [data-nav]";

/** The rect closest to `from` in direction `dir`, straying sideways costs double; -1 when nothing lies that way. */
export function nearest(from: Rect, rects: Rect[], dir: Dir): number {
  const mid = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
  const f = mid(from);
  let best = -1, bestScore = Infinity;
  rects.forEach((r, i) => {
    const c = mid(r);
    const [ahead, aside] = dir === "ArrowRight" ? [c.x - f.x, c.y - f.y] : dir === "ArrowLeft" ? [f.x - c.x, c.y - f.y]
      : dir === "ArrowDown" ? [c.y - f.y, c.x - f.x] : [f.y - c.y, c.x - f.x];
    const score = ahead + 2 * Math.abs(aside);
    if (ahead > 1 && score < bestScore) { best = i; bestScore = score; }
  });
  return best;
}

const sideItems = () => Array.from(document.querySelectorAll<HTMLElement>(".sidebar .side-item"));
const toSidebar = () => (document.querySelector<HTMLElement>('.sidebar .side-item[aria-current="page"]') ?? sideItems()[0])?.focus();

/** Into the page: its top-left pane or card (on screen if any), else a `data-nav` control, else its first control. */
function intoPage() {
  const main = document.querySelector("main.content");
  if (!main) return;
  const view = main.getBoundingClientRect();
  const all = Array.from(main.querySelectorAll<HTMLElement>(TARGETS)).filter((el) => !el.closest("[hidden]"));
  const panes = all.filter((el) => !el.matches("[data-nav]"));
  const pool = panes.length ? panes : all;
  const seen = pool.filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom; });
  const corner = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.left + r.top; };
  const first = (seen.length ? seen : pool).sort((a, b) => corner(a) - corner(b))[0];
  (first ?? main.querySelector<HTMLElement>("button:not(:disabled), a[href], input, select, textarea"))?.focus();
}

/** Arrows are ours only where they would do nothing else: no text field, or an empty reply box in a Focus pane (as Focus itself does). */
const free = (el: Element | null) => !el || el === document.body || (!(el as HTMLElement).isContentEditable && el.tagName !== "SELECT"
  && !((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && (el.value || !el.closest(".fp"))));

/** One window listener. Bubble phase, so a page that handles an arrow itself (Focus turning pages) wins by calling preventDefault. */
export function useArrowNav() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Enter on a canvas card opens it, as a click does
      if (e.key === "Enter" && document.activeElement?.classList.contains("react-flow__node")) { e.preventDefault(); (document.activeElement as HTMLElement).click(); return; }
      if (e.defaultPrevented || !e.key.startsWith("Arrow") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const el = document.activeElement;
      if (!free(el)) return;
      const dir = e.key as Dir;
      if (el?.closest(".sidebar")) {
        const items = sideItems(), i = items.indexOf(el.closest<HTMLElement>(".side-item")!);
        if (dir === "ArrowRight") intoPage();
        else if (dir === "ArrowLeft") return;
        else items[Math.max(0, Math.min(items.length - 1, i + (dir === "ArrowDown" ? 1 : -1)))]?.focus();
        e.preventDefault();
        return;
      }
      const from = el?.closest<HTMLElement>(TARGETS);
      if (!from || !el?.closest("main.content")) {
        if (dir === "ArrowLeft") toSidebar(); else if (dir === "ArrowRight") intoPage(); else return;
        e.preventDefault();
        return;
      }
      // panes and cards are one layer, `data-nav` controls (the canvas's subpanel tabs) another: up off the top pane reaches them, down comes back
      const chip = from.matches("[data-nav]");
      const layer = (want: boolean) => Array.from(document.querySelectorAll<HTMLElement>(`main.content :is(${TARGETS})`))
        .filter((o) => o !== from && !o.contains(from) && !o.closest("[hidden]") && o.matches("[data-nav]") === want);
      const step = (os: HTMLElement[]) => os[nearest(from.getBoundingClientRect(), os.map((o) => o.getBoundingClientRect()), dir)];
      const next = step(layer(chip)) ?? (dir === (chip ? "ArrowDown" : "ArrowUp") ? step(layer(!chip)) : undefined);
      if (next) next.focus();
      else if (dir === "ArrowLeft") toSidebar(); // past the left edge: back to the sidebar
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
