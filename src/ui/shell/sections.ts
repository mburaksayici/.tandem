import { AppWindow, FileDiff, GitGraph, GitPullRequest, History, LayoutGrid, Puzzle } from "lucide-react";
import AppsPage from "../apps/Page";
import CanvasPage from "../canvas/Page";
import DiffPage from "../diff/Page";
import GitHubPage from "../github/Page";
import HistoryPage from "../history/Page";
import PluginsPage from "../plugins/Page";
import TimelinePage from "../timeline/Page";

/** Rail order = shortcut order: Ctrl+1 is the first section. */
export const sections = [
  { id: "canvas", label: "Canvas", icon: LayoutGrid, Page: CanvasPage },
  { id: "timeline", label: "Timeline", icon: GitGraph, Page: TimelinePage },
  { id: "history", label: "History", icon: History, Page: HistoryPage },
  { id: "diff", label: "Diff", icon: FileDiff, Page: DiffPage },
  { id: "github", label: "GitHub", icon: GitPullRequest, Page: GitHubPage },
  { id: "plugins", label: "Plugins", icon: Puzzle, Page: PluginsPage },
  { id: "apps", label: "Apps", icon: AppWindow, Page: AppsPage },
] as const;

export type SectionId = (typeof sections)[number]["id"];
