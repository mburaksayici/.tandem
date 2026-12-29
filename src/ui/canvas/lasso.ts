export interface Pt { x: number; y: number }

/** Ray casting: is `p` inside the closed polygon `poly`? */
export function inside(poly: Pt[], p: Pt): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** Cells of a grid for `n` members from `origin`: roughly square unless `columns` is given, each cell `w` x `h` plus `gap`. */
export function gridSlots(n: number, origin: Pt, w: number, h: number, gap: number, columns?: number): Pt[] {
  const cols = columns ?? Math.ceil(Math.sqrt(n));
  return Array.from({ length: n }, (_, i) => ({ x: origin.x + (i % cols) * (w + gap), y: origin.y + Math.floor(i / cols) * (h + gap) }));
}

export interface Block { ids: string[]; boxed: boolean } // ids newest first
export interface Cell { w: number; h: number; gap: number; side: number; top: number; between: number }

/**
 * Card spots for a tidy canvas: blocks in the order given (newest first) fill rows from the top-left, each block a square-ish
 * grid of its cards with room for the group's frame. Rows are about as wide as `aspect` (width / height) asks for the whole lot.
 */
export function arrange(blocks: Block[], c: Cell, aspect: number): Map<string, Pt> {
  const sized = blocks.filter((b) => b.ids.length).map((b) => {
    const cols = Math.ceil(Math.sqrt(b.ids.length)), rows = Math.ceil(b.ids.length / cols);
    const [side, top] = b.boxed ? [c.side, c.top] : [0, 0];
    return { b, cols, side, top, w: cols * (c.w + c.gap) - c.gap + 2 * side, h: rows * (c.h + c.gap) - c.gap + top + side };
  });
  const area = sized.reduce((s, k) => s + (k.w + c.between) * (k.h + c.between), 0);
  const rowW = Math.max(...sized.map((k) => k.w), Math.sqrt(area * aspect));
  const at = new Map<string, Pt>();
  let x = 0, y = 0, rowH = 0;
  for (const k of sized) {
    if (x > 0 && x + k.w > rowW) { x = 0; y += rowH + c.between; rowH = 0; }
    gridSlots(k.b.ids.length, { x: x + k.side, y: y + k.top }, c.w, c.h, c.gap, k.cols).forEach((p, i) => at.set(k.b.ids[i]!, p));
    x += k.w + c.between;
    rowH = Math.max(rowH, k.h);
  }
  return at;
}

/** Where to look when the cards do not all fit at a readable size: centred on `at`, never past the edge of `all`. Sizes in screen pixels, `pad` kept clear on each side. */
export function viewAt(all: { x: number; y: number; width: number; height: number }, at: Pt, view: { width: number; height: number }, zoom: number, pad: { top: number; right: number; bottom: number; left: number }) {
  const one = (start: number, size: number, mid: number, room: number, before: number, after: number) => {
    const first = before - start * zoom, last = room - after - (start + size) * zoom; // the offsets that show the first and the last card
    if (last >= first) return first; // this way everything fits: from the start
    return Math.min(first, Math.max(last, before + (room - before - after) / 2 - mid * zoom));
  };
  return { x: one(all.x, all.width, at.x, view.width, pad.left, pad.right), y: one(all.y, all.height, at.y, view.height, pad.top, pad.bottom), zoom };
}
