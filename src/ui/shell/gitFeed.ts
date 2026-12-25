// Pure: code-host notifications as feed items for the bell's Git tab, grouped by repo.
import type { ServerEvent } from "@shared/api";

type Notify = Extract<ServerEvent, { type: "notify" }>;
export type FeedItem = { id: string; kind: "ci-failed" | "ci-passed" | "comment"; title: string; body: string; link: string | null; repo: string; convId: string | null; at: number; read: boolean };

const GIT = new Set(["ci-failed", "ci-passed", "comment"]);

/** Pure: a notify event -> a feed item, or null for the other kinds (needs-you, done). */
export function toFeedItem(e: Notify, now = Date.now()): FeedItem | null {
  if (!GIT.has(e.kind)) return null;
  const at = e.at ?? now;
  return { id: `${at}:${e.title}:${e.body}`, kind: e.kind as FeedItem["kind"], title: e.title, body: e.body, link: e.link ?? null, repo: e.repo ?? e.title.split(": ").pop() ?? "", convId: e.convId, at, read: false };
}

/** Pure: items grouped by repo, repos by their newest item. */
export function byRepo(items: FeedItem[]): { repo: string; items: FeedItem[] }[] {
  const groups = new Map<string, FeedItem[]>();
  for (const i of [...items].sort((a, b) => b.at - a.at)) groups.set(i.repo, [...(groups.get(i.repo) ?? []), i]);
  return [...groups].map(([repo, items]) => ({ repo, items }));
}
