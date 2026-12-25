// Arrow-key travel across the whole app: top bar, sidebar, every page's controls, Focus panes and canvas cards, open dialogs.
import { useEffect } from "react";

type Rect = Pick<DOMRect, "left" | "top" | "width" | "height">;
type Dir = "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown";

/** Focus panes, canvas cards and groups, editors: arrows land on them whole; Enter goes inside, Esc back out.
 *  A grouped card is no stop from outside (enter its group), but once on one, by a click, arrows travel all the cards. */
const PANES = ".fp, .react-flow__node, .feature-box[tabindex], .diff-view, .vscode-frame";
/** Tab rows (the panels): up and down stop at them on the way out of the panes, landing on the chosen tab. */
const ROWS = '[role="tablist"]';
/** X, close and delete buttons are never an arrow stop (Esc, ⌘W and Tab still reach them): a stray arrow then Enter must not close or delete anything. */
const CONTROLS = 'button:not(:disabled):not(:has(> .lucide-x, > .lucide-trash)), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';
const REGIONS = ".topbar, .sidebar, main.content";
/** Panes opened up to work in: an enlarged Focus pane, an open canvas card. Inside one, arrows walk its own controls before leaving it. */
const OPEN = ".fp[data-zoomed], .react-flow__node:has(.card-open)";

/** The rect closest to `from` in direction `dir`; straying sideways costs double, rects that overlap sideways stray nothing and beat any that do not
 *  (a composer's next button, not the wide text box a pixel above it). -1 when nothing lies that way. */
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
    const score = ahead + 2 * aside + (Math.min(s1, t1) > Math.max(s0, t0) ? 0 : 1e5);
    const past = sign > 0 ? b1 > a1 : b0 < a0; // reaches beyond our leading edge: a sidebar's corner button is not left of a full-width item
    if (ahead > 1 && past && score < bestScore) { best = i; bestScore = score; }
  });
  return best;
}

const shown = (el: HTMLElement) => el.getClientRects().length > 0 && !el.closest("[hidden], [inert]");
/** Under a full-page overlay (a new conversation, a full-screen chat) it does not hold. */
const covered = (el: HTMLElement) => { const o = el.closest("main.content")?.querySelector(".expanded"); return !!o && !o.contains(el); };
/** Where arrows can land inside `root`: whole panes and cards, and every control outside them. */
const stops = (root: Element) => Array.from(root.querySelectorAll<HTMLElement>(`${PANES}, ${CONTROLS}`))
  .filter((el) => shown(el) && !covered(el) && !el.matches(".card-grouped") && (el.matches(PANES) || !el.parentElement?.closest(PANES)));

/** An open card counts as the closed card it grew from (its top middle), else the card just below it is not "further down". */
function spot(el: HTMLElement): Rect {
  const r = el.getBoundingClientRect();
  return el.matches(".react-flow__node:has(.card-open)") ? { left: r.left, top: r.top, width: r.width * 0.6, height: r.height * 0.2 } : r;
}

/** Focus the closest of `pool` from `from` that way; false when nothing lies that way. */
function step(from: HTMLElement, pool: HTMLElement[], dir: Dir) {
  const os = pool.filter((o) => o !== from && !o.contains(from) && !from.contains(o));
  const next = os[nearest(spot(from), os.map(spot), dir)];
  next?.focus({ preventScroll: !!next.closest(".react-flow") }); // the canvas pans to it itself; a scrolled flow pane breaks its layout
  return !!next;
}

/** A tab row's chosen tab, else its first. */
const chosen = (row: Element) => { const tabs = stops(row); return tabs.find((t) => t.matches('[aria-selected="true"], [aria-pressed="true"], [aria-current]')) ?? tabs[0]; };

