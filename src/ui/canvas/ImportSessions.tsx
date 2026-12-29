import type { AgentSession, Folder } from "@shared/types";
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AgentIcon } from "../chat/AgentIcon";
import { agentOf } from "../chat/agents";
import { api } from "../lib/api";
import { tildePath } from "../lib/paths";
import { ago } from "./time";

const key = (s: AgentSession) => `${s.agent}:${s.id}`;

/** Pick agents' sessions (Claude Code, Codex, Gemini CLI, OpenCode) to bring onto this panel. Their folders join the panel; each session resumes where it left off. */
export function ImportSessions({ panelId, folders, onClose }: { panelId: string; folders: Folder[]; onClose: () => void }) {
  const [sessions, setSessions] = useState<AgentSession[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
    api("GET /api/sessions").then((all) => setSessions(all.filter((s) => !s.imported)), (err: Error) => setError(err.message));
  }, []);

  const needle = q.trim().toLowerCase();
  const shown = (sessions ?? []).filter((s) => !needle || s.title.toLowerCase().includes(needle) || s.cwd.toLowerCase().includes(needle) || agentOf(s.agent).label.toLowerCase().includes(needle));
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (!n.delete(id)) n.add(id); return n; });
  const chosen = (sessions ?? []).filter((s) => picked.has(key(s)));
  const newFolders = [...new Set(chosen.map((s) => s.cwd))].filter((cwd) => !folders.some((f) => f.path === cwd));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (newFolders.length) await api("POST /api/panels/:id/folders", { params: { id: panelId }, body: { paths: newFolders } });
      await api("POST /api/panels/:id/import", { params: { id: panelId }, body: { sessions: chosen.map(({ agent, id }) => ({ agent, id })) } });
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="pop modal" aria-label="Import conversations" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form className="modal-body" onSubmit={submit}>
        <h2>Import conversations</h2>
        <label className="search import-find">
          <Search size={16} aria-hidden />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title, folder or agent…" aria-label="Filter conversations" spellCheck={false} />
          {sessions && <span className="canvas-find-n">{shown.length}</span>}
        </label>
        <div className="import-list" role="group" aria-label="Conversations">
          {!sessions && !error && <p className="pick-empty">Reading your agents' history…</p>}
          {sessions?.length === 0 && <p className="pick-empty">Nothing left to import. Every conversation tandem found is already here.</p>}
          {shown.map((s) => (
            <button key={key(s)} type="button" className="pick-folder import-row" aria-pressed={picked.has(key(s))} onClick={() => toggle(key(s))} title={agentOf(s.agent).label}>
              <span className="pick-mark" aria-hidden>{picked.has(key(s)) ? "✓" : ""}</span>
              <AgentIcon agent={s.agent} />
              <span className="pick-name">{s.title}</span>
              <span className="import-cwd mono">{tildePath(s.cwd)}</span>
              <span className="import-age">{ago(s.updatedAt)}</span>
            </button>
          ))}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer className="modal-foot">
          <span className="dim">{newFolders.length ? `Also connects ${newFolders.map((p) => tildePath(p)).join(", ")} to this panel.` : "Each one continues where it left off, with the same agent."}</span>
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy || !chosen.length}>{busy ? "Importing…" : `Import${chosen.length ? ` ${chosen.length}` : ""}`}</button>
        </footer>
      </form>
    </dialog>
  );
}
