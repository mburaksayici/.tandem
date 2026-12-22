import type { Task } from "@shared/types";
import { categoryOf } from "./categorize";
import { dayMs, httpJson, safeUrl, timeMs } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

const API = "https://api.monday.com/v2";
const VERSION = "2024-10"; // pinned so a monday release can't change the shapes under us
const MAX_BOARDS = 25;

type Col = { id: string; type: string };
type Item = { id: string; name?: string; url?: string; updated_at?: string; column_values?: { id: string; type: string; text?: string | null }[] };

export function mapItem(host: string, board: string, i: Item, login: string | null): Task {
  const status = i.column_values?.find((c) => c.type === "status")?.text ?? null;
  const due = i.column_values?.find((c) => c.type === "date")?.text;
  return {
    id: `monday:${host}:${i.id}`, kind: "monday", host, key: `#${i.id}`, title: i.name ?? "(untitled)",
    description: null, // shortcut: an item has no body, only updates; fetching them per item costs monday API complexity. Upgrade: `updates(limit: 1)`.
    status: status ?? "No status", category: categoryOf(status), project: board, assignee: login, priority: null,
    due: dayMs(due), updatedAt: timeMs(i.updated_at), url: safeUrl(i.url),
  };
}

export const createMonday = (fetchFn: typeof fetch = fetch): Tracker => {
  async function gql(token: string, query: string, variables?: unknown): Promise<any> {
    const res = (await httpJson(fetchFn, "monday", API, { method: "POST", json: { query, variables }, headers: { Authorization: token, "API-Version": VERSION } })) as any;
    const err = res?.errors?.[0] ?? (res?.error_message ? { message: res.error_message } : null);
    if (err) throw new Error(/complexity|limit|rate/i.test(`${err.message} ${err.extensions?.code}`) ? "monday: rate limit reached" : `monday: ${err.message}`);
    return res.data;
  }
  const boards = async (token: string) => (await gql(token, `{ boards(limit: ${MAX_BOARDS}, state: active, order_by: used_at) { id name columns { id type } } }`)).boards as { id: string; name: string; columns: Col[] }[];
  return {
    kind: "monday", label: "monday.com", defaultHost: "monday.com",
    async verify(_host, cred) {
      return (await gql(cred.token, "{ me { name } }")).me?.name ?? "monday user";
    },
    async choices(_host, cred) {
      return (await boards(cred.token)).map((b) => ({ id: b.id, name: b.name }));
    },
    async destinations(_host, cred) {
      return (await boards(cred.token)).map((b) => ({ id: b.id, name: b.name }));
    },
    async create(_host, cred, { title, notes, destination }) {
      const me = (await gql(cred.token, "{ me { id } }")).me as { id: string };
      const board = (await boards(cred.token)).find((b) => b.id === destination);
      if (!board) throw new Error("monday: that board is not one of your recent boards");
      const people = board.columns.find((c) => c.type === "people");
      const values = people ? { [people.id]: { personsAndTeams: [{ id: Number(me.id), kind: "person" }] } } : {}; // no people column: the item can't be assigned
      const made = (await gql(cred.token, `mutation ($b: ID!, $n: String!, $v: JSON) { create_item(board_id: $b, item_name: $n, column_values: $v) { id url } }`,
        { b: destination, n: title, v: JSON.stringify(values) })).create_item as { id: string; url?: string };
      if (notes) await gql(cred.token, `mutation ($i: ID!, $t: String!) { create_update(item_id: $i, body: $t) { id } }`, { i: made.id, t: notes });
      return { url: safeUrl(made.url) };
    },
    async mine(host, cred, scope) {
      const me = (await gql(cred.token, "{ me { id name } }")).me as { id: string; name: string };
      const out: Task[] = [];
      for (const b of await boards(cred.token)) {
        const people = b.columns.filter((c) => c.type === "people");
        if (!people.length || (scope && !scope.includes(b.id)) || out.length >= MAX_TASKS) continue;
        // one board per request, never nested: items_page is expensive and the daily call cap is low on small plans
        const data = await gql(cred.token, `query ($ids: [ID!], $q: ItemsQuery) { boards(ids: $ids) { items_page(limit: 100, query_params: $q) {
          items { id name url updated_at column_values { id type text } } } } }`, {
          ids: [b.id], q: { operator: "or", rules: people.map((c) => ({ column_id: c.id, compare_value: [`person-${me.id}`], operator: "any_of" })) } });
        for (const i of (data.boards?.[0]?.items_page?.items ?? []) as Item[]) out.push(mapItem(host, b.name, i, me.name));
      }
      return out.filter((t) => t.category !== "done").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TASKS);
    },
  };
};
