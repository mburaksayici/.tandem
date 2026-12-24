import { useEffect, useState } from "react";
import type { z } from "zod";
import type { zImage } from "@shared/api";
import type { Message, PermissionMode, PermissionRequest, TurnDiff } from "@shared/types";

export type Image = z.infer<typeof zImage>;
import { api, subscribe } from "../lib/api";

/** Answers a permission request, wherever its card is shown (chat, "Needs you"). */
export async function answerPermission(r: PermissionRequest, allow: boolean, message?: string, mode?: PermissionMode) {
  const setMode = (permissionMode: PermissionMode) => api("PATCH /api/conversations/:id", { params: { id: r.convId }, body: { permissionMode } }).catch(() => undefined);
  // switch before allowing, so the agent's next call already sees the new mode
  if (mode) await setMode(mode);
  await api("POST /api/permissions/:id", { params: { id: r.id }, body: { allow, ...(message ? { message } : {}) } });
  // approving a plan leaves plan mode, so the stored mode must follow or a resume would plan again
  if (allow && r.toolName === "ExitPlanMode") await setMode("acceptEdits");
}

/** Everything the chat view of one conversation needs, kept live from server events. */
export function useChat(convId: string) {
  const [messages, setMessages] = useState<Message[]>([]);
  // partial text per streaming block, keyed "<api_message_id>:<block index>"; the stored message replaces it
  const [streams, setStreams] = useState<Record<string, string>>({});
  const [permissions, setPermissions] = useState<PermissionRequest[]>([]);
  const [diffs, setDiffs] = useState<TurnDiff[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stale = false;
    const fail = (err: Error) => stale || setError(err.message);
    const params = { id: convId };
    api("GET /api/conversations/:id/messages", { params }).then((m) => stale || setMessages(m), fail);
    api("GET /api/conversations/:id/permissions", { params }).then((p) => stale || setPermissions(p), fail);
    api("GET /api/conversations/:id/diffs", { params }).then((d) => stale || setDiffs(d), fail);

    // tokens land in `buffered` and render once per frame; anything that replaces streams flushes first so no late chunk survives it
    let buffered: Record<string, string> = {}, frame = 0;
    const flush = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      const chunks = buffered;
      buffered = {};
      if (Object.keys(chunks).length) setStreams((s) => { const next = { ...s }; for (const k in chunks) next[k] = (next[k] ?? "") + chunks[k]; return next; });
    };
    const unsubscribe = subscribe((e) => {
      if (e.type === "message.appended" || e.type === "state.changed") flush();
      if (e.type === "message.appended" && e.message.convId === convId) {
        setMessages((prev) => (prev.some((m) => m.id === e.message.id) ? prev : [...prev, e.message]));
        const apiId = (e.message.raw as { type?: string; message?: { id?: string } } | null)?.message?.id;
        if (e.message.role !== "user") setStreams((s) => (apiId ? Object.fromEntries(Object.entries(s).filter(([k]) => !k.startsWith(`${apiId}:`))) : {}));
      }
      if (e.type === "message.delta" && e.convId === convId) {
        buffered[e.messageId] = (buffered[e.messageId] ?? "") + e.text;
        frame ||= requestAnimationFrame(flush);
      }
      if (e.type === "state.changed" && e.convId === convId && e.to !== "running") setStreams({});
      if (e.type === "permission.requested" && e.request.convId === convId) setPermissions((prev) => [...prev.filter((p) => p.id !== e.request.id), e.request]);
      if (e.type === "permission.resolved" && e.convId === convId) setPermissions((prev) => prev.filter((p) => p.id !== e.id));
      if (e.type === "turn.diff" && e.diff.convId === convId) setDiffs((prev) => [...prev.filter((d) => d.turn !== e.diff.turn), e.diff]);
    });
    return () => { stale = true; unsubscribe(); cancelAnimationFrame(frame); };
  }, [convId]);

  const guard = (p: Promise<unknown>) => p.then(() => (setError(null), true), (err: Error) => (setError(err.message), false));
  return {
    messages, setError, streaming: Object.values(streams).join("\n\n"), permissions, diffs, error,
    send: (prompt: string, images: Image[] = []) =>
      guard(api("POST /api/conversations/:id/messages", { params: { id: convId }, body: { prompt, ...(images.length && { images }) } })),
    interrupt: () => guard(api("POST /api/conversations/:id/interrupt", { params: { id: convId } })),
    answer: (...args: Parameters<typeof answerPermission>) => guard(answerPermission(...args)),
  };
}
