import type { Task } from "@shared/types";
import { categoryOf } from "./categorize";
import { body, dayMs, httpJson, name, safeUrl, timeMs } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

const API = "https://app.asana.com/api/1.0";
const FIELDS = "name,notes,completed,due_on,permalink_url,modified_at,projects.name,memberships.section.name,assignee.name";

type Raw = { gid: string; name?: string; notes?: string; completed?: boolean; due_on?: string | null; permalink_url?: string; modified_at?: string;
  projects?: { name?: string }[]; memberships?: { section?: { name?: string } }[]; assignee?: { name?: string } | null };

export function mapTask(host: string, t: Raw): Task {
  const section = name(t.memberships?.[0]?.section);
  return {
    id: `asana:${host}:${t.gid}`, kind: "asana", host, key: `#${t.gid.slice(-6)}`, title: t.name ?? "(untitled)", description: body(t.notes),
    status: section ?? "Open", category: t.completed ? "done" : categoryOf(section),
    project: name(t.projects?.[0]), assignee: name(t.assignee), priority: null,
    due: dayMs(t.due_on), updatedAt: timeMs(t.modified_at), url: safeUrl(t.permalink_url),
  };
}

export const createAsana = (fetchFn: typeof fetch = fetch): Tracker => {
  const get = (path: string, token: string) => httpJson(fetchFn, "Asana", `${API}${path}`, { headers: { Authorization: `Bearer ${token}` } }) as Promise<any>;
  return {
    kind: "asana", label: "Asana", defaultHost: "app.asana.com",
    async verify(_host, cred) {
      const me = await get("/users/me", cred.token);
      return me.data?.name ?? me.data?.email ?? "Asana user";
    },
    async destinations(_host, cred) {
      const me = await get("/users/me", cred.token);
      const out: { id: string; name: string }[] = [];
      for (const ws of (me.data?.workspaces ?? []) as { gid: string; name?: string }[]) {
        const res = await get(`/projects?${new URLSearchParams({ workspace: ws.gid, archived: "false", opt_fields: "name", limit: "100" })}`, cred.token);
        for (const p of (res.data ?? []) as { gid: string; name: string }[]) out.push({ id: p.gid, name: `${ws.name ?? "Workspace"} / ${p.name}` });
      }
      return out;
    },
    async create(_host, cred, { title, notes, destination }) {
      const made = await httpJson(fetchFn, "Asana", `${API}/tasks?opt_fields=permalink_url`, { method: "POST", headers: { Authorization: `Bearer ${cred.token}` },
        json: { data: { name: title, ...(notes && { notes }), projects: [destination], assignee: "me" } } }) as { data?: { permalink_url?: string } };
      return { url: safeUrl(made.data?.permalink_url) };
    },
    async mine(host, cred) {
      const me = await get("/users/me", cred.token);
      const out: Task[] = [];
      for (const ws of (me.data?.workspaces ?? []) as { gid: string }[]) {
        let offset: string | undefined;
        do {
          const q = new URLSearchParams({ assignee: "me", workspace: ws.gid, completed_since: "now", opt_fields: FIELDS, limit: "100", ...(offset && { offset }) });
          const page = await get(`/tasks?${q}`, cred.token);
          for (const t of page.data ?? []) out.push(mapTask(host, t));
          offset = page.next_page?.offset;
        } while (offset && out.length < MAX_TASKS);
      }
      return out.filter((t) => t.category !== "done").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TASKS);
    },
  };
};
