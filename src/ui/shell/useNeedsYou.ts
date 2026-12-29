import { createContext, useEffect, useState } from "react";
import type { Conversation, PermissionRequest } from "@shared/types";
import { api, subscribe } from "../lib/api";

export type Waiting = { conv: Conversation; requests: PermissionRequest[] };

/** What useNeedsYou found, for the pages. */
export const WaitingContext = createContext<Waiting[]>([]);

/** Conversations blocked on the user, with their pending requests; seeded once from the server, then kept live. */
export function useNeedsYou() {
  const [byConv, setByConv] = useState<Record<string, Waiting>>({});

  useEffect(() => {
    const add = (conv: Conversation, requests: PermissionRequest[]) =>
      setByConv((prev) => (requests.length ? { ...prev, [conv.id]: { conv, requests } } : prev));
    const drop = (id: string) => setByConv(({ [id]: _, ...rest }) => rest);
    const fail = (err: Error) => console.error("[needs-you]", err.message);

    const unsubscribe = subscribe((e) => {
      if (e.type === "permission.requested") {
        const { convId } = e.request;
        api("GET /api/conversations/:id", { params: { id: convId } }).then((conv) =>
          setByConv((prev) => {
            const requests = prev[convId]?.requests ?? [];
            return { ...prev, [convId]: { conv, requests: [...requests.filter((r) => r.id !== e.request.id), e.request] } };
          }), fail);
      }
      if (e.type === "permission.resolved") {
        setByConv((prev) => {
          const w = prev[e.convId];
          if (!w) return prev;
          const requests = w.requests.filter((r) => r.id !== e.id);
          if (requests.length) return { ...prev, [e.convId]: { ...w, requests } };
          const { [e.convId]: _, ...rest } = prev;
          return rest;
        });
      }
      if (e.type === "state.changed" && e.to !== "needs-you") drop(e.convId);
      if (e.type === "conversation.updated" && e.conversation.status === "closed") drop(e.conversation.id);
    });

    // conversations already waiting when the app starts
    api("GET /api/panels").then((panels) => panels.forEach((p) =>
      api("GET /api/panels/:id/conversations", { params: { id: p.id } }).then((convs) => convs.filter((c) => c.state === "needs-you").forEach((c) =>
        api("GET /api/conversations/:id/permissions", { params: { id: c.id } }).then((r) => add(c, r), fail)), fail)), fail);
    return unsubscribe;
  }, []);

  return Object.values(byConv).sort((a, b) => a.requests[0]!.ts - b.requests[0]!.ts);
}
