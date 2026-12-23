import { expect, test } from "bun:test";
import { projectsOf } from "./projects";

const s = (id: string, cwd: string, updatedAt: number) => ({ agent: id === "b" ? "codex" as const : "claude" as const, id, cwd, title: id, updatedAt, imported: false });

test("sessions group by folder: busiest first, then most recent, scratch folders last", () => {
  const out = projectsOf([s("a", "/Users/me/api", 1), s("b", "/Users/me/web", 5), s("c", "/Users/me/api", 9), s("d", "/", 2), s("t1", "/private/tmp/x", 20), s("t2", "/private/tmp/x", 21)]);
  expect(out.map((p) => [p.name, p.sessions.map((x) => x.id)])).toEqual([["api", ["a", "c"]], ["web", ["b"]], ["/", ["d"]], ["x", ["t1", "t2"]]]);
  expect(out[1]!.sessions).toEqual([{ agent: "codex", id: "b" }]);
  expect(out[0]!.updatedAt).toBe(9);
});
