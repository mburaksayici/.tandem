// Pure helpers for the VS Code bridge: diff URIs, the panel's workspace file, and which window gets a command.
import path, { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ChangedFile, Folder, Id, TurnDiff } from "@shared/types";

/** A file inside a folder, given by a path relative to it: no absolute paths, no `..`, no empty segments. */
export const isSafeRelPath = (p: string) =>
  p.length > 0 && !isAbsolute(p) && !p.includes("\\") && !p.includes("\0") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");

/** `tandem-snap:/<folderId>/<sha>/<path>`: read by the extension with `git --git-dir=<snap>/<folderId>.git show <sha>:<path>`. */
export const snapUri = (folderId: Id, sha: string, path: string) =>
  `tandem-snap:/${folderId}/${sha}/${path.split("/").map(encodeURIComponent).join("/")}`;

export interface DiffTarget { left: string; right: string; title: string; resource: string; deleted: boolean }

/** Left = the file before the turn (its old path for renames), right = the file now on disk (or after the turn, if deleted).
 *  `resource` is always the on-disk path: VS Code's list labels and icons come from it. */
export function diffTarget(diff: TurnDiff, folder: Pick<Folder, "id" | "path" | "name">, file: ChangedFile, multiFolder: boolean): DiffTarget {
  const before = diff.before[folder.id], after = diff.after[folder.id];
  if (!before || !after) throw new Error(`this diff has no snapshot of folder ${folder.name}`);
  for (const p of [file.path, file.oldPath].filter((p): p is string => p !== undefined)) {
    if (!isSafeRelPath(p)) throw new Error(`unsafe path: ${p}`);
  }
  const left = snapUri(folder.id, before, file.oldPath ?? file.path);
  const resource = pathToFileURL(join(folder.path, file.path)).href;
  const deleted = file.status === "D";
  const right = deleted ? snapUri(folder.id, after, file.path) : resource;
  const name = multiFolder ? `${folder.name}/${file.path}` : file.path;
  return { left, right, resource, deleted, title: `${name} (${diff.label ? `vs ${diff.label}` : `turn ${diff.turn}`})` };
}

/** tandem's design tokens the UI sends, painted onto VS Code's surfaces so the workbench reads as part of tandem. */
export const TOKENS = ["bg-app", "bg", "surface", "surface-2", "border", "text", "text-dim", "accent", "accent-fg", "ok", "err"] as const;
export type Tokens = Partial<Record<(typeof TOKENS)[number], string>>;

