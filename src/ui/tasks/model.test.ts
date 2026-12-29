import { expect, test } from "bun:test";
import type { Task } from "@shared/types";
import { dueLabel, filterTasks, groupTasks, taskPrompt } from "./model";

const t = (o: Partial<Task>): Task => ({ id: "x", kind: "asana", host: "h", key: "#1", title: "Task", description: null, status: "Open", category: "todo", project: null, assignee: null, priority: null, due: null, updatedAt: 0, url: "", ...o });
const all = { query: "", tracker: "all", account: "all", category: "open" } as const;

test("filters by text across key, title, project and status; open hides done", () => {
  const tasks = [t({ id: "1", title: "Fix login" }), t({ id: "2", project: "Billing" }), t({ id: "3", category: "done", title: "Fix old" })];
  expect(filterTasks(tasks, { ...all, query: "fix" }).map((x) => x.id)).toEqual(["1"]);
  expect(filterTasks(tasks, { ...all, query: "bill" }).map((x) => x.id)).toEqual(["2"]);
  expect(filterTasks(tasks, { ...all, category: "done" }).map((x) => x.id)).toEqual(["3"]);
  expect(filterTasks([t({ kind: "jira" }), t({ kind: "asana" })], { ...all, tracker: "jira" })).toHaveLength(1);
});

test("groups doing before todo, due soonest first, undated last", () => {
  const g = groupTasks([t({ id: "a", due: null, updatedAt: 9 }), t({ id: "b", due: 200 }), t({ id: "c", due: 100 }), t({ id: "d", category: "doing" })]);
  expect(g.map((x) => x.category)).toEqual(["doing", "todo"]);
  expect(g[1]!.tasks.map((x) => x.id)).toEqual(["c", "b", "a"]);
});

test("due labels are relative to today (UTC)", () => {
  const now = Date.UTC(2025, 2, 10, 15);
  expect(dueLabel(Date.UTC(2025, 2, 7), now)).toEqual({ text: "3 days overdue", overdue: true });
  expect(dueLabel(Date.UTC(2025, 2, 10), now).text).toBe("Today");
  expect(dueLabel(Date.UTC(2025, 2, 11), now).text).toBe("Tomorrow");
});

test("the agent prompt says where the task comes from", () => {
  const p = taskPrompt(t({ kind: "jira", key: "A-1", title: "Do it", url: "https://x.test/A-1" }));
  expect(p).toStartWith("This is task A-1 from Jira: https://x.test/A-1");
  expect(p).toContain("Do it");
  expect(taskPrompt(t({ description: "Steps: click pay" }))).toContain("Description:\nSteps: click pay");
});
