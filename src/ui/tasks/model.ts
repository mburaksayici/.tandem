// Pure helpers for the Tasks page: filter, group, sort, due dates.
import type { Task, TaskCategory, TrackerKind } from "@shared/types";
import { trackerInfo } from "./trackers";

export interface Filter { query: string; tracker: TrackerKind | "all"; account: string | "all"; category: TaskCategory | "open" }

export const accountKey = (t: { kind: TrackerKind; host: string }) => `${t.kind}:${t.host}`;

export function filterTasks(tasks: Task[], f: Filter): Task[] {
  const q = f.query.trim().toLowerCase();
  return tasks.filter((t) =>
    (f.account === "all" || accountKey(t) === f.account) && (f.tracker === "all" || t.kind === f.tracker) &&
    (f.category === "open" ? t.category !== "done" : t.category === f.category) &&
    (!q || [t.key, t.title, t.project, t.status, t.assignee].some((s) => s?.toLowerCase().includes(q))));
}

const ORDER: TaskCategory[] = ["doing", "todo", "done"];

/** Doing first, then todo; inside a group the earliest due date first (undated last), then the most recently updated. */
export function groupTasks(tasks: Task[]): { category: TaskCategory; tasks: Task[] }[] {
  const due = (t: Task) => t.due ?? Infinity;
  return ORDER.map((category) => ({ category, tasks: tasks.filter((t) => t.category === category).sort((a, b) => due(a) - due(b) || b.updatedAt - a.updatedAt) }))
    .filter((g) => g.tasks.length);
}

const DAY = 86_400_000;

/** "3 days overdue", "Today", "Tomorrow", "Mar 4"; due dates are UTC midnight, so compare against today's UTC midnight. */
export function dueLabel(due: number, now = Date.now()): { text: string; overdue: boolean } {
  const days = Math.round((due - Math.floor(now / DAY) * DAY) / DAY);
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} overdue`, overdue: true };
  if (days === 0) return { text: "Today", overdue: false };
  if (days === 1) return { text: "Tomorrow", overdue: false };
  return { text: new Date(due).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" }), overdue: false };
}

/** The prompt that hands a task to the agent. */
export const taskPrompt = (t: Task) => {
  const fields: [string, string | null][] = [["Status", t.status], ["Project", t.project], ["Priority", t.priority], ["Assignee", t.assignee], ["Due", t.due ? dueLabel(t.due).text : null]];
  const meta = fields.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `This is task ${t.key} from ${trackerInfo(t.kind).label}: ${t.url}\n\n${t.title}\n${meta}${t.description ? `\n\nDescription:\n${t.description}` : ""}\n\nWork on this task.`;
};
