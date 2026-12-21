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
