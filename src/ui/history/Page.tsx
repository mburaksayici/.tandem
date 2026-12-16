import { History } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function HistoryPage() {
  return (
    <EmptyState
      icon={History}
      title="History"
      text="Closed conversations are kept here. Search them to read old work or bring it back."
      action="Search history"
    />
  );
}
