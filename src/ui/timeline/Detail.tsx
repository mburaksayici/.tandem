// Side panel for one timeline entry: the whole paragraph, its folders and commits, and the way back to the conversation.
import type { Conversation, Folder, Id, TimelineEntry } from "@shared/types";
import { BookOpen, FolderGit2, Folder as FolderIcon, Undo2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ageLabel } from "../history/format";
import { readInHistory, useBringBack } from "../history/nav";
import { api } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { Commits, laneColor } from "./Graph";

export function Detail(props: { entry: TimelineEntry; folders: Folder[]; laneIds: Id[]; onClose(): void }) {
  const { entry, folders } = props;
  const { active } = usePanelsContext();
  const bringBack = useBringBack();
  const [conv, setConv] = useState<Conversation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setConv(null);
    setError(null);
    if (!entry.convId) return;
    let stale = false;
    api("GET /api/conversations/:id", { params: { id: entry.convId } }).then((c) => stale || setConv(c), (err: Error) => stale || setError(err.message));
    return () => { stale = true; };
  }, [entry.convId]);

  const restore = async () => {
    if (!conv) return;
    setBusy(true);
    try {
      await bringBack(conv);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const when = new Date(entry.ts);
  return (
    <aside className="tl-detail" aria-label="Timeline entry">
      <header className="tl-detail-head">
        <time dateTime={when.toISOString()}>
          {when.toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          {" · "}{when.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })}
          <span className="tl-detail-age">{ageLabel(entry.ts)}</span>
        </time>
        <button className="icon-btn" aria-label="Close (Esc)" title="Close (Esc)" onClick={props.onClose}><X size={20} aria-hidden /></button>
      </header>
      <div className="tl-detail-body">
        <h2>{entry.title}</h2>
        <div className="tl-detail-folders">
          {entry.folderIds.map((id) => {
            const f = folders.find((x) => x.id === id);
            const Icon = f?.isGit ? FolderGit2 : FolderIcon;
            return (
              <span key={id} className="tl-folder" style={{ ["--lane" as string]: laneColor(props.laneIds, id) }}>
                <Icon size={16} aria-hidden />{f?.name ?? "removed folder"}{f?.githubRepo && <em>{f.githubRepo}</em>}
              </span>
            );
          })}
        </div>
        <p className="tl-detail-text">{entry.paragraph}</p>

        <h3>{entry.commits.length ? `Commits (${entry.commits.length})` : "Commits"}</h3>
        {entry.commits.length ? <Commits entry={entry} folders={folders} /> : <p className="tl-dim">No commits were made in these folders while this work happened.</p>}

        <h3>Conversation</h3>
        {!entry.convId && <p className="tl-dim">The conversation behind this entry was deleted.</p>}
        {conv && (
          <div className="tl-conv">
            <p className="tl-conv-title">{conv.title || "Untitled conversation"}</p>
            <p className="tl-dim">{conv.status === "open" ? "Still on the canvas" : "Closed, in history"}</p>
            <div className="tl-actions">
              <button className="btn-ghost" onClick={() => readInHistory({ conversation: conv, panelName: active?.name ?? "", snippet: "" })}>
                <BookOpen size={18} aria-hidden /> Read conversation
              </button>
              <button className="btn-primary" onClick={() => void restore()} disabled={busy}>
                <Undo2 size={18} aria-hidden /> {conv.status === "closed" ? "Bring back" : "Open on canvas"}
              </button>
            </div>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </aside>
  );
}
