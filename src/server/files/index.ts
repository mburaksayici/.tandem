// Paths an agent wrote in a chat: media served for inline previews, folders opened in the system file manager.
// Code files go to the panel's VS Code window (POST /api/vscode/open-file).
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { zOpenPath, zRunCommand, zSaveFile } from "@shared/api";
import { mimeOf } from "@shared/media";
import type { ServerCtx } from "../ctx";
import { getConversation } from "../agent/store";
import { HttpError, route, type AreaRoutes } from "../route";
import { isSafeRelPath } from "../vscode/uris";

const kindOf = (p: string) => { try { return statSync(p).isDirectory() ? "folder" as const : "file" as const; } catch { return null; } };

const SKIP = /(^|\/)(node_modules|\.git|dist|build|target|\.venv|venv|__pycache__)\//;
const MAX_SCAN = 200_000; // shortcut: a non-git folder bigger than this is not searched to the end; index it if that bites

/** Every file in a folder, relative and with `/`: git's list (tracked and untracked, not ignored), else a walk. */
function listFiles(dir: string): string[] {
  const git = Bun.spawnSync(["git", "-C", dir, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { stderr: "ignore" });
  if (git.exitCode === 0) return git.stdout.toString().split("\0").filter(Boolean);
  const out: string[] = [];
  for (const f of new Bun.Glob("**/*").scanSync({ cwd: dir, dot: false })) {
    const rel = f.replaceAll("\\", "/");
    if (!SKIP.test(rel)) out.push(rel);
    if (out.length >= MAX_SCAN) break;
  }
  return out;
}

/** A partial path (`diff/Page.tsx`, `server/files`) somewhere inside the folders: the shortest match in the first folder that has one. */
export function searchPath(rel: string, folders: string[]) {
  const want = `/${rel.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "")}`;
  for (const dir of folders) {
    let best: { path: string; kind: "file" | "folder" } | null = null;
    for (const f of listFiles(dir)) {
      const at = `/${f}`;
      const end = at.endsWith(want) ? at.length : at.indexOf(`${want}/`) + want.length; // the file itself, or a folder on its way
      if (end < want.length) continue;
      const path = join(dir, at.slice(1, end));
      if (!best || path.length < best.path.length) best = { path, kind: end === at.length ? "file" : "folder" };
    }
    if (best) return best;
  }
  return null;
}

/** `file:///C:/x` and `/C:/x` -> `C:/x`; on Windows, Git Bash's `/c/x` -> `C:/x` too. */
export function windowsForm(p: string, platform = process.platform) {
  if (p.startsWith("file://")) p = decodeURIComponent(new URL(p).pathname);
  p = p.replace(/^\/([A-Za-z]:[\\/])/, "$1");
  return platform === "win32" ? p.replace(/^\/([A-Za-z])(\/|$)/, (_, d: string) => `${d.toUpperCase()}:/`) : p;
}

/** An absolute, `~/` or `file://` path as is; a relative one against the folders, first hit wins, else searched for
 *  inside them (an agent often names `Page.tsx` or `diff/Page.tsx`). Null if nothing is there. */
export function resolvePath(raw: string, folders: string[], home = homedir(), platform = process.platform) {
  let p = windowsForm(raw.trim(), platform);
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) p = join(home, p.slice(1));
  const tries = isAbsolute(p) ? [p] : folders.map((f) => resolve(f, p));
  for (const t of tries) { const kind = kindOf(t); if (kind) return { path: normalize(t), kind }; } // `C:/x` -> `C:\x` for Explorer
  return isAbsolute(p) || p.split(/[\\/]/).includes("..") ? null : searchPath(p, folders);
}

/** The conversation's folders, primary first, then the rest of its panel's: where its relative paths start. */
export function convFolders(ctx: ServerCtx, convId: string) {
  const conv = getConversation(ctx.db, convId);
  if (!conv) throw new HttpError(404, "no such conversation");
  const rows = ctx.db.query<{ id: string; path: string }, [string]>("SELECT id, path FROM folders WHERE panel_id = ? ORDER BY rowid").all(conv.panelId);
  const rank = (id: string) => { const i = conv.folderIds.indexOf(id); return i < 0 ? Infinity : i; };
  return { conv, folders: rows.toSorted((a, b) => rank(a.id) - rank(b.id)).map((r) => r.path) };
}

export function findPath(ctx: ServerCtx, convId: string, path: string) {
  const hit = resolvePath(path, convFolders(ctx, convId).folders);
  if (!hit) throw new HttpError(404, `${path} is not there any more. It may have been moved or renamed.`);
  return hit;
}

/** The system file manager showing `dir`. Argv spawn, never a shell. On macOS a dotted folder may be a bundle that
 *  `open` would launch (`Foo.app`), so it is revealed in its parent instead. */
export function fileManager(dir: string, platform = process.platform): string[] {
  if (platform === "win32") return ["explorer.exe", dir];
  if (platform === "darwin") return /\.[^/]+\/?$/.test(dir) ? ["open", "-R", dir] : ["open", dir];
  return ["xdg-open", dir];
}

/** The file manager with `path` selected in its folder. Linux file managers share no "select" flag: its folder opens. */
export function revealer(path: string, platform = process.platform): string[] {
  if (platform === "win32") return ["explorer.exe", `/select,${path}`];
  if (platform === "darwin") return ["open", "-R", path];
  return ["xdg-open", dirname(path)];
}

/** `path` relative to the first folder that holds it, with `/`; null when none does. */
export function relToFolders(path: string, folders: string[]) {
  for (const f of folders) {
    const rel = relative(f, path);
    if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return rel.replaceAll("\\", "/");
  }
  return null;
}

