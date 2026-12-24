import type { Conversation } from "@shared/types";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

/** A conversation's title; a click turns it into a text field. Enter or clicking away saves, Esc keeps the old name.
 *  `onCard`: a canvas card, where the rest of the card opens the chat; the title is mouse-only there, so arrows and Enter still travel and open cards. */
export function ConvTitle({ conv, as: H = "h1", className, fallback = "New conversation", onCard }: { conv: Conversation; as?: "h1" | "h2" | "h3"; className?: string; fallback?: string; onCard?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null); // shown until the live update brings it (History's copy never does)
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLHeadingElement>(null);
  useEffect(() => { setSaved(null); setDraft(null); setError(null); }, [conv.id]);
  useEffect(() => setSaved(null), [conv.title]);
  const title = saved ?? conv.title;

  const save = () => {
    const next = draft?.trim();
    setDraft(null);
    setError(null);
    if (!next || next === title) return;
    setSaved(next);
    api("PATCH /api/conversations/:id", { params: { id: conv.id }, body: { title: next } })
      .catch((err: Error) => { setSaved(null); setDraft(next); setError(`Not renamed: ${err.message}`); }); // the typed name stays in the field
  };
  const done = (then: () => void) => { then(); if (!onCard) requestAnimationFrame(() => box.current?.querySelector("button")?.focus()); };

  return (
    <H ref={box} className={["conv-title", className].filter(Boolean).join(" ")}>
      {draft === null
        ? onCard
          ? <span title="Click to rename" onClick={(e) => { e.stopPropagation(); setDraft(title); }}>{title || fallback}</span>
          : <button type="button" title={`${title || fallback}\nClick to rename`} onClick={() => setDraft(title)}>{title || fallback}</button>
        : <input autoFocus className="nodrag nopan" onClick={(e) => e.stopPropagation()} value={draft} maxLength={200} aria-label="Conversation name" aria-invalid={!!error || undefined} title={error ?? undefined} spellCheck={false}
            onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={save}
            onKeyDown={(e) => {
              e.stopPropagation(); // Esc here must not also close the chat
              if (e.key === "Enter" && !e.nativeEvent.isComposing) done(save);
              if (e.key === "Escape") done(() => { setDraft(null); setError(null); });
            }} />}
    </H>
  );
}
