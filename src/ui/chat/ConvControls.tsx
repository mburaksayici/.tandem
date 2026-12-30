import type { Conversation, Effort, Folder, PermissionMode } from "@shared/types";
import { Check, ChevronDown, FilePenLine, Folder as FolderIcon, FolderGit2, FolderPlus, GitBranch, ListChecks, ShieldCheck, ShieldOff, ShieldQuestionMark, Smartphone, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { AgentIcon } from "./AgentIcon";
import { agentOf, EFFORTS, modesOf } from "./agents";
import { Select } from "./Select";

type Patch = { model?: string | null; folderIds?: string[]; permissionMode?: PermissionMode; effort?: Effort | null; thinking?: boolean; remote?: boolean };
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
      const typed = window.prompt("Full folder path")?.trim();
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

// each mode has its own shape, so the narrowest pane still says how much the agent may do
const MODE_ICON: Record<PermissionMode, LucideIcon> = { default: ShieldQuestionMark, plan: ListChecks, acceptEdits: FilePenLine, auto: ShieldCheck, bypassPermissions: ShieldOff };

/** What the agent may do without asking. Applies from the next turn. */
export function ModeSelect({ conv, onError }: { conv: Conversation; onError: (message: string) => void }) {
  const patch = usePatch(conv, onError), Icon = MODE_ICON[conv.permissionMode];
  return <Select className="conv-mode" label="Permission mode" value={conv.permissionMode} icon={<Icon size={16} aria-hidden />} options={modesOf(conv.agent).map((m) => ({ value: m.id, label: m.label, hint: m.hint }))}
    onChange={(v) => void patch({ permissionMode: v as PermissionMode })} />;
}

/** The agent and its model; for Claude, effort and thinking in the same list. An agent with nothing to choose is only named. */
export function ModelSelect({ conv, onError }: { conv: Conversation; onError: (message: string) => void }) {
  const agent = agentOf(conv.agent), patch = usePatch(conv, onError), claude = conv.agent === "claude";
  return <Select className="conv-model" label="Model" title={agent.label} icon={<AgentIcon agent={conv.agent} />} value={conv.model ?? ""} disabled={agent.models.length < 2 && !claude}
    options={agent.models.map((m) => ({ value: m.id ?? "", label: m.label }))} onChange={(v) => void patch({ model: v || null })}
    more={claude ? [
      { label: "Effort", value: conv.effort ?? "", options: EFFORTS.map((x) => ({ value: x.id ?? "", label: x.label })), onChange: (v) => void patch({ effort: (v || null) as Effort | null }) },
      { label: "Thinking", value: conv.thinking ? "on" : "off", options: [{ value: "on", label: "On" }, { value: "off", label: "Off" }], onChange: (v) => void patch({ thinking: v === "on" }) },
    ] : undefined} />;
}

/** Continue this chat from a phone (Claude only: no other agent offers it). A row for the chat's menu. */
export function PhoneItem({ conv, onError }: { conv: Conversation; onError: (message: string) => void }) {
  const patch = usePatch(conv, onError);
  if (conv.agent !== "claude") return null;
  return <button role="menuitemcheckbox" aria-checked={conv.remote} title="Reach this chat from claude.ai/code or the Claude app" onClick={() => void patch({ remote: !conv.remote })}>
    <Smartphone size={16} aria-hidden /> {conv.remote ? "Stop phone access" : "Continue on your phone"}{conv.remote && !conv.remoteUrl && <span className="dim">connecting…</span>}
  </button>;
}

/** The folders an agent works in, as a chip with a list. The first is the main one (cwd); newly ticked ones go last, and the last one cannot be unticked. */
export function FolderChip({ folders, picked, onPick, onAdd }: { folders: Folder[]; picked: string[]; onPick: (ids: string[]) => void; onAdd?: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  const toggle = (id: string) => {
    const on = picked.includes(id);
    if (on && picked.length === 1) return;
    onPick(on ? picked.filter((x) => x !== id) : [...picked, id]);
  };
  return (
    <div className="conv-folders" ref={box}>
      <button type="button" className="conv-chip" aria-expanded={open} title="Folders in this conversation" onClick={() => setOpen((o) => !o)}>
        <FolderIcon size={16} aria-hidden /><span className="conv-chip-label">{folders.find((f) => f.id === picked[0])?.name ?? "No folder"}</span>
        {picked.length > 1 && <span className="conv-chip-more">+{picked.length - 1}</span>}
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="pop conv-folders-pop" role="dialog" aria-label="Folders in this conversation">
          {folders.map((f) => (
            <button key={f.id} type="button" className="conv-folder" aria-pressed={picked.includes(f.id)} title={f.path} onClick={() => toggle(f.id)}>
              <span className="pick-mark">{picked.includes(f.id) && <Check size={14} aria-hidden />}</span>
              {f.isGit ? <FolderGit2 size={16} aria-hidden /> : <FolderIcon size={16} aria-hidden />}
              <span>{f.name}</span>
              {picked[0] === f.id && <span className="pick-primary">Main</span>}
            </button>
          ))}
          {onAdd && (
            <button type="button" className="conv-folder conv-folder-add" onClick={() => { setOpen(false); onAdd(); }}>
              <span className="pick-mark" /><FolderPlus size={16} aria-hidden /><span>Add another folder…</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Folders and branch of one conversation, under the composer. */
export function ConvControls({ conv, folders, onError }: { conv: Conversation; folders: Folder[]; onError: (message: string) => void }) {
  const [branch, setBranch] = useState<string | null>(null);
  const primary = conv.folderIds[0];
  useEffect(() => {
    setBranch(null);
    if (primary) void api("GET /api/folders/:id/branch", { params: { id: primary } }).then((r) => setBranch(r.branch), () => undefined);
  }, [primary, conv.state]); // a turn may switch branches
  const patch = usePatch(conv, onError);
  const addFolder = useAddFolder(conv, onError);

  return (
    <div className="conv-controls">
      <FolderChip folders={folders} picked={conv.folderIds} onPick={(folderIds) => void patch({ folderIds })} onAdd={() => void addFolder()} />
      {branch && <span className="conv-chip conv-branch" title="Branch of the main folder"><GitBranch size={16} aria-hidden /><span className="conv-chip-label">{branch}</span></span>}
    </div>
  );
}