const LINUX_TERMINALS: [string, ...string[]][] = [["x-terminal-emulator", "-e"], ["gnome-terminal", "--"], ["konsole", "-e"], ["xfce4-terminal", "-x"], ["kitty"], ["alacritty", "-e"], ["xterm", "-e"]];
const shQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** A script that runs `command` in `cwd` and keeps the terminal open, and the argv that opens it in a terminal window.
 *  The command goes in a file, never on a command line, so nothing is re-quoted. */
export function terminalScript(cwd: string, command: string, language = "", platform = process.platform, has = (bin: string) => !!Bun.which(bin)) {
  if (platform === "win32") {
    if (/^(powershell|ps1|pwsh)$/i.test(language)) {
      return { ext: ".ps1", body: `Set-Location -LiteralPath '${cwd.replaceAll("'", "''")}'\r\n${command}\r\n`, argv: (f: string) => ["cmd.exe", "/c", "start", "", "powershell.exe", "-NoExit", "-ExecutionPolicy", "Bypass", "-File", f] };
    }
    return { ext: ".bat", body: `@echo off\r\ncd /d "${cwd}"\r\n${command.replace(/\r?\n/g, "\r\n")}\r\n`, argv: (f: string) => ["cmd.exe", "/c", "start", "", "cmd.exe", "/k", f] };
  }
  const body = `#!/usr/bin/env bash\ncd ${shQuote(cwd)} || exit 1\n${command}\nexec "\${SHELL:-/bin/bash}" -l\n`;
  if (platform === "darwin") return { ext: ".command", body, argv: (f: string) => ["open", "-a", "Terminal", f] };
  const term = LINUX_TERMINALS.find(([bin]) => has(bin));
  if (!term) throw new HttpError(501, "No terminal app found (tried x-terminal-emulator, gnome-terminal, konsole, xfce4-terminal, kitty, alacritty, xterm).");
  return { ext: ".sh", body, argv: (f: string) => [...term, "bash", f] };
}

/** The system's opener for an http(s) URL. */
export const urlOpener = (url: string, platform = process.platform) =>
  platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : [platform === "darwin" ? "open" : "xdg-open", url];

export async function spawnOpen(argv: string[]) {
  const code = await Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "ignore" }).exited;
  // explorer.exe exits 1 even when it opened the folder
  if (code !== 0 && argv[0] !== "explorer.exe") throw new HttpError(500, `Couldn't open ${basename(argv.at(-1)!)}.`);
}

export const files: AreaRoutes = (ctx) => [
  // Media only, so a path in a chat can never read a key or a .env out through this route.
  route("GET /api/files/raw", ({ url }) => {
    const convId = url.searchParams.get("convId") ?? "", path = url.searchParams.get("path") ?? "";
    const type = mimeOf(path);
    if (!type) throw new HttpError(415, "only images, video and audio are shown inline");
    const hit = findPath(ctx, convId, path);
    if (hit.kind !== "file") throw new HttpError(404, `${path} is a folder`);
    // sandbox: an SVG opened on its own can't run script on tandem's origin
    return new Response(Bun.file(hit.path), { headers: { "Content-Type": type, "Cache-Control": "no-cache", "Content-Security-Policy": "sandbox" } });
  }),

  // A folder opens in the file manager here; a file comes back for the UI to show in VS Code.
  route("POST /api/files/open", async ({ body }) => {
    const { folders } = convFolders(ctx, body.convId);
    const hit = resolvePath(body.path, folders);
    if (!hit) throw new HttpError(404, `${body.path} is not there any more. It may have been moved or renamed.`);
    if (body.action === "reveal") await spawnOpen(revealer(hit.path));
    else if (body.action !== "resolve" && hit.kind === "folder") await spawnOpen(fileManager(hit.path));
    return { ...hit, rel: relToFolders(hit.path, folders) };
  }, zOpenPath),

  // A code block's command, run where the user can watch it: the user clicked Run on text they can read.
  route("POST /api/terminal/run", async ({ body }) => {
    const cwd = convFolders(ctx, body.convId).folders[0];
    if (!cwd) throw new HttpError(409, "This conversation has no folder. Add one to run commands.");
    const s = terminalScript(cwd, body.command, body.language);
    const file = join(tmpdir(), `tandem-run-${crypto.randomUUID().slice(0, 8)}${s.ext}`); // shortcut: left in the temp folder; the OS clears it
    writeFileSync(file, s.body, { mode: 0o700 });
    chmodSync(file, 0o700);
    const proc = Bun.spawn(s.argv(file), { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    if (process.platform === "linux") return proc.unref(), { ok: true as const }; // a Linux terminal runs until it is closed
    const code = await proc.exited; // `open` and `start` hand over and return at once
    if (code !== 0) throw new HttpError(500, `Couldn't open a terminal (${s.argv(file)[0]} exited ${code}).`);
    return { ok: true as const };
  }, zRunCommand),

  // A plan (or any Markdown the agent wrote) kept as a file: inside the primary folder, new files only.
  route("POST /api/files/save", ({ body }) => {
    const rel = body.path.replaceAll("\\", "/").replace(/^\.\//, "");
    if (!isSafeRelPath(rel)) throw new HttpError(400, "the name must be a path inside the folder, like plans/auth.md");
    const root = convFolders(ctx, body.convId).folders[0];
    if (!root) throw new HttpError(409, "This conversation has no folder. Add one to save the plan.");
    const file = join(root, rel);
    if (existsSync(file)) throw new HttpError(409, `${rel} already exists; pick another name`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body.text, { flag: "wx" });
    return { path: file };
  }, zSaveFile),
];
