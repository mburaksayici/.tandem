import type { Folder, HistoryHit } from "@shared/types";
import { ArrowLeft, Undo2 } from "lucide-react";
import { useEffect, useMemo } from "react";
import { Items, TurnDiffRow } from "../chat/ChatView";
import { toTurns } from "../chat/render";
import { useChat } from "../chat/useChat";
import { FolderChips } from "../panels/Folders";
import { Age, Status } from "./HitBits";

/** An old conversation, read-only: the full transcript and one way out, "Bring back". */
export function ReadView(props: {
  hit: HistoryHit; folders: Folder[]; busy: boolean; error: string | null; onBack: () => void; onBringBack: () => void;
}) {
  const { conversation: conv, panelName } = props.hit;
  const chat = useChat(conv.id);
  const turns = useMemo(() => toTurns(chat.messages), [chat.messages]);
  const convFolders = conv.folderIds.flatMap((id) => props.folders.filter((f) => f.id === id));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); props.onBack(); }
      if (e.key === "Enter" && e.metaKey) { e.preventDefault(); props.onBringBack(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="chat read">
      <header className="chat-head">
        <button className="icon-btn" aria-label="Back to results" title="Back to results (Esc)" onClick={props.onBack}><ArrowLeft size={20} aria-hidden /></button>
        <h1 className="chat-title" title={conv.title}>{conv.title || "Untitled conversation"}</h1>
        <Status conv={conv} />
        <span className="chat-head-fill" />
        <button className="btn-primary read-bring" onClick={props.onBringBack} disabled={props.busy} aria-keyshortcuts="Meta+Enter" autoFocus>
          <Undo2 size={18} aria-hidden /> {conv.status === "closed" ? "Bring back" : "Open on canvas"} <kbd>⌘↵</kbd>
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
