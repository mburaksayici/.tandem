// AIDE bridge: runs in the server-side (Node) extension host.
// 1. `aide-snap:/<snapId>/<sha>/<relpath>` -> `git --git-dir=$AIDE_SNAP_ROOT/<snapId> show <sha>:<relpath>` (read-only).
// 2. Dials OUT to $AIDE_VSCODE_BRIDGE_URL (ws://127.0.0.1:<aide>/…?token=…) and runs commands it receives:
//    {id, op: "open-diff", left, right, title}            -> vscode.diff
//    {id, op: "changes", label, files: [{left, right, title}]} -> "AIDE changes" list in the Source Control view
//    replies {id, ok: true} | {id, error}. Outbound, so every window (and every reload) registers itself and
//    the server can target the newest one; a listener here would stay bound by a dead window's extension host.
const vscode = require("vscode");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");

const SNAP_ROOT = process.env.AIDE_SNAP_ROOT || path.join(os.homedir(), ".aide", "snap");
const SCHEMES = new Set(["file", "aide-snap"]);

function parseSnapUri(uri) {
  const [, snapId, sha, ...rest] = uri.path.split("/");
  const rel = rest.join("/");
  if (!/^[\w-]+$/.test(snapId) || !/^[0-9a-f]{7,40}$/.test(sha) || !rel || rest.includes("..")) {
    throw vscode.FileSystemError.FileNotFound(uri);
  }
  return { gitDir: path.join(SNAP_ROOT, snapId), sha, rel };
}

function gitShow(uri) {
  const { gitDir, sha, rel } = parseSnapUri(uri);
  return new Promise((resolve, reject) =>
    execFile("git", ["--git-dir", gitDir, "show", `${sha}:${rel}`], { encoding: "buffer", maxBuffer: 64 << 20 }, (err, out, stderr) => {
      if (!err) return resolve(new Uint8Array(out));
      // File did not exist at that snapshot (agent added it): show it as empty on the left.
      if (/does not exist in|exists on disk, but not in/.test(String(stderr))) return resolve(new Uint8Array());
      reject(vscode.FileSystemError.Unavailable(`${uri}: ${String(stderr).trim()}`));
    }),
  );
}

const readOnly = () => { throw vscode.FileSystemError.NoPermissions("aide-snap is read-only"); };
const snapFs = {
  onDidChangeFile: new vscode.EventEmitter().event,
  watch: () => new vscode.Disposable(() => {}),
  // Snapshots are immutable, so mtime 0 is stable; size is filled from the real bytes.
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

function activate(context) {
  context.subscriptions.push(vscode.workspace.registerFileSystemProvider("aide-snap", snapFs, { isReadonly: true, isCaseSensitive: true }));

  const scm = vscode.scm.createSourceControl("aide", "AIDE changes");
  const group = scm.createResourceGroup("turn", "Changed by agent");
  context.subscriptions.push(scm, group);
  const setChanges = ({ label, files }) => {
    group.label = String(label ?? "Changed by agent");
    group.resourceStates = files.map((f) => {
      const left = toUri(f.left), right = toUri(f.right), title = String(f.title ?? path.basename(right.path));
      return { resourceUri: right, command: { title: "Open diff", command: "vscode.diff", arguments: [left, right, title] } };
    });
  };

  vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar"); // our chat is the right-hand panel

  const url = process.env.AIDE_VSCODE_BRIDGE_URL;
  if (!url) return console.warn("[aide-bridge] AIDE_VSCODE_BRIDGE_URL not set; bridge off");
  const run = async (msg) => {
    if (msg.op === "open-diff") {
      await vscode.commands.executeCommand("vscode.diff", toUri(msg.left), toUri(msg.right), String(msg.title ?? ""), { preview: false });
    } else if (msg.op === "changes") {
      setChanges(msg);
      await vscode.commands.executeCommand("workbench.view.scm");
    } else throw new Error(`unknown op: ${msg.op}`);
  };
  let stopped = false, ws;
  const connect = () => {
    ws = new WebSocket(url); // Node 22+ global
    ws.onmessage = async (e) => {
      let msg;
      try { msg = JSON.parse(String(e.data)); } catch { return; }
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
