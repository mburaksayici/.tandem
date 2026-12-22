import type { ClaudeSession, Folder } from "@shared/types";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { ago } from "./time";

const short = (path: string) => path.replace(/^\/Users\/[^/]+/, "~");

/** Pick Claude Code sessions to bring onto this panel. Their folders join the panel; each session resumes where it left off. */
export function ImportSessions({ panelId, folders, onClose }: { panelId: string; folders: Folder[]; onClose: () => void }) {
  const [sessions, setSessions] = useState<ClaudeSession[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    api("GET /api/claude/sessions").then((all) => setSessions(all.filter((s) => !s.imported)), (err: Error) => setError(err.message));
  }, []);

  const needle = q.trim().toLowerCase();
  const shown = (sessions ?? []).filter((s) => !needle || s.title.toLowerCase().includes(needle) || s.cwd.toLowerCase().includes(needle));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const chosen = (sessions ?? []).filter((s) => picked.has(s.id));
  const newFolders = [...new Set(chosen.map((s) => s.cwd))].filter((cwd) => !folders.some((f) => f.path === cwd));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (newFolders.length) await api("POST /api/panels/:id/folders", { params: { id: panelId }, body: { paths: newFolders } });
      await api("POST /api/panels/:id/import", { params: { id: panelId }, body: { sessionIds: chosen.map((s) => s.id) } });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="modal" aria-label="Import from Claude Code" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form className="modal-body" onSubmit={submit}>
        <h2>Import from Claude Code</h2>
        <label className="canvas-find import-find">
          <Search size={15} aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title or folder…" aria-label="Filter sessions" spellCheck={false} />
          {sessions && <span className="canvas-find-n">{shown.length}</span>}
        </label>
        <div className="import-list" role="group" aria-label="Sessions">
          {!sessions && !error && <p className="pick-empty">Reading ~/.claude/projects…</p>}
          {sessions?.length === 0 && <p className="pick-empty">No Claude Code sessions left to import.</p>}
          {shown.map((s) => (
            <button key={s.id} type="button" className="pick-folder import-row" aria-pressed={picked.has(s.id)} onClick={() => toggle(s.id)}>
              <span className="pick-mark" aria-hidden>{picked.has(s.id) ? "✓" : ""}</span>
              <span className="pick-name">{s.title}</span>
              <span className="import-cwd mono">{short(s.cwd)}</span>
              <span className="import-age">{ago(s.updatedAt)}</span>
            </button>
          ))}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer className="modal-foot">
          <span className="dim">{newFolders.length ? `Also connects ${newFolders.map((p) => short(p)).join(", ")} to this panel.` : "Each one continues the same Claude Code session."}</span>
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !chosen.length}>{busy ? "Importing…" : `Import${chosen.length ? ` ${chosen.length}` : ""}`}</button>
        </footer>
      </form>
    </dialog>
  );
}
