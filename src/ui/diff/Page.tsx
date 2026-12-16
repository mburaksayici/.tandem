import { FileDiff } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function DiffPage() {
  return (
    <EmptyState
      icon={FileDiff}
      title="Diff"
      text="Files the agent changes appear here, ready to review full screen in VS Code."
      action="Open VS Code"
    />
  );
}
