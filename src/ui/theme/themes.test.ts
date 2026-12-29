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

const base = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const glowOf = (half: "dark" | "light") => parseInt([...base.matchAll(/--glow-a: (\d+)%/g)][half === "dark" ? 0 : 1]![1]!) / 100;
const oklab = (hex: string) => {
  const [r, g, b] = rgb(hex).map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) as [number, number, number];
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b);
  return [0.2105 * l + 0.7936 * m - 0.0041 * s, 1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s];
};
const apart = (a: string, b: string) => 100 * Math.hypot(...oklab(a).map((v, i) => v - oklab(b)[i]!));

test("there are 32 themes with their own names", () => {
  expect(new Set(FAMILIES.flatMap((f) => [f.dark, f.light])).size).toBe(32);
});

for (const f of FAMILIES) for (const half of ["dark", "light"] as const) {
  test(`${f[half]} is readable on every surface and under its brightest light`, () => {
    const t = tokens(`[data-style="${f.id}"]${half === "light" ? '[data-theme="light"]' : ""}`);
    const glow = glowOf(half); // the strength tokens.css really draws
    const grounds = [...["bg-app", "bg", "surface", "surface-2"].map((k) => rgb(t[k]!)), mix(t.bg!, t["glow-1"]!, glow), mix(t.bg!, t["glow-2"]!, glow)];
    const low = (ink: string, on: number[][]) => Math.min(...on.map((g) => ratio(rgb(t[ink]!), g)));
    expect(low("text", [...grounds, rgb(t["surface-3"]!)])).toBeGreaterThanOrEqual(7);
    for (const ink of ["text-dim", "accent", "ok", "warn", "err"]) expect(low(ink, [...grounds, rgb(t["surface-3"]!)])).toBeGreaterThanOrEqual(4.5);
    expect(low("text-faint", grounds)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(rgb(t["primary-fg"]!), rgb(t.primary!))).toBeGreaterThanOrEqual(4.5);
    // a card is found by its tone, a field by its edge, and no status can be taken for the accent
    expect(ratio(rgb(t.surface!), rgb(t.bg!))).toBeGreaterThanOrEqual(half === "dark" ? 1.14 : 1.06);
    for (const g of ["bg", "surface", "surface-2"]) expect(ratio(rgb(t["border-field"]!), rgb(t[g]!))).toBeGreaterThanOrEqual(3);
    expect(ratio(rgb(t["text-dim"]!), rgb(t["text-faint"]!))).toBeGreaterThanOrEqual(1.45);
    for (const k of ["ok", "warn", "err"]) expect(apart(t[k]!, t.accent!)).toBeGreaterThanOrEqual(half === "dark" ? 11.5 : 9); // light ink has less room to move
    expect(ratio(rgb(t["accent-fg"]!), rgb(t.accent!))).toBeGreaterThanOrEqual(4.5);
  });
}

// the older themes (tokens.css) keep their known colours, so body text has a lower floor than in the 32
const classics = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
for (const id of ["graphite", "solarized", "contrast", "monokai", "abyss", "quiet", "classic"]) for (const half of ["dark", "light"] as const) {
  const selector = id === "classic" ? (half === "dark" ? ':root, [data-style="classic"]' : '[data-theme="light"]') : `[data-style="${id}"]${half === "light" ? '[data-theme="light"]' : ""}`;
  const body = classics.split(`\n${selector} {`).slice(1).map((b) => b.split("\n}")[0]!).find((b) => b.includes("--bg-app:"));
  if (!body) continue; // one-half themes
  test(`${id} ${half} is readable`, () => {
    const t = Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{3,6});/g)].map((m) => [m[1]!, m[2]!.length === 4 ? m[2]!.replace(/[0-9a-f]/g, "$&$&") : m[2]!]));
    for (const ink of ["text", "text-dim", "text-faint", "accent", "ok", "warn", "err"]) for (const g of ["bg-app", "bg", "surface", "surface-2"])
      expect(ratio(rgb(t[ink]!), rgb(t[g]!))).toBeGreaterThanOrEqual(4.5);
    for (const g of ["bg", "surface", "surface-2"]) expect(ratio(rgb(t["border-field"]!), rgb(t[g]!))).toBeGreaterThanOrEqual(3);
    for (const fill of ["primary", "accent"]) expect(ratio(rgb(t[`${fill}-fg`]!), rgb(t[fill]!))).toBeGreaterThanOrEqual(4.5);
  });
}
