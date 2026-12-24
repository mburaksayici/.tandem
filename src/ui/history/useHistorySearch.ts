import type { HistoryHit } from "@shared/types";
import { useEffect, useState } from "react";
import { api, subscribe } from "../lib/api";

export interface HistoryFilters { panelId?: string; folderId?: string; from?: number }

/** Debounced history search; an empty query lists recent conversations, null searches nothing. */
export function useHistorySearch(q: string | null, filters: HistoryFilters = {}, delayMs = 120) {
  const [hits, setHits] = useState<HistoryHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(0); // a conversation was added or changed (an import, a close): search again
  useEffect(() => subscribe((e) => { if (e.type === "conversation.updated") setChanged((n) => n + 1); }), []);
  const key = JSON.stringify({ q, ...filters, changed });

  useEffect(() => {
    if (q === null) return setHits(null);
    let stale = false;
    const timer = setTimeout(() => {
      api("POST /api/history/search", { body: { q, ...filters } }).then(
        (h) => { if (!stale) { setHits(h); setError(null); } },
        (err: Error) => stale || setError(err.message),
      );
    }, delayMs);
    return () => { stale = true; clearTimeout(timer); };
  }, [key]);

  return { hits, error };
}
