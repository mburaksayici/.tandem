// Where the user left each chat, so opening it again lands there; after six hours away it opens on the latest message.
const KEY = "tandem.chat.scroll", FRESH_MS = 6 * 60 * 60 * 1000;

/** A turn and how far below its top the view starts: survives new turns and, roughly, another pane width. */
export interface Place { turn: number; offset: number }
type Saved = Record<string, Place & { at: number }>;

/** Every place still fresh; the rest are dropped with the next write. */
function load(now: number): Saved {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved).filter(([, p]) => now - p.at < FRESH_MS));
  } catch {
    return {};
  }
}

export const placeOf = (convId: string, now = Date.now()): Place | null => load(now)[convId] ?? null;

/** `null`: at the bottom, nothing to come back to. */
export function savePlace(convId: string, place: Place | null, now = Date.now()) {
  const all = load(now);
  if (place) all[convId] = { turn: place.turn, offset: place.offset, at: now };
  else if (all[convId]) delete all[convId];
  else return;
  localStorage.setItem(KEY, JSON.stringify(all));
}

/** The user is back at a scrolled-up chat: six hours start again. False if they were already over. */
export function revisit(convId: string, now = Date.now()): boolean {
  const place = placeOf(convId, now);
  if (place) savePlace(convId, place, now);
  return !!place;
}

// offsets between turns, not screen rects: those are off while a card animates or the app is zoomed
const turnsIn = (scroller: HTMLElement) => [...scroller.querySelectorAll<HTMLElement>("[data-turn]")];

export function readPlace(scroller: HTMLElement): Place | null {
  const turns = turnsIn(scroller), top = (t: HTMLElement) => t.offsetTop - turns[0]!.offsetTop;
  const at = turns.findLast((t) => top(t) <= scroller.scrollTop);
  return at ? { turn: Number(at.dataset.turn), offset: Math.round(scroller.scrollTop - top(at)) } : null;
}

/** False if that turn is not in the chat any more. */
export function goToPlace(scroller: HTMLElement, place: Place): boolean {
  const turns = turnsIn(scroller), at = turns.find((t) => t.dataset.turn === String(place.turn));
  if (at) scroller.scrollTop = at.offsetTop - turns[0]!.offsetTop + place.offset;
  return !!at;
}
