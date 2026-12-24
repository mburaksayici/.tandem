import type { Folder, InternalApp } from "@shared/types";
import { useEffect, useRef, useState } from "react";
import "../canvas/canvas.css";
import { extraApi } from "./client";

/** What the form starts from: an app to edit, or a new one (optionally for a conversation). */
export type FormSeed = { app: InternalApp } | { convId: string | null; panelId: string; note?: string };

/** Create or edit an internal app: name, folder, run command, URL, port. The server checks the folder is the panel's. */
export function AppForm({ seed, folders, onDone, onCancel }: { seed: FormSeed; folders: Folder[]; onDone: () => void; onCancel: () => void }) {
  const app = "app" in seed ? seed.app : null;
  const [name, setName] = useState(app?.name ?? "");
  const [cwd, setCwd] = useState(app?.cwd ?? folders[0]?.path ?? "");
  const [run, setRun] = useState(app?.run ?? "");
  const [url, setUrl] = useState(app?.url ?? "");
  const [port, setPort] = useState(app?.port ? String(app.port) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const manifest = { name: name.trim(), cwd: cwd.trim(), run: run.trim(), url: url.trim() || null, port: port.trim() ? Number(port) : null };
    try {
      if (app) await extraApi("PATCH /api/apps/:id", { params: { id: app.id }, body: manifest });
      else await extraApi("POST /api/apps", { body: { ...manifest, convId: "convId" in seed ? seed.convId : null, panelId: "panelId" in seed ? seed.panelId : undefined } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="pop modal" aria-label={app ? `Edit ${app.name}` : "New internal app"} onCancel={(e) => { e.preventDefault(); onCancel(); }}>
      <form className="modal-body app-form" onSubmit={submit}>
        <h2>{app ? `Edit ${app.name}` : "Save an internal app"}</h2>
        {"note" in seed && seed.note && <p className="app-form-note">{seed.note}</p>}
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Billing admin" autoFocus required maxLength={80} /></label>
        <label className="field"><span>Folder to run in</span>
          <input value={cwd} onChange={(e) => setCwd(e.target.value)} list="app-folders" placeholder="/path/inside/a/panel/folder" className="mono" spellCheck={false} required />
          <datalist id="app-folders">{folders.map((f) => <option key={f.id} value={f.path}>{f.name}</option>)}</datalist>
        </label>
        <label className="field"><span>Run command</span><input value={run} onChange={(e) => setRun(e.target.value)} placeholder="bun run dev" className="mono" spellCheck={false} required /></label>
        <div className="field-row">
          <label className="field"><span>URL</span><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://localhost:5173" className="mono" spellCheck={false} type="url" /></label>
          <label className="field field-port"><span>Port</span><input value={port} onChange={(e) => setPort(e.target.value)} placeholder="5173" inputMode="numeric" pattern="\d{1,5}" className="mono" /></label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <footer className="modal-foot">
          <span className="dim">The command runs in your login shell, only when you press Run.</span>
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save app"}</button>
        </footer>
      </form>
    </dialog>
  );
}
