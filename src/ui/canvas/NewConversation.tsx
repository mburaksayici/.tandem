import type { Folder } from "@shared/types";
import { Check, FolderGit2, Folder as FolderIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

/** Pick folders (in click order; the first is the primary cwd) and write the first prompt. */
export function NewConversation(props: {
  folders: Folder[];
  onCreate: (folderIds: string[], prompt: string) => Promise<void>;
  onCancel: () => void;
  onConnectFolders: () => void;
}) {
  const [picked, setPicked] = useState<string[]>(() => (props.folders.length === 1 ? [props.folders[0]!.id] : []));
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => dialog.current?.showModal(), []);

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const all = picked.length === props.folders.length;
  const ready = picked.length > 0 && prompt.trim().length > 0 && !busy;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await props.onCreate(picked, prompt.trim());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <dialog ref={dialog} className="modal" aria-label="New conversation" onCancel={(e) => { e.preventDefault(); props.onCancel(); }}
      onClick={(e) => e.target === dialog.current && props.onCancel()}>
      <form className="modal-body" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <h2>New conversation</h2>

        {props.folders.length ? (
          <fieldset className="pick">
            <legend>
              Folders <span className="dim">· the first you pick is where Claude starts</span>
              <button type="button" className="link-btn" onClick={() => setPicked(all ? [] : [...picked, ...props.folders.map((f) => f.id).filter((id) => !picked.includes(id))])}>
                {all ? "Clear" : "All"}
              </button>
            </legend>
            <div className="pick-grid">
              {props.folders.map((f) => {
                const n = picked.indexOf(f.id);
                return (
                  <button type="button" key={f.id} className="pick-folder" aria-pressed={n >= 0} onClick={() => toggle(f.id)} title={f.path}>
                    <span className="pick-mark">{n >= 0 ? (n === 0 ? <Check size={14} aria-hidden /> : n + 1) : null}</span>
                    {f.isGit ? <FolderGit2 size={18} aria-hidden /> : <FolderIcon size={18} aria-hidden />}
                    <span className="pick-name">{f.name}</span>
                    {n === 0 && <span className="pick-primary">primary</span>}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : (
          <p className="pick-empty">
            This panel has no folders yet. <button type="button" className="link-btn" onClick={props.onConnectFolders}>Connect folders</button> first.
          </p>
        )}

        <textarea className="modal-prompt" autoFocus rows={6} value={prompt} placeholder="What should Claude do?" aria-label="First prompt"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); } }} />

        {error && <p className="form-error" role="alert">{error}</p>}
        <footer className="modal-foot">
          <span className="dim"><kbd>⌘</kbd><kbd>↵</kbd> to start</span>
          <button type="button" className="btn-ghost" onClick={props.onCancel}>Cancel</button>
          <button className="btn-primary" disabled={!ready}>Start conversation</button>
        </footer>
      </form>
    </dialog>
  );
}
