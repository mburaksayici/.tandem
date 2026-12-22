import type { Task } from "@shared/types";
import { categoryOf } from "./categorize";
import { baseUrl, body, dayMs, httpJson, name, timeMs } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

type Raw = { id: number; subject?: string; description?: string | null; status?: { id: number; name?: string }; priority?: { name?: string }; project?: { name?: string };
  assigned_to?: { name?: string }; due_date?: string | null; updated_on?: string };

export function mapIssue(host: string, i: Raw, closed: Set<number>): Task {
  const status = name(i.status);
  return {
    id: `redmine:${host}:${i.id}`, kind: "redmine", host, key: `#${i.id}`, title: i.subject ?? "(untitled)", description: body(i.description),
    status: status ?? "Open", category: i.status && closed.has(i.status.id) ? "done" : categoryOf(status),
    project: name(i.project), assignee: name(i.assigned_to), priority: name(i.priority),
    due: dayMs(i.due_date), updatedAt: timeMs(i.updated_on), url: `${baseUrl(host)}/issues/${i.id}`,
  };
}

export const createRedmine = (fetchFn: typeof fetch = fetch): Tracker => {
  const get = (host: string, path: string, key: string) =>
    httpJson(fetchFn, "Redmine", `${baseUrl(host)}${path}`, { headers: { "X-Redmine-API-Key": key } }).catch((err: Error) => {
      // a Redmine without "Enable REST API" answers 403/404 with an HTML page
      if (/HTTP (403|404)/.test(err.message)) throw new Error("Redmine: the REST API looks disabled or the address is wrong (Administration → Settings → API → Enable REST API)");
      throw err;
    }) as Promise<any>;
  return {
    kind: "redmine", label: "Redmine", defaultHost: null,
    async verify(host, cred) {
      const me = await get(host, "/users/current.json", cred.token);
      return me.user?.login ?? "Redmine user";
    },
    async destinations(host, cred) {
      const res = await get(host, "/projects.json?limit=100", cred.token);
      return ((res.projects ?? []) as { id: number; name: string }[]).map((p) => ({ id: String(p.id), name: p.name }));
    },
    async create(host, cred, { title, notes, destination }) {
      const me = await get(host, "/users/current.json", cred.token);
      const made = await httpJson(fetchFn, "Redmine", `${baseUrl(host)}/issues.json`, { method: "POST", headers: { "X-Redmine-API-Key": cred.token },
        json: { issue: { project_id: destination, subject: title, ...(notes && { description: notes }), assigned_to_id: me.user.id } } }) as { issue?: { id: number } };
      return { url: `${baseUrl(host)}/issues/${made.issue?.id}` };
    },
    async mine(host, cred) {
      const statuses = await get(host, "/issue_statuses.json", cred.token);
      const closed = new Set<number>(((statuses.issue_statuses ?? []) as { id: number; is_closed?: boolean }[]).filter((s) => s.is_closed).map((s) => s.id));
      const out: Task[] = [];
      for (let offset = 0; out.length < MAX_TASKS; offset += 100) {
        const res = await get(host, `/issues.json?assigned_to_id=me&status_id=open&sort=updated_on:desc&limit=100&offset=${offset}`, cred.token);
        out.push(...((res.issues ?? []) as Raw[]).map((i) => mapIssue(host, i, closed)));
        if (offset + 100 >= (res.total_count ?? 0)) break;
      }
      return out.slice(0, MAX_TASKS);
    },
  };
};
