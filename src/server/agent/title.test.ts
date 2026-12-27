import { expect, test } from "bun:test";
import type { Message } from "@shared/types";
import { ask } from "./helper";
import type { AgentSdk } from "./sdk";
import { addSteps, generateTitle } from "./title";

const line = (turn: number, text = `line ${turn}`) => ({ turn, text });
const lines = (...turns: number[]) => turns.map((t) => line(t));

test("an eighth line drops the oldest", () => {
  expect(addSteps(lines(1, 2, 3, 4, 5, 6, 7), [line(9)], 9)).toEqual(lines(2, 3, 4, 5, 6, 7, 9));
});

test("one new line at a time, up to seven when there are none", () => {
  expect(addSteps(lines(1), lines(2, 3), 3)).toEqual(lines(1, 3));
  expect(addSteps([], lines(3, 1, 2), 3)).toEqual(lines(1, 2, 3));
  expect(addSteps([], lines(1, 2, 3, 4, 5, 6, 7, 8, 9), 9)).toEqual(lines(3, 4, 5, 6, 7, 8, 9));
});

test("covered, invented, repeated and blank lines are ignored", () => {
  expect(addSteps(lines(4), [line(4, "again"), line(2), line(9), line(5, "  ")], 5)).toEqual(lines(4));
  expect(addSteps([], [line(0), line(1, "first"), line(1, "second")], 1)).toEqual([line(1, "second")]);
});

test("the prompt lists the lines so far and only the turns after them", async () => {
  const messages = [1, 2, 3].flatMap((turn) => (["user", "assistant"] as const).map((role) => ({ turn, role, text: `${role} ${turn}` }) as Message));
  let prompt = "";
  const out = await generateTitle(async (job) => (prompt = job.prompt, { title: "T", summary: "S", steps: "nonsense" }), messages, [line(2, "Fixed login")]);
  expect(prompt).toContain("- Fixed login");
  expect(prompt).toContain("Turn 3\nuser: user 3\nassistant: assistant 3");
  expect(prompt).not.toContain("Turn 2");
  expect(out).toEqual({ title: "T", summary: "S", steps: [] }); // malformed lines do not cost the title
});

test("a helper agent without structured output gives lines too, even with the turn as text", async () => {
  const reply = 'Sure:\n```json\n{"title":"T","summary":"S","steps":[{"turn":"1","text":"Fixed login"}]}\n```';
  const sdk = { query: async function* () { yield { type: "result", subtype: "success", result: reply }; } } as unknown as AgentSdk;
  const messages = [{ turn: 1, role: "user", text: "fix login" } as Message];
  expect((await generateTitle((job) => ask(sdk, "codex", job), messages, [])).steps).toEqual([line(1, "Fixed login")]);
});