/** Only `#rgb`..`#rrggbbaa` survive: the values land in a settings file VS Code trusts. */
export function parseTokens(json: string | null): Tokens {
  let raw: unknown;
  try { raw = JSON.parse(json ?? "{}"); } catch { return {}; }
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  return Object.fromEntries(TOKENS.flatMap((k) => (typeof r[k] === "string" && /^#[0-9a-f]{3,8}$/i.test(r[k]) ? [[k, r[k]]] : [])));
}

export function colorCustomizations(t: Tokens) {
  const paint: Record<string, string | undefined> = {};
  const set = (value: string | undefined, keys: string[]) => { for (const k of keys) paint[k] = value; };
  set(t.bg, ["editor.background", "editorGutter.background", "tab.activeBackground", "breadcrumb.background", "panel.background", "terminal.background"]);
  // VS Code's chrome takes tandem's sidebar colour so the seam between them disappears
  set(t["bg-app"] ?? t.surface, ["sideBar.background", "sideBarSectionHeader.background", "activityBar.background", "titleBar.activeBackground", "titleBar.inactiveBackground",
    "statusBar.background", "statusBar.noFolderBackground", "editorGroupHeader.tabsBackground", "tab.inactiveBackground"]);
  set(t.surface, ["menu.background", "quickInput.background"]);
  set(t["surface-2"], ["list.hoverBackground", "list.inactiveSelectionBackground", "input.background", "dropdown.background", "editorWidget.background"]);
  set(t.border, ["sideBar.border", "activityBar.border", "titleBar.border", "statusBar.border", "panel.border", "editorGroup.border",
    "editorGroupHeader.tabsBorder", "tab.border", "sideBarSectionHeader.border", "input.border", "dropdown.border", "widget.border"]);
  set(t.text, ["foreground", "editor.foreground", "sideBar.foreground", "tab.activeForeground", "titleBar.activeForeground", "statusBar.foreground"]);
  set(t["text-dim"], ["descriptionForeground", "tab.inactiveForeground", "titleBar.inactiveForeground", "activityBar.inactiveForeground"]);
  set(t.accent, ["focusBorder", "button.background", "activityBarBadge.background", "activityBar.activeBorder", "tab.activeBorderTop", "progressBar.background", "badge.background"]);
  set(t["accent-fg"], ["button.foreground", "activityBarBadge.foreground", "badge.foreground"]);
  // translucent, as the diff page paints them: a wash over the line, a step stronger on the changed words
  const wash = (c: string | undefined, alpha: string) => (c?.length === 7 ? c + alpha : undefined);
  set(wash(t.ok, "1a"), ["diffEditor.insertedLineBackground"]);
  set(wash(t.err, "1a"), ["diffEditor.removedLineBackground"]);
  set(wash(t.ok, "26"), ["diffEditor.insertedTextBackground"]);
  set(wash(t.err, "26"), ["diffEditor.removedTextBackground"]);
  set(wash(t.accent, "4d"), ["editor.selectionBackground"]);
  set(wash(t.text, "1f"), ["scrollbarSlider.background", "list.activeSelectionBackground"]);
  set(wash(t.text, "33"), ["scrollbarSlider.hoverBackground"]);
  set(t.text, ["list.activeSelectionForeground"]);
  return Object.fromEntries(Object.entries(paint).filter(([, v]) => v));
}

/** A `.code-workspace` for a panel. Settings trim VS Code's chrome so the code gets the room. */
export function workspaceJson(folders: Pick<Folder, "path" | "name">[], theme: "dark" | "light", tokens: Tokens = {}) {
  return {
    folders: folders.map((f) => ({ path: f.path, name: f.name })),
    settings: {
      "workbench.colorTheme": theme === "light" ? "Light Modern" : "Dark Modern", // tandem's theme (VSCodium theme ids)
      "workbench.colorCustomizations": colorCustomizations(tokens), // ...in tandem's colours, whatever style is picked
      "workbench.layoutControl.enabled": false,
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

// One folder per panel: VS Code titles the file tree with the file's name, so it reads "tandem", not a panel id.
export const workspacePath = (dir: string, panelId: Id) => join(dir, panelId, "tandem.code-workspace");

/** The panel a window belongs to, from the workspace file it reports in its hello; null if it isn't one of ours.
 *  `p`: the host's path rules (tests pass path.win32). On Windows VS Code reports `c:\`, so compare like the OS does. */
export function panelOfWorkspace(dir: string, workspace: unknown, p = path): Id | null {
  if (typeof workspace !== "string") return null;
  const id = p.basename(p.dirname(workspace));
  return /^[\w-]+$/.test(id) && p.relative(workspacePath(dir, id), workspace) === "" ? id : null;
}

/** `git rev-parse --abbrev-ref HEAD --git-dir --git-common-dir --show-toplevel` run in `dir` -> how a reference names its checkout:
 *  a linked worktree by its name, anything else by its branch. */
export function gitWhere(out: string, dir: string): string | null {
  const [branch, gitDir, commonDir, top] = out.trim().split("\n");
  if (!branch || !gitDir || !commonDir || !top) return null;
  if (resolve(dir, gitDir) !== resolve(dir, commonDir)) return `worktree ${basename(top)}`;
  return branch === "HEAD" ? null : `branch ${branch}`; // HEAD: detached, no name to give
}

/** The panel folder a file sits in and its path there; null if it is in none of them. */
export function inFolder(folders: Pick<Folder, "path">[], file: string, p = path) {
  for (const f of folders) {
    const rel = p.relative(f.path, file).replaceAll(p.sep, "/"); // a Windows `app\x.py` is `app/x.py`
    if (!p.isAbsolute(rel) && isSafeRelPath(rel)) return { folder: f, rel }; // absolute: another drive
  }
  return null;
}
