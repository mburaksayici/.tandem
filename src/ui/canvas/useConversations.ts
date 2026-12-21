import { useEffect, useState } from "react";
import type { Conversation } from "@shared/types";
import { api, subscribe } from "../lib/api";

/** Open conversations of a panel, kept live: closed ones leave, state changes apply in place. */
export function useConversations(panelId: string | undefined) {
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    setConvs([]);
    setLoaded(false);
    if (!panelId) return;
    let stale = false;
    api("GET /api/panels/:id/conversations", { params: { id: panelId } }).then(
      (c) => { if (!stale) { setConvs(c); setLoaded(true); } },
      (err: Error) => stale || setError(err.message),
    );
    const unsubscribe = subscribe((e) => {
      if (e.type === "conversation.updated" && e.conversation.panelId === panelId) {
        const c = e.conversation;
        setConvs((prev) => (c.status === "closed" ? prev.filter((p) => p.id !== c.id) : prev.some((p) => p.id === c.id) ? prev.map((p) => (p.id === c.id ? c : p)) : [...prev, c]));
      }
      if (e.type === "state.changed") setConvs((prev) => prev.map((c) => (c.id === e.convId ? { ...c, state: e.to, updatedAt: Date.now() } : c)));
    });
    return () => { stale = true; unsubscribe(); };
  }, [panelId]);

  return { convs, setConvs, loaded, error, setError };
}
