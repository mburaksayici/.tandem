// Moving between History, the palette and the canvas. Sections listen to `#/<section>/...` (see App.tsx).
import type { Conversation, HistoryHit } from "@shared/types";
import { api } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";

/** Set the hash, firing hashchange even when it is already the same. */
export function go(hash: string) {
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
}

// the hit handed from the palette to the History page; there is no single-conversation route to refetch it
let pendingRead: HistoryHit | null = null;
export const pendingReadFor = (id: string | undefined) => (pendingRead?.conversation.id === id ? pendingRead : null);

/** Open a conversation's read view in History. */
export function readInHistory(hit: HistoryHit) {
  pendingRead = hit;
  go(`#/history/${hit.conversation.id}`);
}

/** Reopen a conversation, then show it expanded on its panel's canvas. A removed panel is restored first. */
export function useBringBack() {
  const { panels, select } = usePanelsContext();
  return async (conv: Conversation) => {
    if (!panels.some((p) => p.id === conv.panelId)) await api("POST /api/panels/:id/restore", { params: { id: conv.panelId } });
    await api("POST /api/conversations/:id/reopen", { params: { id: conv.id } });
    select(conv.panelId);
    go(`#/canvas/${conv.id}`);
  };
}
