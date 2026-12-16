// Pure helpers for the VS Code bridge: diff URIs, the panel's workspace file, and which window gets a command.
import { basename, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ChangedFile, Folder, Id, TurnDiff } from "@shared/types";

/** A file inside a folder, given by a path relative to it: no absolute paths, no `..`, no empty segments. */
export const isSafeRelPath = (p: string) =>
  p.length > 0 && !isAbsolute(p) && !p.includes("\\") && !p.includes("\0") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");

/** `aide-snap:/<folderId>/<sha>/<path>`: read by the extension with `git --git-dir=<snap>/<folderId>.git show <sha>:<path>`. */
export const snapUri = (folderId: Id, sha: string, path: string) =>
  `aide-snap:/${folderId}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;

export interface DiffTarget { left: string; right: string; title: string }

/** Left = the file before the turn (its old path for renames), right = the file now on disk (or after the turn, if deleted). */
export function diffTarget(diff: TurnDiff, folder: Pick<Folder, "id" | "path" | "name">, file: ChangedFile, multiFolder: boolean): DiffTarget {
  const before = diff.before[folder.id], after = diff.after[folder.id];
  if (!before || !after) throw new Error(`turn ${diff.turn} has no snapshot of folder ${folder.name}`);
  for (const p of [file.path, file.oldPath].filter((p): p is string => p !== undefined)) {
    if (!isSafeRelPath(p)) throw new Error(`unsafe path: ${p}`);
  }
  const left = snapUri(folder.id, before, file.oldPath ?? file.path);
  const right = file.status === "D" ? snapUri(folder.id, after, file.path) : pathToFileURL(join(folder.path, file.path)).href;
  const name = multiFolder ? `${folder.name}/${file.path}` : file.path;
  return { left, right, title: `${name} (turn ${diff.turn})` };
}

/** A `.code-workspace` for a panel. Settings trim VS Code's chrome so the code gets the room. */
export function workspaceJson(folders: Pick<Folder, "path" | "name">[], theme: "dark" | "light") {
  return {
    folders: folders.map((f) => ({ path: f.path, name: f.name })),
    settings: {
      "workbench.colorTheme": theme === "light" ? "Light Modern" : "Dark Modern", // AIDE's theme (VSCodium theme ids)
      "window.commandCenter": false,
      "window.title": "${activeEditorMedium}", // the default shows the workspace file name, a panel uuid
      "editor.fontSize": 15,
      "editor.minimap.enabled": false,
      "workbench.startupEditor": "none",
      "workbench.tips.enabled": false,
      "workbench.secondarySideBar.defaultVisibility": "hidden",
      "chat.commandCenter.enabled": false,
      "diffEditor.renderSideBySide": true,
      "security.workspace.trust.enabled": false,
    },
  };
}

export const workspacePath = (dir: string, panelId: Id) => join(dir, `${panelId}.code-workspace`);

/** The panel a window belongs to, from the workspace file it reports in its hello; null if it isn't one of ours. */
export function panelOfWorkspace(dir: string, workspace: unknown): Id | null {
  if (typeof workspace !== "string") return null;
  const m = /^([\w-]+)\.code-workspace$/.exec(basename(workspace));
  return m && workspacePath(dir, m[1]!) === workspace ? m[1]! : null;
}
