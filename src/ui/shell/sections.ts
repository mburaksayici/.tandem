import { AppWindow, Columns3, FileDiff, GitGraph, GitPullRequest, History, LayoutGrid, ListTodo, Puzzle, Settings } from "lucide-react";
import AppsPage from "../apps/Page";
import CanvasPage from "../canvas/Page";
import DiffPage from "../diff/Page";
import FocusPage from "../focus/Page";
import ReposPage from "../repos/Page";
import SettingsPage from "../settings/Page";
import HistoryPage from "../history/Page";
import PluginsPage from "../plugins/Page";
import TasksPage from "../tasks/Page";
import TimelinePage from "../timeline/Page";

/** Rail order = shortcut order: Ctrl+1 is the first section. */
export const sections = [
  { id: "canvas", label: "Canvas", icon: LayoutGrid, Page: CanvasPage },
  { id: "focus", label: "Focus", icon: Columns3, Page: FocusPage },
  { id: "timeline", label: "Timeline", icon: GitGraph, Page: TimelinePage },
  { id: "history", label: "History", icon: History, Page: HistoryPage },
  { id: "diff", label: "Diff", icon: FileDiff, Page: DiffPage },
  { id: "repos", label: "Repos", icon: GitPullRequest, Page: ReposPage },
  { id: "tasks", label: "Tasks", icon: ListTodo, Page: TasksPage },
  { id: "plugins", label: "Plugins", icon: Puzzle, Page: PluginsPage },
  { id: "apps", label: "Apps", icon: AppWindow, Page: AppsPage },
  { id: "settings", label: "Settings", icon: Settings, Page: SettingsPage }, // drawn at the rail's foot, ⌘,
] as const;

export type SectionId = (typeof sections)[number]["id"];
