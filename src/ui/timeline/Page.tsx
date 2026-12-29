// Timeline: the panel's work drawn like a git graph. Time runs left to right, one lane per folder.
import { keys } from "../lib/keys";
import type { Id } from "@shared/types";
import { FolderGit2, Folder as FolderIcon, GitGraph, Maximize2, Minus, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { go } from "../history/nav";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { Detail } from "./Detail";
import { count, Graph, laneColor, shortDate, type View } from "./Graph";
import { axisTicks, cardSize, DAY, layoutTimeline, OTHER_LANE, scaleOf, type Scale } from "./layout";
import "./timeline.css";
import { useTimeline } from "./useTimeline";

const MIN_PPD = 1.5, MAX_PPD = 480;
const PRESETS: Record<Scale, number> = { months: 4, weeks: 22, days: 120 };
const clampPpd = (ppd: number) => Math.min(MAX_PPD, Math.max(MIN_PPD, ppd));

export default function TimelinePage() {
  const { active, folders } = usePanelsContext();
  const { entries, error } = useTimeline(active?.id);
  const [selected, setSelected] = useState<Id | null>(null);
  const [view, setView] = useState<View>({ ppd: 4, x: 0, y: 0 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const box = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);

  const laneIds = useMemo(() => folders.map((f) => f.id), [folders]);
  // origin: a fixed time for x = 0, so scrolling and zooming only move the view
  const origin = useMemo(() => (entries?.[0]?.ts ?? Date.now()) - 30 * DAY, [entries?.[0]?.ts]);
  const layout = useMemo(() => layoutTimeline(entries ?? [], laneIds, view.ppd, origin), [entries, laneIds, view.ppd, origin]);
  // arrows pan only while cards lie beyond the view that way; past the last one, left leaves for the sidebar
  const cardW = cardSize(view.ppd).w;
  const more = { left: layout.placed.some((p) => p.cardX < view.x), right: layout.placed.some((p) => p.cardX + cardW > view.x + size.w) };
  const from = origin + ((view.x - 80) / view.ppd) * DAY;
  const ticks = useMemo(() => axisTicks(from, from + ((size.w + 160) / view.ppd) * DAY, view.ppd), [Math.round(from / DAY), size.w, view.ppd]);
  const tsX = (ts: number) => ((ts - origin) / DAY) * view.ppd - view.x;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [entries !== null && entries.length > 0]);

  const fit = () => {
    if (!entries?.length || !size.w) return;
    const start = entries[0]!.ts, end = Math.max(entries.at(-1)!.ts, Date.now());
    const ppd = clampPpd((size.w - 320) / ((end - start) / DAY + 2));
    setView({ ppd, x: ((start - origin) / DAY) * ppd - 48, y: 0 });
  };
  /** The default view: the last 7 days, today at the right edge. */
  const lastWeek = () => {
    if (!size.w) return;
    const ppd = clampPpd((size.w - 120) / 7);
    setView({ ppd, x: ((Date.now() - 7 * DAY - origin) / DAY) * ppd - 24, y: 0 });
  };
  useEffect(() => {
    if (!fitted.current && entries?.length && size.w) { fitted.current = true; lastWeek(); }
  }, [entries, size.w]);

  /** Zoom keeping the time under screen x `at` in place. */
  const zoomTo = (ppd: number, at = size.w / 2) => setView((v) => {
    const next = clampPpd(ppd);
    return { ...v, ppd: next, x: ((v.x + at) / v.ppd) * next - at };
  });
  const clampY = (y: number) => Math.max(0, Math.min(y, layout.height - size.h + 48));

  // wheel: pinch / ⌘ / Ctrl zooms, otherwise pans; non-passive so the page itself never scrolls
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const zoomBy = (k: number, clientX: number) => {
      const at = clientX - el.getBoundingClientRect().left;
      setView((v) => {
        const next = clampPpd(v.ppd * k);
        return { ...v, ppd: next, x: ((v.x + at) / v.ppd) * next - at };
      });
    };
    // WebKit (the app's webview) reports a trackpad pinch as gesture events with a running scale, not as ctrl-wheel
    let scale = 0;
    const onGesture = (e: Event) => {
      e.preventDefault();
      const g = e as Event & { scale: number; clientX: number };
      if (e.type === "gesturestart") scale = 1;
      else if (scale) { zoomBy(g.scale / scale, g.clientX); scale = g.scale; }
      if (e.type === "gestureend") scale = 0;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (scale) return; // mid-pinch: the gesture events zoom
      if (e.ctrlKey || e.metaKey) {
        zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX);
      } else {
        const [dx, dy] = e.shiftKey ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
        setView((v) => ({ ...v, x: v.x + dx, y: Math.max(0, Math.min(v.y + dy, layout.height - el.clientHeight + 48)) }));
      }
    };
    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    el.addEventListener("wheel", onWheel, { passive: false });
    for (const t of gestures) el.addEventListener(t, onGesture);
    return () => {
      el.removeEventListener("wheel", onWheel);
      for (const t of gestures) el.removeEventListener(t, onGesture);
    };
  }, [layout.height, entries !== null && entries.length > 0]);

  /** Select (or unselect) an entry and scroll its card into the part of the view the detail panel leaves free. */
  const select = (id: Id) => {
    if (selected === id) return setSelected(null);
    setSelected(id);
    const p = layout.placed.find((x) => x.entry.id === id);
    if (!p) return;
    const card = cardSize(view.ppd);
    const free = size.w - Math.min(520, innerWidth * 0.42); // the panel's width, as in timeline.css
    setView((v) => {
      const left = p.cardX - v.x, top = p.cardY - v.y;
      return {
        ...v,
        x: left < 24 || left + card.w > free - 24 ? p.cardX - (free - card.w) / 2 : v.x,
        y: top < 0 || top + card.h > size.h ? clampY(p.cardY - 96) : v.y,
      };
    });
  };

  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as Element).closest(".tl-card") || e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d) setView((v) => ({ ...v, x: d.vx - (e.clientX - d.x), y: clampY(d.vy - (e.clientY - d.y)) }));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest("input, textarea, select")) return; // prevented: the app's arrows moved focus
      if (e.key === "Escape" && selected) { e.preventDefault(); setSelected(null); }
      if (e.key === "+" || e.key === "=") zoomTo(view.ppd * 1.5);
      if (e.key === "-") zoomTo(view.ppd / 1.5);
      if (e.key === "0") fit();
      if (e.key === "7") lastWeek();
      if (e.key === "ArrowLeft" && more.left) setView((v) => ({ ...v, x: v.x - 160 }));
      if (e.key === "ArrowRight" && more.right) setView((v) => ({ ...v, x: v.x + 160 }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!active) return null;
  if (entries?.length === 0) {
    return (
      <EmptyState icon={GitGraph} title="No work logged yet"
        text="What each conversation did lands here as a title and a paragraph, on a lane per folder, like a git graph. Import past sessions or start one on the canvas."
        action="Go to the canvas" onAction={() => go("#/canvas")} />
    );
  }

  const entry = entries?.find((e) => e.id === selected) ?? null;
  const commits = entries?.reduce((n, e) => n + e.commits.length, 0) ?? 0;
  const scale = scaleOf(view.ppd);
  const nowX = tsX(Date.now());
  const laneStats = (id: Id) => layout.placed.filter((p) => p.lanes.includes(id));

  return (
    <div className="tl" data-detail={entry ? "" : undefined}>
      <header className="tl-bar">
        <div className="tl-heading">
          <h1>{active.name}</h1>
          {entries && (
            <span className="tl-stats">
              {count(entries.length, "entry", "entries")} · {count(commits, "commit")} · {count(folders.length, "folder")}
              {entries[0] && <> · since {shortDate(entries[0].ts, true)}</>}
            </span>
          )}
        </div>
        <span className="tl-hint">Drag to pan · pinch or {keys("⌘")}-scroll to zoom</span>
        <div className="seg" role="group" aria-label="Zoom level">
          {(Object.keys(PRESETS) as Scale[]).map((s) => (
            <button key={s} aria-pressed={scale === s} onClick={() => zoomTo(PRESETS[s])}>{s[0]!.toUpperCase() + s.slice(1)}</button>
          ))}
        </div>
        <div className="tl-zoom">
          <button className="icon-btn" aria-label="Zoom out (-)" title="Zoom out (-)" onClick={() => zoomTo(view.ppd / 1.5)}><Minus size={18} aria-hidden /></button>
          <button className="icon-btn" aria-label="Zoom in (+)" title="Zoom in (+)" onClick={() => zoomTo(view.ppd * 1.5)}><Plus size={18} aria-hidden /></button>
          <button className="bar-btn" onClick={lastWeek} title="Last 7 days (7)">7 days</button>
          <button className="bar-btn" onClick={fit} title="Fit all work (0)"><Maximize2 size={16} aria-hidden /> Fit</button>
        </div>
      </header>

      {error && <p className="form-error tl-error" role="alert">{error}</p>}

      <div className="tl-main">
        <div className="tl-corner" />
        <div className="tl-axis" aria-hidden>
          {!ticks.some((t) => t.major && tsX(t.ts) > -40 && tsX(t.ts) < 140) && (
            // zoomed in between month ticks: still say which month this is
            <span className="tl-tick tl-tick-pin" data-major>{new Date(origin + (view.x / view.ppd) * DAY).toLocaleDateString("en", { month: "short", year: "numeric" })}</span>
          )}
          {ticks.filter((t) => t.major || !ticks.some((m) => m.major && Math.abs(tsX(m.ts) - tsX(t.ts)) < 90)).map((t) => ( // a week label a day off a month label would overprint it
            <span key={t.ts} className="tl-tick" data-major={t.major || undefined} style={{ left: tsX(t.ts) }}>{t.label}</span>
          ))}
          {nowX > 0 && nowX < size.w && <span className="tl-now" style={{ left: nowX }}>Today</span>}
        </div>
        <div className="tl-heads">
          {layout.lanes.map((l) => {
            const f = folders.find((x) => x.id === l.id);
            const stats = laneStats(l.id);
            const Icon = f?.isGit ? FolderGit2 : FolderIcon;
            return (
              <div key={l.id} className="tl-head" style={{ top: l.top - view.y, height: l.height, ["--lane" as string]: laneColor(laneIds, l.id) }}>
                <span className="tl-head-name" title={f?.path}><Icon size={18} aria-hidden />{l.id === OTHER_LANE ? "Removed folders" : f?.name}</span>
                <span className="tl-head-kind">{f?.remote?.repo ?? (f?.isGit ? "git" : "folder")}</span>
                <span className="tl-head-stats">
                  {count(stats.length, "entry", "entries")} · {count(stats.reduce((n, p) => n + p.entry.commits.filter((c) => c.folderId === l.id).length, 0), "commit")}
                </span>
              </div>
            );
          })}
        </div>
        <div className="tl-view" data-pan={[more.left && "left", more.right && "right"].filter(Boolean).join(" ")} ref={box} onPointerDown={onPointerDown} onPointerMove={onPointerMove}
          onPointerUp={() => (drag.current = null)} onPointerCancel={() => (drag.current = null)}>
          {entries && size.w > 0 && (
            <Graph layout={layout} view={view} width={size.w} height={size.h} ticks={ticks} laneIds={laneIds} folders={folders}
              selected={selected} onSelect={select} />
          )}
        </div>
      </div>

      {entry && <Detail key={entry.id} entry={entry} folders={folders} laneIds={laneIds} onClose={() => setSelected(null)} />}
    </div>
  );
}
