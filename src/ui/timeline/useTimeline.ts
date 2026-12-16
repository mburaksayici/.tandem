import type { TimelineEntry } from "@shared/types";
import { useEffect, useState } from "react";
import { api, subscribe } from "../lib/api";

/** The panel's timeline entries, kept live: "timeline.added" inserts, or replaces an entry with the same id. */
export function useTimeline(panelId: string | undefined) {
  const [entries, setEntries] = useState<TimelineEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!panelId) return;
    let stale = false;
    setEntries(null);
    api("GET /api/panels/:id/timeline", { params: { id: panelId } }).then((list) => stale || setEntries(list), (err: Error) => setError(err.message));
    const off = subscribe((e) => {
      if (e.type !== "timeline.added" || e.entry.panelId !== panelId) return;
      setEntries((prev) => [...(prev ?? []).filter((x) => x.id !== e.entry.id), e.entry].sort((a, b) => a.ts - b.ts));
    });
    return () => { stale = true; off(); };
  }, [panelId]);
  return { entries, error };
}
