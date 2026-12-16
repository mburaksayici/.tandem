import type { Conversation, Folder } from "@shared/types";
import type { Node, NodeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { memo } from "react";
import { FolderChips } from "../panels/Folders";
import { StateBadge } from "./StateBadge";
import { ago } from "./time";

export type CardData = { conv: Conversation; folders: Folder[]; onClose: (id: string) => void };
export type CardNode = Node<CardData, "conv">;

export const CARD_W = 360;

/** A conversation on the canvas: title, summary, state, folders, age. Grows on hover; a click opens the chat. */
export const Card = memo(function Card({ data }: NodeProps<CardNode>) {
  const { conv, folders } = data;
  return (
    <article className="card" data-state={conv.state} style={{ width: CARD_W }} aria-label={`${conv.title}, ${conv.state}`}>
      <header className="card-head">
        <StateBadge state={conv.state} />
        <time className="card-time" dateTime={new Date(conv.updatedAt).toISOString()}>{ago(conv.updatedAt)}</time>
        <button className="card-close nodrag" aria-label={`Close ${conv.title}`} title="Close: moves it to History"
          onClick={(e) => { e.stopPropagation(); data.onClose(conv.id); }}>
          <X size={16} aria-hidden />
        </button>
      </header>
      <h3 className="card-title">{conv.title || "New conversation"}</h3>
      <p className="card-summary">{conv.summary || "Claude is reading the task…"}</p>
      <FolderChips folders={folders} max={3} />
    </article>
  );
});
