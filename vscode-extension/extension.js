// AIDE bridge: runs in the VS Code server's (Node) extension host. Plain JS, no build; AIDE copies this folder
// into the server's extensions dir on start.
// 1. `aide-snap:/<folderId>/<sha>/<relpath>` -> `git --git-dir=$AIDE_SNAP_ROOT/<folderId>.git show <sha>:<relpath>` (read-only).
// 2. Dials OUT to $AIDE_VSCODE_BRIDGE_URL, says hello {workspace}, then runs the commands it receives:
//    {id, op: "changes", label, files: [{left, right, title}]} -> "AIDE changes" list in the Source Control view
//    {id, op: "open-diff", left, right, title}                 -> vscode.diff
//    and replies {id, ok: true} | {id, error}. Outbound, so every window (and reload) registers itself and AIDE
//    targets the newest window of a panel; a closed window's extension host lingers and must not win.
const vscode = require("vscode");
const path = require("node:path");
const { execFile } = require("node:child_process");

const SNAP_ROOT = process.env.AIDE_SNAP_ROOT;
const SCHEMES = new Set(["file", "aide-snap"]);

function parseSnapUri(uri) {
  const [, folderId, sha, ...rest] = uri.path.split("/");
  if (!SNAP_ROOT || !/^[\w-]+$/.test(folderId) || !/^[0-9a-f]{7,64}$/.test(sha) || !rest.length || rest.some((s) => !s || s === "." || s === "..")) {
    throw vscode.FileSystemError.FileNotFound(uri);
  }
  return { gitDir: path.join(SNAP_ROOT, `${folderId}.git`), sha, rel: rest.join("/") };
}

function gitShow(uri) {
  const { gitDir, sha, rel } = parseSnapUri(uri);
  return new Promise((resolve, reject) =>
    execFile("git", ["--git-dir", gitDir, "show", `${sha}:${rel}`], { encoding: "buffer", maxBuffer: 64 << 20, env: { ...process.env, LC_ALL: "C" } }, (err, out, stderr) => {
      if (!err) return resolve(new Uint8Array(out));
      // Not in that snapshot (the agent added it): the left side reads as empty.
      if (/does not exist in|exists on disk, but not in/.test(String(stderr))) return resolve(new Uint8Array());
      reject(vscode.FileSystemError.Unavailable(`${uri}: ${String(stderr).trim()}`));
    }),
  );
}

const readOnly = () => { throw vscode.FileSystemError.NoPermissions("aide-snap is read-only"); };
const snapFs = {
  onDidChangeFile: new vscode.EventEmitter().event,
  watch: () => new vscode.Disposable(() => {}),
  // Snapshots are immutable, so mtime 0 is stable; size comes from the real bytes.
  stat: async (uri) => ({ type: vscode.FileType.File, ctime: 0, mtime: 0, size: (await gitShow(uri)).byteLength }),
  readFile: gitShow,
  readDirectory: () => [],
  createDirectory: readOnly, writeFile: readOnly, delete: readOnly, rename: readOnly,
};

function toUri(s) {
  const uri = vscode.Uri.parse(String(s), true);
  if (!SCHEMES.has(uri.scheme)) throw new Error(`scheme not allowed: ${uri.scheme}`);
  return uri;
}

/** AIDE writes its theme into the workspace file, but the web workbench only applies a user-level colorTheme. */
async function followAideTheme() {
  const cfg = vscode.workspace.getConfiguration();
  const want = cfg.inspect("workbench.colorTheme")?.workspaceValue;
  if (want && cfg.inspect("workbench.colorTheme")?.globalValue !== want) await cfg.update("workbench.colorTheme", want, vscode.ConfigurationTarget.Global);
}

/** Give the code the room: no Welcome tab, no chat side bar (AIDE's chat is beside the editor). */
async function trimChrome() {
  const global = vscode.ConfigurationTarget.Global; // web builds keep user settings in browser storage; set them from here
  const settings = {
    "workbench.startupEditor": "none", "workbench.secondarySideBar.defaultVisibility": "hidden", "chat.commandCenter.enabled": false,
    "window.commandCenter": false,
  };
  for (const [key, value] of Object.entries(settings)) {
    await vscode.workspace.getConfiguration().update(key, value, global).then(undefined, (err) => console.warn(`[aide-bridge] ${key}: ${err}`));
  }
  await vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar");
  await vscode.commands.executeCommand("workbench.action.closeSidebar"); // AIDE lists the changed files; Cmd+B brings it back
  const welcome = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => !t.input && /^Welcome|Walkthrough/.test(t.label));
  if (welcome.length) await vscode.window.tabGroups.close(welcome);
}

function activate(context) {
  context.subscriptions.push(vscode.workspace.registerFileSystemProvider("aide-snap", snapFs, { isReadonly: true, isCaseSensitive: true }));

  const scm = vscode.scm.createSourceControl("aide", "AIDE changes");
  const group = scm.createResourceGroup("turn", "Changed by agent");
  group.hideWhenEmpty = true;
  context.subscriptions.push(scm, group);
  const diffCommand = (f) => ({ title: "Open diff", command: "vscode.diff", arguments: [toUri(f.left), toUri(f.right), String(f.title ?? ""), { preview: false }] });

  followAideTheme();
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration("workbench.colorTheme") && followAideTheme()));
  // The Welcome tab can open after we activate; try again once the workbench settles.
  trimChrome();
  setTimeout(trimChrome, 1500);

  const url = process.env.AIDE_VSCODE_BRIDGE_URL;
  if (!url) return console.warn("[aide-bridge] AIDE_VSCODE_BRIDGE_URL not set; bridge off");
  const run = async (msg) => {
    if (msg.op === "changes") {
      group.label = String(msg.label ?? "Changed by agent");
      group.resourceStates = msg.files.map((f) => ({ resourceUri: toUri(f.right), command: diffCommand(f) }));
    } else if (msg.op === "open-diff") {
      const { arguments: args } = diffCommand(msg);
      await vscode.commands.executeCommand("vscode.diff", ...args);
    } else throw new Error(`unknown op: ${msg.op}`);
  };
  let stopped = false, ws;
  const connect = () => {
    ws = new WebSocket(url); // Node 22+ global
    ws.onopen = () => ws.send(JSON.stringify({ op: "hello", workspace: vscode.workspace.workspaceFile?.fsPath ?? null }));
    ws.onmessage = async (e) => {
      let msg;
      try { msg = JSON.parse(String(e.data)); } catch { return console.warn("[aide-bridge] dropped a non-JSON message"); }
      try { await run(msg); ws.send(JSON.stringify({ id: msg.id, ok: true })); }
      catch (err) { ws.send(JSON.stringify({ id: msg.id, error: String(err?.message ?? err) })); }
    };
    ws.onclose = () => { if (!stopped) setTimeout(connect, 1000); };
    ws.onerror = () => {}; // onclose follows and retries
  };
  connect();
  context.subscriptions.push({ dispose: () => { stopped = true; ws.close(); } });
}

module.exports = { activate };
