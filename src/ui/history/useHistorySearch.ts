import type { HistoryHit } from "@shared/types";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

export interface HistoryFilters { panelId?: string; folderId?: string; from?: number }

/** Debounced history search; an empty query lists recent conversations. */
export function useHistorySearch(q: string, filters: HistoryFilters = {}, delayMs = 120) {
  const [hits, setHits] = useState<HistoryHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify({ q, ...filters });

  useEffect(() => {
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
