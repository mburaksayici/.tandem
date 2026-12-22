import { useEffect, useState } from "react";
import type { Conversation } from "@shared/types";
import { api, subscribe } from "../lib/api";

/** Open conversations of a panel, kept live: closed ones leave, state changes apply in place. */
export const useConversations = (panelId: string | undefined) => useConversationsOf(panelId ? [panelId] : []);

/** The same, across several panels at once. */
export function useConversationsOf(panelIds: string[]) {
  const key = panelIds.join();
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setConvs([]);
    setLoaded(false);
    if (!panelIds.length) return;
    let stale = false;
    Promise.all(panelIds.map((id) => api("GET /api/panels/:id/conversations", { params: { id } }))).then(
      (c) => { if (!stale) { setConvs(c.flat()); setLoaded(true); } },
      (err: Error) => stale || setError(err.message),
    );
    const unsubscribe = subscribe((e) => {
      if (e.type === "conversation.updated" && panelIds.includes(e.conversation.panelId)) {
        const c = e.conversation;
        setConvs((prev) => (c.status === "closed" ? prev.filter((p) => p.id !== c.id) : prev.some((p) => p.id === c.id) ? prev.map((p) => (p.id === c.id ? c : p)) : [...prev, c]));
      }
      if (e.type === "state.changed") setConvs((prev) => prev.map((c) => (c.id === e.convId ? { ...c, state: e.to, updatedAt: Date.now() } : c)));
    });
    return () => { stale = true; unsubscribe(); };
  }, [key]);

  return { convs, setConvs, loaded, error, setError };
}
