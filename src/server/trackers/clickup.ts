import type { Task, TaskCategory } from "@shared/types";
import { body, httpJson, name, safeUrl } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

const API = "https://api.clickup.com/api/v2";

type Raw = { id: string; custom_id?: string | null; name?: string; text_content?: string; description?: string; status?: { status?: string; type?: string }; priority?: { priority?: string } | null;
  due_date?: string | null; date_updated?: string; url?: string; list?: { name?: string }; assignees?: { username?: string }[] };

const category = (type: string | undefined): TaskCategory => (type === "done" || type === "closed" ? "done" : type === "open" ? "todo" : "doing");
const ms = (v: unknown) => (v ? Number(v) || null : null); // ClickUp sends epoch ms as strings

export function mapTask(host: string, t: Raw): Task {
  return {
    id: `clickup:${host}:${t.id}`, kind: "clickup", host, key: t.custom_id ?? `#${t.id}`, title: t.name ?? "(untitled)",
    description: body(t.text_content || t.description), // text_content is the markdown-free copy
    status: t.status?.status ?? "open", category: category(t.status?.type), project: name(t.list), assignee: name(t.assignees?.[0], "username"),
    priority: name(t.priority, "priority"), due: ms(t.due_date), updatedAt: ms(t.date_updated) ?? 0, url: safeUrl(t.url),
  };
}

export const createClickUp = (fetchFn: typeof fetch = fetch): Tracker => {
  const get = (path: string, token: string) => httpJson(fetchFn, "ClickUp", `${API}${path}`, { headers: { Authorization: token } }) as Promise<any>; // no "Bearer"
  return {
    kind: "clickup", label: "ClickUp", defaultHost: "clickup.com",
    async verify(_host, cred) {
      const me = await get("/user", cred.token);
      return me.user?.username ?? me.user?.email ?? "ClickUp user";
    },
    async destinations(_host, cred) {
      const out: { id: string; name: string }[] = [];
      const lists = (xs: unknown) => ((xs ?? []) as { id: string; name: string }[]);
      for (const team of lists((await get("/team", cred.token)).teams)) {
        for (const space of lists((await get(`/team/${team.id}/space?archived=false`, cred.token)).spaces)) {
          const [loose, folders] = await Promise.all([get(`/space/${space.id}/list?archived=false`, cred.token), get(`/space/${space.id}/folder?archived=false`, cred.token)]);
          for (const l of lists(loose.lists)) out.push({ id: l.id, name: `${space.name} / ${l.name}` });
          for (const f of (folders.folders ?? []) as { name: string; lists?: { id: string; name: string }[] }[]) for (const l of f.lists ?? []) out.push({ id: l.id, name: `${space.name} / ${f.name} / ${l.name}` });
        }
      }
      return out;
    },
    async create(_host, cred, { title, notes, destination }) {
      const me = await get("/user", cred.token);
      const made = await httpJson(fetchFn, "ClickUp", `${API}/list/${encodeURIComponent(destination)}/task`, { method: "POST", headers: { Authorization: cred.token },
        json: { name: title, ...(notes && { description: notes }), assignees: [me.user.id] } }) as { url?: string };
      return { url: safeUrl(made.url) };
    },
    async mine(host, cred) {
      const me = await get("/user", cred.token);
      const teams = await get("/team", cred.token);
      const out: Task[] = [];
      for (const team of (teams.teams ?? []) as { id: string }[]) {
        for (let page = 0; out.length < MAX_TASKS; page++) {
          const q = new URLSearchParams({ "assignees[]": String(me.user.id), subtasks: "true", order_by: "updated", reverse: "true", page: String(page) });
          const res = await get(`/team/${team.id}/task?${q}`, cred.token);
          const tasks = (res.tasks ?? []) as Raw[];
          out.push(...tasks.map((t) => mapTask(host, t)));
          if (tasks.length < 100) break;
        }
      }
      return out.filter((t) => t.category !== "done").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TASKS);
    },
  };
};
