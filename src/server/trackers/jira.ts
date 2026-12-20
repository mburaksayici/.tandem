import type { Task, TaskCategory } from "@shared/types";
import { basic, dayMs, httpJson, name, timeMs } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

const FIELDS = "summary,status,priority,assignee,project,duedate,updated";
const JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

type Raw = { key: string; fields?: { summary?: string; status?: { name?: string; statusCategory?: { key?: string } }; priority?: { name?: string };
  assignee?: { displayName?: string } | null; project?: { name?: string }; duedate?: string | null; updated?: string } };

const category = (key: string | undefined): TaskCategory => (key === "done" ? "done" : key === "indeterminate" ? "doing" : "todo");

export function mapIssue(host: string, i: Raw): Task {
  const f = i.fields ?? {};
  return {
    id: `jira:${host}:${i.key}`, kind: "jira", host, key: i.key, title: f.summary ?? "(untitled)",
    status: name(f.status) ?? "Open", category: category(f.status?.statusCategory?.key), project: name(f.project),
    assignee: name(f.assignee, "displayName"), priority: name(f.priority), due: dayMs(f.duedate), updatedAt: timeMs(f.updated),
    url: `https://${host}/browse/${i.key}`,
  };
}

/** Atlassian Cloud (*.atlassian.net): email + API token, v3 `search/jql` paged by token. Anything else is Data Center: a PAT as Bearer, v2 `search` paged by offset. */
export const createJira = (fetchFn: typeof fetch = fetch): Tracker => {
  const cloud = (host: string) => host.endsWith(".atlassian.net");
  const get = (host: string, path: string, cred: { token: string; username?: string }) => {
    if (cloud(host) && !cred.username) throw new Error("Jira Cloud needs your account email as well as the API token");
    const Authorization = cloud(host) ? basic(cred.username!, cred.token) : `Bearer ${cred.token}`;
    return httpJson(fetchFn, "Jira", `https://${host}${path}`, { headers: { Authorization } }) as Promise<any>;
  };
  return {
    kind: "jira", label: "Jira", defaultHost: null,
    async verify(host, cred) {
      const me = await get(host, `/rest/api/${cloud(host) ? 3 : 2}/myself`, cred);
      return me.displayName ?? me.emailAddress ?? "Jira user";
    },
    async mine(host, cred) {
      const out: Task[] = [];
      if (cloud(host)) {
        let next: string | undefined;
        do {
          const q = new URLSearchParams({ jql: JQL, fields: FIELDS, maxResults: "100", ...(next && { nextPageToken: next }) });
          const page = await get(host, `/rest/api/3/search/jql?${q}`, cred);
          out.push(...((page.issues ?? []) as Raw[]).map((i) => mapIssue(host, i)));
          next = page.isLast === false ? page.nextPageToken : undefined;
        } while (next && out.length < MAX_TASKS);
      } else {
        for (let start = 0; out.length < MAX_TASKS; start += 100) {
          const q = new URLSearchParams({ jql: JQL, fields: FIELDS, maxResults: "100", startAt: String(start) });
          const page = await get(host, `/rest/api/2/search?${q}`, cred);
          out.push(...((page.issues ?? []) as Raw[]).map((i) => mapIssue(host, i)));
          if (start + 100 >= (page.total ?? 0)) break;
        }
      }
      return out.slice(0, MAX_TASKS);
    },
  };
};
