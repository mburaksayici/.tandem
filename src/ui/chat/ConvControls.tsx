import type { Conversation, Effort, Folder, PermissionMode } from "@shared/types";
import { Check, ChevronDown, Folder as FolderIcon, FolderGit2, FolderPlus, GitBranch } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { AgentIcon } from "./AgentIcon";
import { agentOf, EFFORTS, MODES } from "./agents";

type Patch = { model?: string | null; folderIds?: string[]; permissionMode?: PermissionMode; effort?: Effort | null; thinking?: boolean };
const usePatch = (conv: Conversation, onError: (message: string) => void) => (body: Patch) =>
  api("PATCH /api/conversations/:id", { params: { id: conv.id }, body }).then(() => undefined, (err: Error) => onError(err.message));

/** Pick a folder from disk, connect it to the panel and to this conversation. Native picker in Tauri, typed path in a browser. */
export function useAddFolder(conv: Conversation, onError: (message: string) => void) {
  const patch = usePatch(conv, onError);
  return async () => {
    let paths: string[];
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      paths = (await open({ directory: true, multiple: true, title: "Add folders to this conversation" })) ?? [];
    } catch { // not in Tauri
      const typed = window.prompt("Folder path (absolute)")?.trim();
      paths = typed ? [typed] : [];
    }
    if (!paths.length) return;
    try {
      const before = new Set((await api("GET /api/panels/:id/folders", { params: { id: conv.panelId } })).map((f) => f.id));
      const all = await api("POST /api/panels/:id/folders", { params: { id: conv.panelId }, body: { paths } });
      // new rows, or already-connected ones picked by their exact path
      const ids = all.filter((f) => !before.has(f.id) || paths.includes(f.path)).map((f) => f.id).filter((id) => !conv.folderIds.includes(id));
      if (ids.length) await patch({ folderIds: [...conv.folderIds, ...ids] });
    } catch (err) {
      onError((err as Error).message);
    }
  };
}

/** Permission mode, model, effort and thinking: the row inside the composer card. Changes apply from the next turn. */
export function ConvSettings({ conv, onError }: { conv: Conversation; onError: (message: string) => void }) {
  const agent = agentOf(conv.agent);
  const patch = usePatch(conv, onError);
  return (
    <div className="conv-settings">
      <span className="conv-agent" title={agent.label}><AgentIcon agent={conv.agent} /></span>
      <select aria-label="Permission mode" title={MODES.find((m) => m.id === conv.permissionMode)?.hint} value={conv.permissionMode}
        onChange={(e) => void patch({ permissionMode: e.target.value as PermissionMode })}>
        {MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      <select className="conv-model" aria-label="Model" title={agent.label} value={conv.model ?? ""} disabled={agent.models.length < 2}
        onChange={(e) => void patch({ model: e.target.value || null })}>
        {agent.models.map((m) => <option key={m.id ?? ""} value={m.id ?? ""}>{m.label}</option>)}
      </select>
      {conv.agent === "claude" && <>
        <select className="conv-extra" aria-label="Effort" value={conv.effort ?? ""} onChange={(e) => void patch({ effort: (e.target.value || null) as Effort | null })}>
          {EFFORTS.map((x) => <option key={x.id ?? ""} value={x.id ?? ""}>{x.label}</option>)}
        </select>
        <select className="conv-extra" aria-label="Thinking" value={conv.thinking ? "on" : "off"} onChange={(e) => void patch({ thinking: e.target.value === "on" })}>
          <option value="on">Thinking: on</option><option value="off">Thinking: off</option>
        </select>
      </>}
    </div>
  );
}

/** Folders and branch of one conversation, under the composer. */
export function ConvControls({ conv, folders, onError }: { conv: Conversation; folders: Folder[]; onError: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const [branch, setBranch] = useState<string | null>(null);
  const primary = conv.folderIds[0];
  useEffect(() => {
    setBranch(null);
    if (primary) void api("GET /api/folders/:id/branch", { params: { id: primary } }).then((r) => setBranch(r.branch), () => undefined);
  }, [primary, conv.state]); // a turn may switch branches
  const box = useRef<HTMLDivElement>(null);
  const patch = usePatch(conv, onError);
  const addFolder = useAddFolder(conv, onError);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  // the first folder is the primary (cwd); newly ticked ones go last, and the last one cannot be unticked
  const toggle = (id: string) => {
    const on = conv.folderIds.includes(id);
    if (on && conv.folderIds.length === 1) return;
    void patch({ folderIds: on ? conv.folderIds.filter((x) => x !== id) : [...conv.folderIds, id] });
  };

  return (
    <div className="conv-controls">
      <div className="conv-folders" ref={box}>
        <button type="button" className="conv-chip" aria-expanded={open} title="Folders in this conversation" onClick={() => setOpen((o) => !o)}>
          <FolderIcon size={15} aria-hidden /><span className="conv-chip-label">{folders.find((f) => f.id === primary)?.name ?? "No folder"}</span>
          {conv.folderIds.length > 1 && <span className="conv-chip-more">+{conv.folderIds.length - 1}</span>}
          <ChevronDown size={14} aria-hidden />
        </button>
        {open && (
          <div className="conv-folders-pop" role="dialog" aria-label="Folders in this conversation">
            {folders.map((f) => (
              <button key={f.id} type="button" className="conv-folder" aria-pressed={conv.folderIds.includes(f.id)} title={f.path} onClick={() => toggle(f.id)}>
                <span className="pick-mark">{conv.folderIds.includes(f.id) && <Check size={14} aria-hidden />}</span>
                {f.isGit ? <FolderGit2 size={16} aria-hidden /> : <FolderIcon size={16} aria-hidden />}
                <span>{f.name}</span>
                {conv.folderIds[0] === f.id && <span className="pick-primary">primary</span>}
              </button>
            ))}
            <button type="button" className="conv-folder conv-folder-add" onClick={() => { setOpen(false); void addFolder(); }}>
              <span className="pick-mark" /><FolderPlus size={16} aria-hidden /><span>Add folder from disk…</span>
            </button>
          </div>
        )}
      </div>
      {branch && <span className="conv-chip conv-branch" title="Current branch of the primary folder"><GitBranch size={15} aria-hidden /><span className="conv-chip-label">{branch}</span></span>}
    </div>
  );
}
