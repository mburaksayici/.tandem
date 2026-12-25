// Code-host notifications (CI, deploys, PR comments) kept for the bell's Git tab, newest first, across restarts.
import { useEffect, useState } from "react";
import { subscribe } from "../lib/api";
import { toFeedItem, type FeedItem } from "./gitFeed";

export { byRepo, type FeedItem } from "./gitFeed";

const KEY = "tandem.gitFeed";
const MAX = 150;

const load = (): FeedItem[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };

export function useGitFeed() {
  const [items, setItems] = useState<FeedItem[]>(load);
  const save = (next: FeedItem[]) => { localStorage.setItem(KEY, JSON.stringify(next)); return next; };
  useEffect(() => subscribe((e) => {
    if (e.type !== "notify") return;
    const item = toFeedItem(e);
    if (item) setItems((prev) => save([item, ...prev.filter((p) => p.id !== item.id)].slice(0, MAX)));
  }), []);
  return {
    items,
    unread: items.filter((i) => !i.read).length,
    newest: items[0]?.at ?? 0,
    markRead: () => setItems((prev) => (prev.some((i) => !i.read) ? save(prev.map((i) => ({ ...i, read: true }))) : prev)),
    clear: () => setItems(save([])),
  };
}
