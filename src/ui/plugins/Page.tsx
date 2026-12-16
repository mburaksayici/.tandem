import { Puzzle } from "lucide-react";
import { EmptyState } from "../shell/EmptyState";

export default function PluginsPage() {
  return (
    <EmptyState
      icon={Puzzle}
      title="Plugins"
      text="See the plugins, skills and MCP servers your agent uses, and add new ones."
      action="Browse marketplaces"
    />
  );
}