/** Up or down to the closest tab row whose middle lies that way (a tall group half under the head still has its tabs above), on its chosen tab. */
function toRow(from: HTMLElement, rows: Element[], dir: Dir) {
  const mid = (r: DOMRect) => r.top + r.height / 2;
  const at = mid(from.getBoundingClientRect()), sign = dir === "ArrowDown" ? 1 : -1;
  const row = rows.filter((r) => !r.contains(from)).map((r) => ({ r, d: sign * (mid(r.getBoundingClientRect()) - at) }))
    .filter((x) => x.d > 0 && chosen(x.r)).sort((a, b) => a.d - b.d)[0]?.r;
  const tab = row && chosen(row);
  tab?.focus();
  return !!tab;
}

const toSidebar = () => {
  const side = document.querySelector(".sidebar");
  (side?.querySelector<HTMLElement>('.side-item[aria-current="page"]') ?? (side && stops(side)[0]))?.focus();
};

/** Into the page: its top-left group, else pane or card (on screen if any), else its top-left control. */
export function intoPage() {
  const main = document.querySelector("main.content");
  if (!main) return;
  const view = main.getBoundingClientRect();
  const all = stops(main);
  const panes = all.filter((el) => el.matches(PANES));
  const groups = panes.filter((el) => el.matches(".feature-box"));
  const pool = groups.length ? groups : panes.length ? panes : all;
  const seen = pool.filter((el) => { const r = el.getBoundingClientRect(); return r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom; });
  const corner = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return r.left + r.top; };
  (seen.length ? seen : pool).sort((a, b) => corner(a) - corner(b))[0]?.focus({ preventScroll: true });
}

let last: HTMLElement | null = null; // the page's last focused stop, so coming back from the sidebar lands where you left
/** Back into the page where you left it, else its top-left. A canvas with cards starts from a group or loose card, never a header button. */
const back = () => (last?.isConnected && (last.matches(`:is(${PANES}):not(.card-grouped)`) || !document.querySelector("main.content .react-flow__node")) && shown(last) && last.closest("main.content") ? last.focus({ preventScroll: !!last.closest(".react-flow") }) : intoPage());

/** A sidebar item, as a click would: the current section goes back into its page; another opens and is stepped into once drawn (its data may still load). */
function open(item: HTMLElement) {
  if (item.matches('[aria-current="page"]')) return back();
  item.click();
  const until = performance.now() + 1500;
  let ours: Element | null = null;
  // keep landing while the page draws: a card that shows up late beats a header button, a group that loads after the loose cards beats them, a button that turns disabled drops focus
  const land = () => {
    const at = document.activeElement;
    if (at !== item && at !== document.body && !(at && at === ours && (!at.matches(PANES) || at.matches(".react-flow__node")))) return; // the page focused something itself, or you moved on
    intoPage();
    ours = document.activeElement;
    if (performance.now() < until) requestAnimationFrame(land);
  };
  requestAnimationFrame(land);
}

/** Where an arrow leaves its region once nothing in it lies that way. Regions meet only at their seams:
 *  left of the top bar or page is the sidebar, right of the sidebar the page, above anything the top bar, below the top bar what lies under it. */
export function beyond(region: "topbar" | "sidebar" | "page", dir: Dir): "sidebar" | "page" | "topbar" | "below" | null {
  if (dir === "ArrowLeft") return region === "sidebar" ? null : "sidebar";
  if (dir === "ArrowRight") return region === "sidebar" ? "page" : null;
  if (dir === "ArrowUp") return region === "topbar" ? null : "topbar";
  return region === "topbar" ? "below" : null;
}

/** Scroll `p` a step that way; false when it cannot scroll or is already at that end. */
function scrollBox(p: HTMLElement, dir: Dir) {
  const down = dir === "ArrowDown";
  if (p.scrollHeight <= p.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(p).overflowY)) return false;
  if (down ? p.scrollTop + p.clientHeight >= p.scrollHeight - 1 : p.scrollTop <= 0) return false;
  p.scrollBy({ top: (down ? 1 : -1) * p.clientHeight * 0.4, behavior: "smooth" });
  return true;
}

/** Scroll the nearest box holding `el` that can still scroll that way; false when none can. */
function scrollOn(el: HTMLElement, dir: Dir) {
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (scrollBox(p, dir)) return true;
  return false;
}

