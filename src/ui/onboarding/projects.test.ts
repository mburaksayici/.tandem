import { expect, test } from "bun:test";
import { panelName, planPanels, projectsOf } from "./projects";

const s = (id: string, cwd: string, updatedAt: number) => ({ agent: id === "b" ? "codex" as const : "claude" as const, id, cwd, title: id, updatedAt, imported: false });

test("sessions group by folder: busiest first, then most recent, scratch folders last", () => {
  const out = projectsOf([s("a", "/Users/me/api", 1), s("b", "/Users/me/web", 5), s("c", "/Users/me/api", 9), s("d", "/", 2), s("t1", "/private/tmp/x", 20), s("t2", "/private/tmp/x", 21)]);
  expect(out.map((p) => [p.name, p.sessions.map((x) => x.id)])).toEqual([["api", ["a", "c"]], ["web", ["b"]], ["/", ["d"]], ["x", ["t1", "t2"]]]);
  expect(out[1]!.sessions).toEqual([{ agent: "codex", id: "b" }]);
  expect(out[0]!.updatedAt).toBe(9);
});

test("any number of folders can be picked: a panel each while slots last, the last panel takes the rest", () => {
  const p = (name: string) => ({ cwd: `/${name}`, name, sessions: [], updatedAt: 0 });
  const names = (g: { name: string }[][]) => g.map((x) => x.map((y) => y.name));
  const five = ["a", "b", "c", "d", "e"].map(p);
  expect(names(planPanels(five.slice(0, 3), 4))).toEqual([["a"], ["b"], ["c"]]);
  expect(names(planPanels(five, 4))).toEqual([["a"], ["b"], ["c"], ["d", "e"]]);
  expect(names(planPanels(five, 1))).toEqual([["a", "b", "c", "d", "e"]]);
  expect(names(planPanels(five, 0))).toEqual([["a", "b", "c", "d", "e"]]);
  expect(panelName([p("a"), p("b"), p("c")])).toBe("a + 2 more");
});
