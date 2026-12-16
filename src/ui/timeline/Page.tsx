import { GitGraph } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function TimelinePage() {
  return (
    <EmptyState
      icon={GitGraph}
      title="Timeline"
      text="Every piece of work on this panel shows up here as a title and a paragraph, drawn like a git graph."
      action="Log current work"
    />
  );
}
