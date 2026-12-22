import { expect, test } from "bun:test";
import { VOICES, voiceOf } from "./beep";

test("30 panel sounds, all different, and neighbours differ in both pattern and timbre", () => {
  expect(VOICES).toBe(30);
  const all = Array.from({ length: VOICES }, (_, i) => voiceOf(i));
  expect(new Set(all.map((v) => JSON.stringify(v))).size).toBe(30);
  for (let i = 1; i < VOICES; i++) {
    expect(all[i]!.pattern).not.toBe(all[i - 1]!.pattern);
    expect(all[i]!.timbre).not.toBe(all[i - 1]!.timbre);
  }
});
