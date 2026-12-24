import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { FAMILIES } from "./themes";

const css = readFileSync(new URL("./themes.css", import.meta.url), "utf8");
const tokens = (selector: string) => {
  const body = css.split(`${selector} {`)[1]?.split("}")[0];
  if (!body) throw new Error(`no block for ${selector}`);
  return Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const lum = (c: number[]) => { const [r, g, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const mix = (a: string, b: string, t: number) => rgb(a).map((v, i) => v * (1 - t) + rgb(b)[i]! * t);

test("there are 30 themes with their own names", () => {
  expect(new Set(FAMILIES.flatMap((f) => [f.dark, f.light])).size).toBe(30);
});

for (const f of FAMILIES) for (const half of ["dark", "light"] as const) {
  test(`${f[half]} is readable on every surface and under its brightest light`, () => {
    const t = tokens(`[data-style="${f.id}"]${half === "light" ? '[data-theme="light"]' : ""}`);
    const glow = half === "dark" ? 0.25 : 0.5;
    const grounds = [...["bg-app", "bg", "surface", "surface-2"].map((k) => rgb(t[k]!)), mix(t.bg!, t["glow-1"]!, glow), mix(t.bg!, t["glow-2"]!, glow)];
    const low = (ink: string, on: number[][]) => Math.min(...on.map((g) => ratio(rgb(t[ink]!), g)));
    expect(low("text", [...grounds, rgb(t["surface-3"]!)])).toBeGreaterThanOrEqual(7);
    for (const ink of ["text-dim", "accent", "ok", "warn", "err"]) expect(low(ink, [...grounds, rgb(t["surface-3"]!)])).toBeGreaterThanOrEqual(4.5);
    expect(low("text-faint", grounds)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(t["primary-fg"]!), rgb(t.primary!))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(t["accent-fg"]!), rgb(t.accent!))).toBeGreaterThanOrEqual(4.5);
  });
}
