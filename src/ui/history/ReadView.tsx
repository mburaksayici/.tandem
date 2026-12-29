import { keys, mod } from "../lib/keys";
import type { Folder, HistoryHit } from "@shared/types";
import { ArrowLeft, Trash2, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Items, TurnDiffRow } from "../chat/ChatView";
import { ConvTitle } from "../chat/ConvTitle";
import { toTurns } from "../chat/render";
import { useChat } from "../chat/useChat";
import { FolderChips } from "../panels/Folders";
import { Age, Status } from "./HitBits";

/** An old conversation, read-only: the full transcript and one way out, "Bring back". */
export function ReadView(props: {
  hit: HistoryHit; folders: Folder[]; busy: boolean; error: string | null; onBack: () => void; onBringBack: () => void; onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const { conversation: conv, panelName } = props.hit;
  const chat = useChat(conv.id);
  const turns = useMemo(() => toTurns(chat.messages), [chat.messages]);
  const convFolders = conv.folderIds.flatMap((id) => props.folders.filter((f) => f.id === id));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); props.onBack(); }
      if (e.key === "Enter" && mod(e)) { e.preventDefault(); props.onBringBack(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="chat read">
      <header className="chat-head">
        <button className="icon-btn" aria-label="Back to results" title="Back to results (Esc)" onClick={props.onBack}><ArrowLeft size={20} aria-hidden /></button>
        <ConvTitle conv={conv} className="chat-title" fallback="Untitled conversation" />
        <Status conv={conv} />
        <span className="chat-head-fill" />
        <button className={confirming ? "btn-danger" : "link-btn"} onClick={() => (confirming ? props.onDelete() : setConfirming(true))} onBlur={() => setConfirming(false)} disabled={props.busy}>
          <Trash2 size={18} aria-hidden /> {confirming ? "Delete for good?" : "Delete"}
        </button>
        <button className="btn-primary read-bring" onClick={props.onBringBack} disabled={props.busy} aria-keyshortcuts="Meta+Enter">
          <Undo2 size={18} aria-hidden /> {conv.status === "closed" ? "Bring back" : "Open on canvas"} <kbd>{keys("⌘↵")}</kbd>
        </button>
      </header>
      <div className="chat-scroll">
        <div className="chat-col">
          <div className="read-about">
            <div className="read-meta">
              <span>{panelName}</span>
              <span aria-hidden>·</span>
              <Age ts={conv.updatedAt} />
              <FolderChips folders={convFolders} />
            </div>
            {conv.summary && <p className="read-summary">{conv.summary}</p>}
            {props.error && <p className="form-error" role="alert">{props.error}</p>}
          </div>
          {turns.map((t) => {
            const diff = chat.diffs.find((d) => d.turn === t.turn);
            return (
              <section key={t.turn} className="turn" aria-label={`Turn ${t.turn}`}>
                <Items items={t.items} folders={props.folders} />
                {diff && diff.files.length > 0 && <TurnDiffRow diff={diff} />}
              </section>
            );
          })}
          {chat.error && <p className="form-error" role="alert">{chat.error}</p>}
        </div>
      </div>
    </div>
  );
}
