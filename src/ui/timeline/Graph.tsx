// The drawn timeline in screen coordinates: grid, lane rails, merge connectors, conversation links, dots and cards.
import type { Folder, Id, TimelineEntry } from "@shared/types";
import { GitCommitHorizontal, GitMerge } from "lucide-react";
import { cardSize, DAY, sameConversationLinks, type Layout, type Placed, type Tick } from "./layout";

export interface View { ppd: number; x: number; y: number } // px per day, scroll in px

export const laneColor = (laneIds: Id[], id: Id) => {
  const i = laneIds.indexOf(id);
  return i < 0 ? "var(--text-dim)" : `var(--lane-${(i % 8) + 1})`;
};

export const shortDate = (ts: number, withYear = false) =>
  new Date(ts).toLocaleDateString("en", { month: "short", day: "numeric", ...(withYear && { year: "numeric" }) });
const time = (ts: number) => new Date(ts).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false });
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function Graph(props: {
  layout: Layout; view: View; width: number; height: number; ticks: Tick[]; laneIds: Id[]; folders: Folder[];
  selected: Id | null; onSelect(id: Id): void;
}) {
  const { layout, view, width, height, laneIds, folders } = props;
  const sx = (x: number) => x - view.x;
  const sy = (y: number) => y - view.y;
  const tsX = (ts: number) => sx(((ts - layout.origin) / DAY) * view.ppd);
  const railOf = new Map(layout.lanes.map((l) => [l.id, l.railY]));
  const size = cardSize(view.ppd);
  const visible = (p: Placed) => sx(p.cardX) < width + 40 && sx(p.cardX + size.w) > -40;
  const nowX = tsX(Date.now());
  const color = (id: Id) => laneColor(laneIds, id);

  // a lane's rail is solid where it has work (first to last dot), faint before and after
  const spans = new Map<Id, [number, number]>();
  for (const p of layout.placed) for (const id of p.lanes) {
    const s = spans.get(id);
    spans.set(id, s ? [Math.min(s[0], p.x), Math.max(s[1], p.x)] : [p.x, p.x]);
  }

  return (
    <>
      <svg className="tl-svg" width={width} height={height} aria-hidden>
        {layout.lanes.map((l, i) => i % 2 === 1 && <rect key={l.id} className="tl-band" x={0} y={sy(l.top)} width={width} height={l.height} />)}
        {props.ticks.map((t) => <line key={t.ts} className="tl-grid" data-major={t.major || undefined} x1={tsX(t.ts)} x2={tsX(t.ts)} y1={0} y2={height} />)}
        {layout.lanes.map((l) => {
          const span = spans.get(l.id);
          const y = sy(l.railY);
          return (
            <g key={l.id} style={{ color: color(l.id) }}>
              <line className="tl-rail-faint" x1={0} x2={width} y1={y} y2={y} />
              {span && <line className="tl-rail" x1={sx(span[0])} x2={sx(span[1])} y1={y} y2={y} />}
            </g>
          );
        })}
        {nowX > 0 && nowX < width && <line className="tl-today" x1={nowX} x2={nowX} y1={0} y2={height} />}
        {sameConversationLinks(layout.placed).map(([a, b]) => {
          const [xa, ya, xb, yb] = [sx(a.x), sy(railOf.get(a.lane)!), sx(b.x), sy(railOf.get(b.lane)!)];
          const lift = Math.min(30, Math.abs(xb - xa) / 3);
          const d = ya === yb
            ? `M${xa},${ya} C${xa},${ya - lift} ${xb},${yb - lift} ${xb},${yb}`
            : `M${xa},${ya} C${(xa + xb) / 2},${ya} ${(xa + xb) / 2},${yb} ${xb},${yb}`;
          return <path key={`${a.entry.id}-${b.entry.id}`} className="tl-link" d={d} />;
        })}
        {layout.placed.filter(visible).map((p) => {
          const x = sx(p.x);
          const home = sy(railOf.get(p.lane)!);
          const merge = p.lanes.filter((id) => id !== p.lane);
          return (
            <g key={p.entry.id} data-selected={props.selected === p.entry.id || undefined} className="tl-node">
              {merge.map((id) => {
                const y = sy(railOf.get(id)!);
                // leaves its own rail and curves down into the card's dot, like a branch merging
                return <path key={id} className="tl-merge" style={{ color: color(id) }}
                  d={`M${x - 30},${y} C${x - 4},${y} ${x},${y + 12} ${x},${y + 26} L${x},${home - 10}`} />;
              })}
              {merge.map((id) => <circle key={id} className="tl-dot-merge" style={{ color: color(id) }} cx={x - 30} cy={sy(railOf.get(id)!)} r={5} />)}
              <line className="tl-stem" style={{ color: color(p.lane) }} x1={x} x2={x} y1={home} y2={sy(p.cardY)} />
              <circle className="tl-dot" style={{ color: color(p.lane) }} cx={x} cy={home} r={merge.length ? 9 : 7} />
              {merge.length > 0 && <circle className="tl-dot-core" cx={x} cy={home} r={3} />}
            </g>
          );
        })}
      </svg>

      {layout.placed.filter(visible).map((p) => {
        const { entry } = p;
        const touched = p.lanes.map((id) => folders.find((f) => f.id === id)?.name ?? "removed folder");
        return (
          <div key={entry.id} role="button" tabIndex={0} className="tl-card" data-full={size.h > 100 || undefined} data-selected={props.selected === entry.id || undefined}
            style={{ left: sx(p.cardX), top: sy(p.cardY), width: size.w, minHeight: size.h, ["--lane" as string]: color(p.lane) }}
            onClick={() => props.onSelect(entry.id)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), props.onSelect(entry.id))} aria-label={`${entry.title}, ${shortDate(entry.ts, true)}`}>
            <span className="tl-card-meta">
              <time dateTime={new Date(entry.ts).toISOString()}>{shortDate(entry.ts)} · {time(entry.ts)}</time>
              {entry.commits.length > 0 && <span className="tl-count"><GitCommitHorizontal size={15} aria-hidden />{entry.commits.length}</span>}
              {p.lanes.length > 1 && <span className="tl-count"><GitMerge size={15} aria-hidden />{p.lanes.length}</span>}
            </span>
            <span className="tl-card-title">{entry.title}</span>
            {size.h > 100 && <span className="tl-card-text">{entry.paragraph}</span>}
            {props.selected === entry.id && <Commits entry={entry} folders={folders} max={5} />}
            {size.h > 100 && p.lanes.length > 1 && (
              <span className="tl-card-lanes">
                {p.lanes.map((id, i) => <span key={id}><i style={{ background: color(id) }} />{touched[i]}</span>)}
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

/** Short sha + subject per commit, newest first. */
export function Commits(props: { entry: TimelineEntry; folders: Folder[]; max?: number }) {
  const shown = props.entry.commits.slice(0, props.max);
  if (!shown.length) return null;
  const more = props.entry.commits.length - shown.length;
  return (
    <ul className="tl-commits">
      {shown.map((c) => (
        <li key={c.folderId + c.sha}>
          <code>{c.sha.slice(0, 7)}</code>
          <span className="tl-commit-subject">{c.subject}</span>
          {props.max === undefined && <span className="tl-commit-where">{props.folders.find((f) => f.id === c.folderId)?.name} · {shortDate(c.ts)}</span>}
        </li>
      ))}
      {more > 0 && <li className="tl-commits-more">{count(more, "more commit")}</li>}
    </ul>
  );
}
