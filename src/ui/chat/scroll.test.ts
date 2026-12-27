import { afterAll, beforeEach, expect, test } from "bun:test";
import { placeOf, revisit, savePlace } from "./scroll";

const HOUR = 60 * 60 * 1000;
const store = new Map<string, string>();
const globals = globalThis as Record<string, unknown>, before = globals.localStorage;
globals.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
afterAll(() => { if (before === undefined) delete globals.localStorage; else globals.localStorage = before; });
beforeEach(() => store.clear());

test("a place is kept for six hours", () => {
  savePlace("a", { turn: 3, offset: 40 }, 0);
  expect(placeOf("a", 6 * HOUR - 1)).toMatchObject({ turn: 3, offset: 40 });
  expect(placeOf("a", 6 * HOUR)).toBeNull();
  expect(placeOf("b", 0)).toBeNull();
});

test("coming back within six hours starts them again, later does not", () => {
  savePlace("a", { turn: 3, offset: 40 }, 0);
  expect(revisit("a", 5 * HOUR)).toBe(true);
  expect(revisit("a", 10 * HOUR)).toBe(true);
  expect(revisit("a", 16 * HOUR)).toBe(false);
});

test("reaching the bottom forgets the place, and only that chat's", () => {
  savePlace("a", { turn: 1, offset: 0 }, 0);
  savePlace("b", { turn: 2, offset: 0 }, 0);
  savePlace("a", null, 1);
  expect(placeOf("a", 1)).toBeNull();
  expect(placeOf("b", 1)).toMatchObject({ turn: 2 });
});

test("unreadable storage opens on the latest", () => {
  store.set("tandem.chat.scroll", "{oops");
  expect(placeOf("a")).toBeNull();
});
