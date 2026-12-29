import { expect, test } from "bun:test";
import { keys, mod, panelMod } from "./keys";

const press = (o: object) => ({ metaKey: false, ctrlKey: false, altKey: false, ...o });
test("the main modifier is ⌘ on a Mac and Ctrl elsewhere", () => {
  expect([mod(press({ metaKey: true }), true), mod(press({ ctrlKey: true }), true)]).toEqual([true, false]);
  expect([mod(press({ metaKey: true }), false), mod(press({ ctrlKey: true }), false)]).toEqual([false, true]);
});
test("panels never share a key with sections (Ctrl+1)", () => {
  expect(panelMod(press({ ctrlKey: true }), false)).toBe(false);
  expect(panelMod(press({ altKey: true }), false)).toBe(true);
  expect(panelMod(press({ metaKey: true }), true)).toBe(true);
});
test("labels name the keys this keyboard has", () => {
  expect(keys("⇧⌘L", true)).toBe("⇧⌘L");
  expect(["⌘K", "⇧⌘L", "⌘↵", "⌃1", "⌘"].map((k) => keys(k, false))).toEqual(["Ctrl+K", "Shift+Ctrl+L", "Ctrl+Enter", "Ctrl+1", "Ctrl"]);
});
