import type { AgentKind, Conversation, PermissionMode } from "@shared/types";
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
import { Card, CARD_W, OPEN_H, OPEN_W, type CardNode } from "./Card";
import { NewConversation } from "./NewConversation";
import { MicButton } from "../chat/Dictation";
import { getSettings } from "../settings/store";
import { useConversations } from "./useConversations";

const nodeTypes = { conv: Card };
const GROW_MS = 200;
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The near-full-screen chat window: fades and scales in, and back out when `closing`. */
function Expanded(props: { closing: boolean; onClosed: () => void; fill?: boolean; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const grow = (reverse: boolean) => {
    if (reducedMotion()) return Promise.resolve();
    const frames: Keyframe[] = [{ opacity: 0, transform: "scale(0.98)" }, { opacity: 1, transform: "none" }];
    return box.current!.animate(reverse ? frames.reverse() : frames, { duration: GROW_MS, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)", fill: "forwards" }).finished;
  };
  useLayoutEffect(() => { void grow(false); }, []);
  useEffect(() => {
    if (props.closing) grow(true).then(props.onClosed, props.onClosed);
  }, [props.closing]);
  return <div className="expanded" data-closing={props.closing || undefined} data-fill={props.fill || undefined}><div className="expanded-box" ref={box}>{props.children}</div></div>;
}

function Canvas() {
  const { active, folders, loadError } = usePanelsContext();
  const { convs, setConvs, loaded, error, setError } = useConversations(active?.id);
  const flow = useReactFlow();
  const initialized = useNodesInitialized();
  const wrap = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([]);
  const [open, setOpen] = useState<{ id: string; full: boolean; closing: boolean } | null>(null);
  const [composerAt, setComposerAt] = useState<{ x: number; y: number } | null>(null);
  const [spoken, setSpoken] = useState(""); // what the canvas mic heard: the first prompt of the next conversation
  const [drawer, setDrawer] = useState(false);
  const fittedFor = useRef<string | null>(null);

  const close = useCallback((id: string) => {
    api("POST /api/conversations/:id/close", { params: { id } }).then(
      () => setConvs((prev) => prev.filter((c) => c.id !== id)),
      (err: Error) => setError(err.message),
    );
    setOpen((o) => (o?.id === id ? null : o));
  }, []);

  const expand = useCallback(() => setOpen((o) => o && { ...o, full: true, closing: false }), []);
  // full screen shrinks back to the card; the open card shrinks back to a plain card
  const collapse = useCallback(() => setOpen((o) => o && (o.full ? { ...o, closing: true } : null)), []);
  const inCard = open && !open.full ? open.id : null; // full screen draws the chat itself; one ChatView per conversation

  // conversations -> nodes, keeping xyflow's own bookkeeping (measured size, dragging) on existing nodes
  useEffect(() => {
    setNodes((prev) => convs.map((conv) => {
      const old = prev.find((n) => n.id === conv.id);
      const convFolders = conv.folderIds.flatMap((id) => folders.filter((f) => f.id === id));
      const isOpen = conv.id === inCard;
      const data = { conv, folders: convFolders, panelFolders: folders, open: isOpen, onClose: close, onExpand: expand, onCollapse: collapse };
      const extra = { draggable: !isOpen, zIndex: isOpen ? 1000 : 0 };
      return old ? { ...old, ...extra, position: old.dragging ? old.position : { x: conv.x, y: conv.y }, data }
        : { id: conv.id, type: "conv" as const, position: { x: conv.x, y: conv.y }, data, ...extra };
    }));
  }, [convs, folders, close, inCard]);

  // the grown card must fit and be readable: centre on it, at 100% zoom unless the window is too small
  useEffect(() => {
    const conv = inCard && convs.find((c) => c.id === inCard);
    if (!conv) return;
    const r = wrap.current!.getBoundingClientRect();
    const zoom = Math.min(1, r.width / (OPEN_W + 80), r.height / (OPEN_H + 80));
    void flow.setCenter(conv.x + CARD_W / 2, conv.y + OPEN_H / 2, { zoom, duration: reducedMotion() ? 0 : GROW_MS });
  }, [inCard]);

  useEffect(() => {
    if (!initialized || !active || fittedFor.current === active.id) return;
    fittedFor.current = active.id;
    void flow.fitView({ padding: 0.2, maxZoom: 1 });
  }, [initialized, active?.id]);

  // re-fit when the window is resized so cards are never cut off at the edge
  useEffect(() => {
    let first = true;
    const ro = new ResizeObserver(() => { if (first) first = false; else void flow.fitView({ padding: 0.2, maxZoom: 1 }); });
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, [flow]);

  const onDragStop = (_: unknown, node: CardNode) => {
    const { x, y } = node.position;
    setConvs((prev) => prev.map((c) => (c.id === node.id ? { ...c, x, y } : c)));
    api("PATCH /api/conversations/:id", { params: { id: node.id }, body: { x, y } }).catch((err: Error) => setError(err.message));
  };

  const openChat = (id: string) => setOpen((o) => (o?.id === id ? o : { id, full: o?.full ?? false, closing: false }));

  const newAt = (clientX?: number, clientY?: number) => {
    const r = wrap.current!.getBoundingClientRect();
    const p = flow.screenToFlowPosition({ x: clientX ?? r.left + r.width / 2, y: clientY ?? r.top + r.height / 2 });
    setComposerAt({ x: Math.round(p.x - CARD_W / 2), y: Math.round(p.y - 60) });
  };

  const create = async (folderIds: string[], prompt: string, agent: AgentKind, model: string | null, permissionMode: PermissionMode) => {
    const conv: Conversation = await api("POST /api/conversations", { body: { panelId: active!.id, folderIds, prompt, agent, model, permissionMode, ...composerAt! } });
    setConvs((prev) => (prev.some((c) => c.id === conv.id) ? prev : [...prev, conv]));
    setComposerAt(null);
    setOpen({ id: conv.id, full: true, closing: false }); // straight into the chat, as if the user had pressed Enter there
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey && e.key.toLowerCase() === "n") { e.preventDefault(); newAt(); }
      if (open && e.metaKey && e.key.toLowerCase() === "w") { e.preventDefault(); close(open.id); }
      if (open && !open.closing && e.key === "Escape" && !composerAt) { e.preventDefault(); collapse(); }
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
        onPaneClick={() => inCard && collapse()}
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

      {open?.full && openConv && (
        <Expanded key={open.id} closing={open.closing} onClosed={() => setOpen((o) => o && { ...o, full: false, closing: false })}>
          <ChatView conv={openConv} folders={folders} onCollapse={collapse} onClose={() => close(openConv.id)} />
        </Expanded>
      )}

      {!composerAt && !open?.full && (
        <div className="canvas-voice">
          <MicButton agent={getSettings().defaultAgent} onError={setError} onText={(update) => { setSpoken(update("")); newAt(); }} />
          <span className="canvas-voice-hint">Hold to talk · starts a new conversation</span>
        </div>
      )}

      {composerAt && (
        <Expanded closing={false} onClosed={() => undefined} fill>
          <NewConversation initialPrompt={spoken} folders={folders} onCreate={create} onCancel={() => setComposerAt(null)}
            onConnectFolders={() => { setComposerAt(null); setDrawer(true); }} />
        </Expanded>
      )}
    </div>
  );
}

export default function CanvasPage() {
  return <ReactFlowProvider><Canvas /></ReactFlowProvider>;
}