/** Inside an open pane: the nearest of its own controls that way. One out of sight in the transcript is scrolled toward first, so a long answer reads on the way. */
function inside(el: HTMLElement, open: HTMLElement, dir: Dir) {
  const pool = Array.from(open.querySelectorAll<HTMLElement>(CONTROLS)).filter((o) => shown(o) && o !== el && !o.contains(el) && !el.contains(o));
  const next = pool[nearest(el.getBoundingClientRect(), pool.map((o) => o.getBoundingClientRect()), dir)];
  const log = open.querySelector<HTMLElement>(".chat-scroll");
  if (log && (dir === "ArrowUp" || dir === "ArrowDown") && (el === log || !next || (log.contains(next) && !within(next, log))) && scrollBox(log, dir)) return true;
  next?.focus({ preventScroll: true });
  return !!next;
}

const within = (el: HTMLElement, box: HTMLElement) => {
  const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
  return r.top >= b.top - 1 && r.bottom <= b.bottom + 1;
};

const CARET_TYPES = /^(text|search|email|url|password|tel)$/;
/** Arrows are ours only where they would do nothing else. A select is passed by (Space opens its list), else up past one would stick on it;
 *  a text field lets go at the caret's end, a single-line one up and down too;
 *  a chat composer only when empty (Esc steps out of a draft in Focus). */
export function free(el: Element | null, dir: Dir) {
  if (!el || el === document.body) return true;
  if ((el as HTMLElement).isContentEditable) return false;
  if (el.closest(".monaco-editor")) return false; // an editor's arrows move its caret; Esc steps out
  const field = el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && CARET_TYPES.test(el.type));
  if (el instanceof HTMLInputElement && !field) return !/^(radio|range|number|date|datetime-local|month|week|time)$/.test(el.type);
  if (!field) return true;
  const f = el as HTMLInputElement | HTMLTextAreaElement;
  if (!f.value || f.readOnly) return true; // read-only while dictating: the words keep coming wherever you go
  if (f.closest(".fp, .composer")) return false;
  if (f instanceof HTMLInputElement && (dir === "ArrowUp" || dir === "ArrowDown")) return true;
  const at = dir === "ArrowLeft" || dir === "ArrowUp" ? 0 : f.value.length;
  return f.selectionStart === at && f.selectionEnd === at;
}

