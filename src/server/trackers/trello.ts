import type { Task } from "@shared/types";
import { categoryOf } from "./categorize";
import { body, httpJson, name, safeUrl, timeMs } from "./http";
import { MAX_TASKS, type Tracker } from "./types";

const API = "https://api.trello.com/1";
const FIELDS = "name,desc,due,dateLastActivity,shortUrl,idShort,closed";

type Raw = { id: string; idShort?: number; name?: string; desc?: string; due?: string | null; dateLastActivity?: string; shortUrl?: string; board?: { name?: string }; list?: { name?: string } };

export function mapCard(host: string, c: Raw, login: string | null): Task {
  const list = name(c.list);
  return {
    id: `trello:${host}:${c.id}`, kind: "trello", host, key: `#${c.idShort ?? c.id.slice(-4)}`, title: c.name ?? "(untitled)", description: body(c.desc),
    status: list ?? "Card", category: categoryOf(list), project: name(c.board), assignee: login, priority: null,
    due: c.due ? timeMs(c.due) || null : null, updatedAt: timeMs(c.dateLastActivity), url: safeUrl(c.shortUrl),
  };
}

/** Trello needs two secrets: the API key (cred.username) and the user token. They travel in the query string, so errors never carry the URL. */
export const createTrello = (fetchFn: typeof fetch = fetch): Tracker => {
  const get = (path: string, cred: { token: string; username?: string }, params: Record<string, string> = {}) => {
    if (!cred.username) throw new Error("Trello needs the API key as well as the token");
    return httpJson(fetchFn, "Trello", `${API}${path}?${new URLSearchParams({ ...params, key: cred.username, token: cred.token })}`) as Promise<any>;
  };
  return {
    kind: "trello", label: "Trello", defaultHost: "trello.com",
    async verify(_host, cred) {
      const me = await get("/members/me", cred, { fields: "username,fullName" });
      return me.username ?? me.fullName ?? "Trello user";
    },
    async destinations(_host, cred) {
      const boards = await get("/members/me/boards", cred, { filter: "open", fields: "name", lists: "open" });
      return ((boards ?? []) as { name: string; lists?: { id: string; name: string }[] }[]).flatMap((b) => (b.lists ?? []).map((l) => ({ id: l.id, name: `${b.name} / ${l.name}` })));
    },
    async create(_host, cred, { title, notes, destination }) {
      const me = await get("/members/me", cred, { fields: "id" });
      const made = await httpJson(fetchFn, "Trello", `${API}/cards?${new URLSearchParams({ key: cred.username!, token: cred.token })}`, { method: "POST",
        json: { idList: destination, name: title, ...(notes && { desc: notes }), idMembers: [me.id] } }) as { shortUrl?: string };
      return { url: safeUrl(made.shortUrl) };
    },
    async mine(host, cred) {
      const me = await get("/members/me", cred, { fields: "username" });
      // /members/me/cards is reported to come back empty; search with @me is the dependable way
      const res = await get("/search", cred, { query: "@me is:open", modelTypes: "cards", cards_limit: String(MAX_TASKS), card_fields: FIELDS, card_board: "true", card_list: "true" });
      return ((res.cards ?? []) as (Raw & { closed?: boolean })[]).filter((c) => !c.closed).map((c) => mapCard(host, c, me.username ?? null))
        .filter((t) => t.category !== "done").sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_TASKS);
    },
  };
};
