import type { Conversation, Folder } from "@shared/types";
import type { Node, NodeProps } from "@xyflow/react";
import { GitFork, X } from "lucide-react";
import { memo } from "react";
import { AgentIcon } from "../chat/AgentIcon";
import { ChatView } from "../chat/ChatView";
import { ConvTitle } from "../chat/ConvTitle";
import { FolderChips } from "../panels/Folders";
import { StateBadge } from "./StateBadge";
import { ago } from "./time";

export type CardData = {
  conv: Conversation; folders: Folder[]; panelFolders: Folder[]; open: boolean;
  onClose: (id: string) => void; onExpand: () => void; onCollapse: () => void;
};
export type CardNode = Node<CardData, "conv">;

export const CARD_W = 360;
// open: the card grows in place, evenly left and right and down, into a working chat
export const OPEN_W = 780;
export const OPEN_H = 660;

/** The border that marks where the arrows are, on a card or a group: a thin line, two lights chasing round it, and their glow. `size`: the box's diagonal. */
export const FocusRing = ({ size }: { size?: number }) => (
  <span className="focus-ring" style={size ? { "--spin-size": `${size}px` } as React.CSSProperties : undefined} aria-hidden>
    <span className="focus-bloom"><i /></span><i />
  </span>
);

/** A conversation on the canvas: title, summary, state, folders, age. Grows on hover; a click opens the chat inside the card. */
export const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const { conv, folders } = data;
  if (data.open) return (
    <article className="card card-open nodrag nowheel nopan" style={{ width: OPEN_W, height: OPEN_H, marginLeft: (CARD_W - OPEN_W) / 2 }}
      aria-label={conv.title || "Conversation"}>
      <ChatView conv={conv} folders={data.panelFolders} compact onExpand={data.onExpand} onCollapse={data.onCollapse} onClose={() => data.onClose(conv.id)} />
    </article>
  );
  return (
    <article className="card" data-state={conv.state} style={{ width: CARD_W }} aria-label={`${conv.title}, ${conv.state}`}>
      <span className="card-ring" aria-hidden />
      <FocusRing />
      <StateBadge state={conv.state} />
      <ConvTitle conv={conv} as="h3" className="card-title" onCard />
      <div className="card-aside">
        <time className="card-time" dateTime={new Date(conv.updatedAt).toISOString()}>{ago(conv.updatedAt)}</time>
        <button className="card-close nodrag" aria-label={`Close ${conv.title}`} title="Close: moves it to History"
          onClick={(e) => { e.stopPropagation(); data.onClose(conv.id); }}>
          <X size={16} aria-hidden />
        </button>
      </div>
      <p className="card-summary">{conv.summary || "Claude is reading the task…"}</p>
      <div className="card-meta">
        {conv.forkedFrom && <span className="card-fork" title="Forked from another conversation"><GitFork size={13} aria-hidden /> Fork</span>}
        <AgentIcon agent={conv.agent} size={14} />
        {conv.model && <span className="card-model">{conv.model}</span>}
        <FolderChips folders={folders} max={2} />
      </div>
    </article>
  );
});
