import type { Conversation } from "@shared/types";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useNodesInitialized, useNodesState, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { FolderGit2, LayoutGrid, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChatView } from "../chat/ChatView";
import { api } from "../lib/api";
import { FolderDrawer } from "../panels/Folders";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import "./canvas.css";
import { Card, CARD_W, type CardNode } from "./Card";
import { NewConversation } from "./NewConversation";
import { useConversations } from "./useConversations";

const nodeTypes = { conv: Card };
const GROW_MS = 200;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** clip-path inset that shows only `from` inside `box`: the chat starts as the card and opens up to full size. */
const insetOf = (from: DOMRect, box: DOMRect) =>
  `inset(${from.top - box.top}px ${box.right - from.right}px ${box.bottom - from.bottom}px ${from.left - box.left}px round 12px)`;

const cardRect = (root: HTMLElement | null, id: string) =>
  root?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null;

/** The near-full-screen chat window that grows out of its card and shrinks back into it. */
function Expanded(props: { from: DOMRect | null; closing: DOMRect | null | false; onClosed: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const grow = (from: DOMRect | null, reverse: boolean) => {
    const el = box.current!;
    if (reducedMotion()) return Promise.resolve();
    const to = el.getBoundingClientRect();
    const frames: Keyframe[] = from
      ? [{ clipPath: insetOf(from, to) }, { clipPath: "inset(0px 0px 0px 0px round 12px)" }]
      : [{ opacity: 0, transform: "scale(0.98)" }, { opacity: 1, transform: "none" }];
    return el.animate(reverse ? frames.reverse() : frames, { duration: GROW_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" }).finished;
  };
  useLayoutEffect(() => { void grow(props.from, false); }, []);
  useEffect(() => {
    if (props.closing !== false) grow(props.closing, true).then(props.onClosed, props.onClosed);
  }, [props.closing]);
  return <div className="expanded" data-closing={props.closing !== false || undefined}><div className="expanded-box" ref={box}>{props.children}</div></div>;
}

function Canvas() {
  const { active, folders, loadError } = usePanelsContext();
  const { convs, setConvs, loaded, error, setError } = useConversations(active?.id);
  const flow = useReactFlow();
  const initialized = useNodesInitialized();
  const wrap = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([]);
  const [open, setOpen] = useState<{ id: string; from: DOMRect | null; closing: DOMRect | null | false } | null>(null);
  const [composerAt, setComposerAt] = useState<{ x: number; y: number } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const fittedFor = useRef<string | null>(null);

  const close = useCallback((id: string) => {
    api("POST /api/conversations/:id/close", { params: { id } }).then(
      () => setConvs((prev) => prev.filter((c) => c.id !== id)),
      (err: Error) => setError(err.message),
    );
    setOpen((o) => (o?.id === id ? null : o));
  }, []);

  // conversations -> nodes, keeping xyflow's own bookkeeping (measured size, dragging) on existing nodes
  useEffect(() => {
    setNodes((prev) => convs.map((conv) => {
      const old = prev.find((n) => n.id === conv.id);
      const convFolders = conv.folderIds.flatMap((id) => folders.filter((f) => f.id === id));
      const data = { conv, folders: convFolders, onClose: close };
      return old ? { ...old, position: old.dragging ? old.position : { x: conv.x, y: conv.y }, data } : { id: conv.id, type: "conv" as const, position: { x: conv.x, y: conv.y }, data };
    }));
  }, [convs, folders, close]);

  useEffect(() => {
    if (!initialized || !active || fittedFor.current === active.id) return;
    fittedFor.current = active.id;
    void flow.fitView({ padding: 0.2, maxZoom: 1 });
  }, [initialized, active?.id]);

  const onDragStop = (_: unknown, node: CardNode) => {
    const { x, y } = node.position;
    setConvs((prev) => prev.map((c) => (c.id === node.id ? { ...c, x, y } : c)));
    api("PATCH /api/conversations/:id", { params: { id: node.id }, body: { x, y } }).catch((err: Error) => setError(err.message));
  };

  const openChat = (id: string) => setOpen({ id, from: cardRect(wrap.current, id), closing: false });
  const collapse = () => setOpen((o) => o && o.closing === false ? { ...o, closing: cardRect(wrap.current, o.id) } : o);

  const newAt = (clientX?: number, clientY?: number) => {
    const r = wrap.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: clientX ?? r.left + r.width / 2, y: clientY ?? r.top + r.height / 2 });
    setComposerAt({ x: Math.round(p.x - CARD_W / 2), y: Math.round(p.y - 60) });
  };

  const create = async (folderIds: string[], prompt: string) => {
    const conv: Conversation = await api("POST /api/conversations", { body: { panelId: active!.id, folderIds, prompt, ...composerAt! } });
    setConvs((prev) => (prev.some((c) => c.id === conv.id) ? prev : [...prev, conv]));
    setComposerAt(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === "n") { e.preventDefault(); newAt(); }
      if (open && e.metaKey && e.key.toLowerCase() === "w") { e.preventDefault(); close(open.id); }
      if (open && e.key === "Escape" && !composerAt) { e.preventDefault(); collapse(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // `#/canvas/<convId>` (History's "Bring back") expands that card once it is on the canvas
  const [target, setTarget] = useState(() => location.hash.split("/")[2]);
  useEffect(() => {
    const onHash = () => setTarget(location.hash.split("/")[2]);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!target || !convs.some((c) => c.id === target)) return;
    history.replaceState(null, "", "#/canvas");
    setTarget(undefined);
    openChat(target);
  }, [target, convs]);

  const openConv = open && convs.find((c) => c.id === open.id);
  const nothingYet = loaded && convs.length === 0;

  return (
    <div className="canvas" ref={wrap}
      onDoubleClick={(e) => (e.target as Element).classList.contains("react-flow__pane") && newAt(e.clientX, e.clientY)}>
      <ReactFlow<CardNode>
        nodes={nodes}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, node) => openChat(node.id)}
        onNodeDragStop={onDragStop}
        zoomOnDoubleClick={false}
        minZoom={0.25}
        maxZoom={1.5}
        nodesConnectable={false}
        elementsSelectable={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={1.25} />
        <Controls showInteractive={false} position="bottom-left" />
      </ReactFlow>

      <div className="canvas-bar">
        <button className="bar-btn" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}>
          <FolderGit2 size={18} aria-hidden />
          {folders.length ? `${folders.length} folder${folders.length === 1 ? "" : "s"}` : "Connect folders"}
          {folders.length > 0 && <span className="bar-names">{folders.slice(0, 3).map((f) => f.name).join(" · ")}{folders.length > 3 ? " …" : ""}</span>}
        </button>
        <button className="bar-btn bar-primary" onClick={() => newAt()} aria-keyshortcuts="Meta+N">
          <Plus size={18} aria-hidden /> New conversation <kbd>⌘N</kbd>
        </button>
      </div>

      {nothingYet && (
        <div className="canvas-empty">
          {folders.length ? (
            <EmptyState icon={LayoutGrid} title="Start a conversation"
              text="Each conversation lands here as a card. Double-click anywhere on the canvas, or press ⌘N."
              action="New conversation" onAction={() => newAt()} />
          ) : (
            <EmptyState icon={FolderGit2} title={`Connect folders to ${active?.name ?? "this panel"}`}
              text="A panel is a project: the repos and folders it spans. Conversations work in the folders you pick from here."
              action="Connect folders" onAction={() => setDrawer(true)} />
          )}
        </div>
      )}

      {drawer && <FolderDrawer onClose={() => setDrawer(false)} />}

      {(error || loadError) && (
        <div className="canvas-error" role="alert">
          {error || loadError}<button className="link-btn" onClick={() => setError(null)}>Dismiss</button>
        </div>
      )}

      {open && openConv && (
        <Expanded key={open.id} from={open.from} closing={open.closing} onClosed={() => setOpen(null)}>
          <ChatView conv={openConv} folders={folders} onCollapse={collapse} onClose={() => close(openConv.id)} />
        </Expanded>
      )}

      {composerAt && (
        <NewConversation folders={folders} onCreate={create} onCancel={() => setComposerAt(null)}
          onConnectFolders={() => { setComposerAt(null); setDrawer(true); }} />
      )}
    </div>
  );
}

export default function CanvasPage() {
  return <ReactFlowProvider><Canvas /></ReactFlowProvider>;
}