/** One window listener. Bubble phase, so a page that handles an arrow itself (Focus turning pages, a list picking) wins by calling preventDefault. */
export function useArrowNav() {
  useEffect(() => {
    const html = document.documentElement;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.startsWith("Arrow") || e.key === "Tab" || e.key === "Escape") html.dataset.keys = ""; // moving by keys: tokens.css rings what has focus
      if (e.defaultPrevented) return;
      const at = document.activeElement as HTMLElement | null;
      // Enter on a pane goes inside it (a canvas card opens, as a click does); Esc inside one steps back out to it
      if (e.key === "Enter" && at?.matches(PANES)) {
        e.preventDefault();
        if (at.matches(".react-flow__node") && !at.matches(OPEN)) at.click(); else Array.from(at.querySelectorAll<HTMLElement>("iframe, textarea:not(.ime-text-area), .native-edit-context")).at(-1)?.focus(); // the last: a diff's changed side
        return;
      }
      if (e.key === "Escape" && at && at !== document.body && !at.matches(PANES)) { at.parentElement?.closest<HTMLElement>(PANES)?.focus(); return; }
      if (!e.key.startsWith("Arrow") || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      const dir = e.key as Dir;
      const el = at;
      if (!free(el, dir)) return;
      // a chat outside panes (Diff's, full screen) reads the same way; a closed pane's arrows travel the panes
      const opened = el?.closest<HTMLElement>(OPEN) ?? (el?.closest(PANES) ? null : el?.closest<HTMLElement>(".chat"));
      if (opened && el !== opened && inside(el!, opened, dir)) { e.preventDefault(); return; }
      const region = el?.closest(REGIONS);
      if (!el || !region) { // nothing focused yet
        if (dir === "ArrowLeft") toSidebar(); else back();
        e.preventDefault();
        return;
      }
      // right of a sidebar item opens it, as a click does
      if (dir === "ArrowRight" && el.matches(".sidebar .side-item")) { open(el); e.preventDefault(); return; }
      // an open dialog or popover keeps the arrows inside it
      const dialog = el.closest('[role="dialog"], dialog');
      if (dialog) { if (step(el, stops(dialog), dir)) e.preventDefault(); return; }
      const from = el.closest<HTMLElement>(PANES) ?? el;
      const own = stops(region);
      // from a pane or card, its neighbours come first; up or down, a tab row (from a row, the next row); then the nearest control.
      // Sideways only what is level with it (a diff's chat), else from a control what lies wholly that way (a settings list's column):
      // the first thing in a row steps out to the sidebar, not to a control a row below.
      const vertical = dir === "ArrowUp" || dir === "ArrowDown";
      const pane = from.matches(PANES);
      const rows = pane ? Array.from(region.querySelectorAll(ROWS)) : el.closest(ROWS) ? Array.from(document.querySelectorAll(ROWS)) : [];
      const f = from.getBoundingClientRect();
      const level = (o: HTMLElement) => { const r = o.getBoundingClientRect(); return r.top < f.bottom && r.bottom > f.top; };
      const clear = (o: HTMLElement) => { const r = o.getBoundingClientRect(); return dir === "ArrowLeft" ? r.right <= f.left : r.left >= f.right; };
      const panes = from.matches(".card-grouped") ? Array.from(region.querySelectorAll<HTMLElement>(".react-flow__node")) : own.filter((o) => o.matches(PANES));
      const moved = (pane && step(from, panes, dir)) || (vertical && (toRow(from, rows, dir) || step(from, own, dir)))
        || (!vertical && (step(from, own.filter(level), dir) || (!pane && step(from, own.filter(clear), dir))));
      if (!moved) {
        if (!vertical && el.closest(`[data-pan~="${dir === "ArrowLeft" ? "left" : "right"}"]`)) return; // the page pans sideways to show more (Timeline)
        if (vertical && scrollOn(el, dir)) { e.preventDefault(); return; } // nothing further that way: the page scrolls, so a long one still reads by arrows
        const to = beyond(region.matches(".topbar") ? "topbar" : region.matches(".sidebar") ? "sidebar" : "page", dir);
        if (to === "sidebar") toSidebar();
        else if (to === "page") back();
        else if (!to || !step(from, Array.from(document.querySelectorAll(to === "topbar" ? ".topbar" : ".sidebar, main.content")).flatMap(stops), dir)) return;
      }
      const row = vertical && document.activeElement?.closest(ROWS);
      if (row && !row.contains(from)) chosen(row)?.focus(); // up or down into a tab row lands on its chosen tab
      e.preventDefault();
    };
    const onFocus = (e: FocusEvent) => { const t = e.target as HTMLElement; if (t.closest?.("main.content") && !t.closest('[role="dialog"], dialog')) last = t.closest<HTMLElement>(PANES) ?? t; };
    // an editor keeps Esc to itself, so it is caught on the way in; its find box still closes first
    const onEsc = (e: KeyboardEvent) => {
      const ed = e.key === "Escape" && (e.target as Element).closest?.(".monaco-editor");
      if (!ed || ed.querySelector(".find-widget.visible")) return;
      const pane = ed.closest<HTMLElement>(PANES);
      if (pane) { e.preventDefault(); e.stopPropagation(); pane.focus(); }
    };
    const onPointer = () => { delete html.dataset.keys; };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onEsc, true);
    window.addEventListener("focusin", onFocus);
    window.addEventListener("pointerdown", onPointer, true);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keydown", onEsc, true); window.removeEventListener("focusin", onFocus); window.removeEventListener("pointerdown", onPointer, true); };
  }, []);
}
