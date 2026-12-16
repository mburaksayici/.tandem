import { LayoutGrid } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function CanvasPage() {
  return (
    <EmptyState
      icon={LayoutGrid}
      title="Canvas"
      text="Start a conversation and it lands here as a card you can hover, group and grow into the chat."
      action="New conversation"
    />
  );
}
