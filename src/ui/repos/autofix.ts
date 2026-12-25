// Opt-in per repo: new bot review threads on a PR go straight to the conversation that pushed it. Never pushes; the user still does.
import { useEffect } from "react";
import { api, subscribe } from "../lib/api";
import { parsePrHash } from "./model";
import { fixKey, getFix, setFix, threadsPrompt } from "./fix";

const KEY = "tandem.autofixRepos";
const SENT = "tandem.autofixSent"; // thread id -> its last comment's time when sent
const read = <T,>(key: string, empty: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? "") as T; } catch { return empty; } };

export const autoFixOn = (repo: string) => read<string[]>(KEY, []).includes(repo);
export function setAutoFix(repo: string, on: boolean) {
  const all = new Set(read<string[]>(KEY, []));
  if (on) all.add(repo); else all.delete(repo);
  localStorage.setItem(KEY, JSON.stringify([...all]));
}

/** Mounted once (App): on a comment notification for an auto-fix repo whose PR has a conversation, send the new open bot threads to it. */
export function useAutoFix() {
  useEffect(() => subscribe((e) => {
    if (e.type !== "notify" || e.kind !== "comment" || !e.convId || !e.repo || !autoFixOn(e.repo)) return;
    const target = parsePrHash(e.link ?? "");
    if (!target) return;
    const convId = e.convId;
    void (async () => {
      const pr = await api("GET /api/repos/:folderId/pulls/:number", { params: { folderId: target.folderId, number: String(target.number) } });
      const sent = read<Record<string, number>>(SENT, {});
      const last = (t: (typeof pr.threads)[number]) => t.comments[t.comments.length - 1]?.createdAt ?? 0;
      const fresh = pr.threads.filter((t) => !t.resolved && t.comments.some((c) => c.isBot) && (sent[t.id] ?? 0) < last(t));
      if (!fresh.length) return;
      const conv = await api("GET /api/conversations/:id", { params: { id: convId } });
      if (conv.status === "closed") await api("POST /api/conversations/:id/reopen", { params: { id: convId } });
      await api("POST /api/conversations/:id/messages", { params: { id: convId }, body: { prompt: threadsPrompt({ repo: pr.repo, number: pr.number, title: pr.title, head: pr.head }, fresh) } });
      for (const t of fresh) sent[t.id] = last(t);
      localStorage.setItem(SENT, JSON.stringify(sent));
      // the PR view then offers Push & reply for these threads, as for a fix the user started
      const key = fixKey(target.folderId, target.number);
      const prev = getFix(key);
      setFix(key, { convId, folderId: conv.folderIds[0]!, threadIds: [...new Set([...(prev?.convId === convId ? prev.threadIds : []), ...fresh.map((t) => t.id)])], at: Date.now() });
    })().catch((err: Error) => console.error("[autofix]", err.message));
  }), []);
}
