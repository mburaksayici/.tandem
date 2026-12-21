import type { ChangedFile, Folder, TurnDiff } from "@shared/types";
import { FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

/** Uncommitted files of a conversation, refetched when `refresh` changes (a turn ended, a diff landed). */
function useUncommitted(convId: string, refresh: unknown) {
  const [files, setFiles] = useState<ChangedFile[]>([]);
  useEffect(() => {
    let stale = false;
    api("GET /api/conversations/:id/changes/:scope", { params: { id: convId, scope: "head" } })
      .then((d: TurnDiff) => stale || setFiles(d.files), () => undefined);
    return () => { stale = true; };
  }, [convId, refresh]);
  return files;
}

/** Right-hand list of the files changing, per folder. Drag one into the message box to mention it. */
export function ChangedFiles(props: { convId: string; folders: Folder[]; refresh: unknown; onOpen: () => void }) {
  const files = useUncommitted(props.convId, props.refresh);
  if (!files.length) return null;
  const byFolder = new Map<string, ChangedFile[]>();
  for (const f of files) byFolder.set(f.folderId, [...(byFolder.get(f.folderId) ?? []), f]);
  return (
    <aside className="changed" aria-label="Changed files">
      <h2 className="changed-head">Changing now <b>{files.length}</b></h2>
      {[...byFolder].map(([folderId, list]) => (
        <section key={folderId}>
          <h3 className="changed-folder">{props.folders.find((f) => f.id === folderId)?.name ?? "folder"}</h3>
          <ul>
            {list.map((f) => (
              <li key={f.path} className="changed-file" data-status={f.status} draggable title={`${f.path}: drag into the message to mention it`}
                onDragStart={(e) => { e.dataTransfer.setData("text/plain", `@${f.path} `); e.dataTransfer.effectAllowed = "copy"; }}
                onClick={props.onOpen}>
                <FileText size={14} aria-hidden />
                <span className="changed-name">{f.path.split("/").at(-1)}</span>
                <span className="changed-dir">{f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""}</span>
                <span className="changed-n"><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}
