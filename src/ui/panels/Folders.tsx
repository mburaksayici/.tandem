import type { Folder } from "@shared/types";
import { Folder as FolderIcon, FolderGit2, FolderPlus, X } from "lucide-react";
import { useState } from "react";
import { ForgeIcon } from "../repos/ForgeIcon";
import { usePanelsContext } from "./usePanels";
import { examplePath } from "../lib/paths";

const isTauri = "__TAURI_INTERNALS__" in window;

/** Small chips naming the folders a conversation uses; the first one is the primary (cwd). */
export function FolderChips({ folders, max = 4 }: { folders: Folder[]; max?: number }) {
  return (
    <span className="chips">
      {folders.slice(0, max).map((f, i) => (
        <span key={f.id} className="chip" data-primary={i === 0 || undefined} title={f.path}>
          {f.isGit ? <FolderGit2 size={14} aria-hidden /> : <FolderIcon size={14} aria-hidden />}
          {f.name}
        </span>
      ))}
      {folders.length > max && <span className="chip chip-more" title={folders.slice(max).map((f) => f.path).join("\n")}>+{folders.length - max}</span>}
    </span>
  );
}

/** The panel's connected folders: list, remove, and connect more (native picker in Tauri, typed paths in a browser). */
export function FolderDrawer({ onClose }: { onClose: () => void }) {
  const { active, folders, addFolders, removeFolder } = usePanelsContext();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const connect = async (paths: string[]) => {
    if (!paths.length) return;
    setBusy(true);
    setError(null);
    try {
      await addFolders(paths);
      setTyped("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: true, title: "Connect folders" });
    await connect(picked ?? []);
  };

  return (
    <aside className="pop drawer" aria-label="Connected folders" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <header className="drawer-head">
        <div>
          <h2>Folders</h2>
          <p>Repos and folders in {active?.name}. Conversations pick from these.</p>
        </div>
        <button className="icon-btn" aria-label="Close folders" onClick={onClose}><X size={18} aria-hidden /></button>
      </header>

      <ul className="folder-list">
        {folders.map((f) => (
          <li key={f.id} className="folder-row">
            {f.isGit ? <FolderGit2 size={18} aria-hidden /> : <FolderIcon size={18} aria-hidden />}
            <div className="folder-text">
              <span className="folder-name">{f.name}</span>
              <span className="folder-path" title={f.path}>{f.path}</span>
              <span className="folder-badges">
                <span className="badge">{f.isGit ? "Git repo" : "Folder"}</span>
                {f.remote && <span className="badge" title={f.remote.host}><ForgeIcon forge={f.remote.forge} size={14} />{f.remote.repo}</span>}
              </span>
            </div>
            <button className="icon-btn" aria-label={`Disconnect ${f.name}`} title="Disconnect folder. Your files stay on disk."
              onClick={() => removeFolder(f.id).catch((err: Error) => setError(err.message))}>
              <X size={16} aria-hidden />
            </button>
          </li>
        ))}
        {!folders.length && <li className="folder-empty">No folders yet. Connect the ones this panel works on.</li>}
      </ul>

      {error && <p className="form-error" role="alert">{error}</p>}

      {isTauri ? (
        <button className="btn-primary drawer-cta" disabled={busy} onClick={() => pick().catch((err: Error) => setError(err.message))}>
          <FolderPlus size={18} aria-hidden /> Connect folders
        </button>
      ) : (
        <form className="connect-form" onSubmit={(e) => { e.preventDefault(); void connect(typed.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)); }}>
          <label htmlFor="connect-paths">Full folder paths, one per line</label>
          <textarea id="connect-paths" rows={3} value={typed} placeholder={examplePath} onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }} />
          <button className="btn-primary drawer-cta" disabled={busy || !typed.trim()}><FolderPlus size={18} aria-hidden /> Connect folders</button>
        </form>
      )}
    </aside>
  );
}
