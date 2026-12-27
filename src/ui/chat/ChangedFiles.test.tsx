import { afterAll, beforeAll, expect, test } from "bun:test";
import type { ConvStep } from "@shared/types";
import { renderToStaticMarkup } from "react-dom/server";

// the panel reads its tab from localStorage and the api module reads `window` at import
const saved = new Map<string, string>();
const globals = globalThis as Record<string, unknown>;
const before = { window: globals.window, localStorage: globals.localStorage };
let html: (steps: ConvStep[]) => string;
beforeAll(async () => {
  globals.window ??= globalThis;
  globals.localStorage = { getItem: (k: string) => saved.get(k) ?? null };
  const { SidePanel } = await import("./ChangedFiles");
  const noop = () => undefined;
  html = (steps) => renderToStaticMarkup(<SidePanel convId="c" steps={steps} folders={[]} diffs={[]} refresh={0} onOpen={noop} onJump={noop} />);
});
afterAll(() => { for (const [k, v] of Object.entries(before)) if (v === undefined) delete globals[k]; else globals[k] = v; });

test("Summary opens first, newest line at the bottom", () => {
  const out = html([{ turn: 1, text: "Fixed login" }, { turn: 3, text: "Moved sessions to Redis" }]);
  expect(out).toContain('aria-selected="true">Summary');
  expect(out.indexOf("Fixed login")).toBeLessThan(out.indexOf("Moved sessions to Redis"));
  expect(html([])).toContain("No summary yet");
});

test("the last picked tab is remembered", () => {
  saved.set("tandem.chat.sideTab", "changes");
  const out = html([{ turn: 1, text: "Fixed login" }]);
  expect(out).toContain('aria-selected="true">Changes');
  expect(out).not.toContain("Fixed login");
});
