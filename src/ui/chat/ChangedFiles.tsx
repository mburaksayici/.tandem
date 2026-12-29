import type { ChangedFile, ConvStep, Folder, TurnDiff } from "@shared/types";
import { FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";

/** Uncommitted files of a conversation, refetched when `refresh` changes (a turn ended, its diff landed): each fetch snapshots the folders. */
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

const key = (f: ChangedFile) => `${f.folderId}:${f.path}`;

type Tab = "summary" | "changes";
const TAB_KEY = "tandem.chat.sideTab";

/** Right of a full-screen chat, two tabs: what happened so far in a few short lines, and the uncommitted files. */
export function SidePanel(props: { convId: string; steps: ConvStep[]; folders: Folder[]; diffs: TurnDiff[]; refresh: unknown; onOpen: () => void; onJump: (turn: number) => void }) {
  const files = useUncommitted(props.convId, props.refresh);
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) === "changes" ? "changes" : "summary"));
  const pick = (t: Tab) => { setTab(t); localStorage.setItem(TAB_KEY, t); };
  return (
    <aside className="changed" aria-label="Summary and changed files">
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tab === "summary"} onClick={() => pick("summary")}>Summary</button>
        <button role="tab" aria-selected={tab === "changes"} onClick={() => pick("changes")}>Changes{files.length > 0 && ` ${files.length}`}</button>
      </div>
      {tab === "summary" ? <Steps steps={props.steps} onJump={props.onJump} />
        : files.length ? <ChangedFiles {...props} files={files} />
        : <p className="side-empty">No uncommitted changes.</p>}
    </aside>
  );
}

/** Oldest on top, newest at the bottom, like the chat; a click goes to the turn a line came from. */
function Steps({ steps, onJump }: { steps: ConvStep[]; onJump: (turn: number) => void }) {
  if (!steps.length) return <p className="side-empty">No summary yet. Lines appear here as work gets done.</p>;
  return (
    <ol className="steps" aria-live="polite">
      {steps.map((s) => <li key={s.turn}><button title="Go to this turn" onClick={() => onJump(s.turn)}>{s.text}</button></li>)}
    </ol>
  );
}

/** The uncommitted files, per folder: the ones this conversation's turns touched first, the rest below. Drag one into the message box to mention it. */
function ChangedFiles(props: { files: ChangedFile[]; folders: Folder[]; diffs: TurnDiff[]; onOpen: () => void }) {
  const { files } = props;
  const mine = new Set(props.diffs.flatMap((d) => d.files.map(key)));
  const ours = files.filter((f) => mine.has(key(f)));
  const others = files.filter((f) => !mine.has(key(f)));
  return (
    <>
      <h2 className="changed-head">Changed in this conversation <b>{ours.length}</b></h2>
      <FileGroups {...props} files={ours} />
      {others.length > 0 && <>
        <h2 className="changed-head changed-others">Changed outside this conversation <b>{others.length}</b></h2>
        <FileGroups {...props} files={others} />
      </>}
    </>
  );
}

function FileGroups(props: { files: ChangedFile[]; folders: Folder[]; onOpen: () => void }) {
  const byFolder = new Map<string, ChangedFile[]>();
  for (const f of props.files) byFolder.set(f.folderId, [...(byFolder.get(f.folderId) ?? []), f]);
  return [...byFolder].map(([folderId, list]) => (
    <section key={folderId}>
      <h3 className="changed-folder">{props.folders.find((f) => f.id === folderId)?.name ?? "folder"}</h3>
      <ul>
        {list.map((f) => (
          <li key={f.path}><div className="changed-file" role="button" tabIndex={0} data-status={f.status} draggable title={`${f.path}: drag into the message to mention it`}
            onDragStart={(e) => { e.dataTransfer.setData("text/plain", `@${f.path} `); e.dataTransfer.effectAllowed = "copy"; }}
            onClick={props.onOpen} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); props.onOpen(); } }}>
            <FileText size={14} aria-hidden />
            <span className="changed-name">{f.path.split("/").at(-1)}</span>
            <span className="changed-dir">{f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""}</span>
            <span className="changed-n"><span className="add">+{f.added}</span> <span className="del">−{f.removed}</span></span>
          </div></li>
        ))}
      </ul>
    </section>
  ));
}
