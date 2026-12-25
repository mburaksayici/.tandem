// tandem bridge: runs in the VS Code server's (Node) extension host. Plain JS, no build; tandem copies this folder
// into the server's extensions dir on start.
// 1. `tandem-snap:/<folderId>/<sha>/<relpath>` -> `git --git-dir=$TANDEM_SNAP_ROOT/<folderId>.git show <sha>:<relpath>` (read-only).
// 2. Dials OUT to $TANDEM_VSCODE_BRIDGE_URL, says hello {workspace}, then runs the commands it receives:
//    {id, op: "changes", label, files: [{left, right, title, resource, deleted}]} -> "tandem changes" list, shown in the side bar
//    {id, op: "open-diff", left, right, title}                                    -> vscode.diff
//    {id, op: "open-file", path, line?}                                           -> the file (Markdown as its preview)
//    and replies {id, ok: true} | {id, error}. It also sends {op: "selection", path, start, end, text, add?}: every
//    selection of 2+ lines (a paste of that text in tandem's chat becomes a `file:71-78` pill), and Cmd+L (add: true),
//    and {op: "back"} on an Esc VS Code has no use for (tandem returns to the chat a path was clicked in, if any).
//    Outbound, so every window (and reload) registers itself and tandem targets the newest window of a panel; a closed
//    window's extension host lingers and must not win.
const vscode = require("vscode");
const path = require("node:path");
const { execFile } = require("node:child_process");

const SNAP_ROOT = process.env.TANDEM_SNAP_ROOT;
const SCHEMES = new Set(["file", "tandem-snap"]);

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

const readOnly = () => { throw vscode.FileSystemError.NoPermissions("tandem-snap is read-only"); };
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

/** tandem writes its theme and colours into the workspace file, but the web workbench only applies user-level ones. */
const THEME_KEYS = ["workbench.colorTheme", "workbench.colorCustomizations"];
async function followTandemTheme() {
  const cfg = vscode.workspace.getConfiguration();
  for (const key of THEME_KEYS) {
    const { workspaceValue: want, globalValue: have } = cfg.inspect(key) ?? {};
    if (want !== undefined && JSON.stringify(have) !== JSON.stringify(want)) await cfg.update(key, want, vscode.ConfigurationTarget.Global);
  }
}

/** Give the code the room: no Welcome tab, no chat side bar (tandem's chat is beside the editor). */
async function trimChrome() {
  const global = vscode.ConfigurationTarget.Global; // web builds keep user settings in browser storage; set them from here
  const settings = {
    "workbench.startupEditor": "none", "workbench.secondarySideBar.defaultVisibility": "hidden", "chat.commandCenter.enabled": false,
    "window.commandCenter": false,
  };
  for (const [key, value] of Object.entries(settings)) {
    await vscode.workspace.getConfiguration().update(key, value, global).then(undefined, (err) => console.warn(`[tandem-bridge] ${key}: ${err}`));
  }
  await vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar");
  const welcome = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => !t.input && /^Welcome|Walkthrough/.test(t.label));
  if (welcome.length) await vscode.window.tabGroups.close(welcome);
}

/** The lines a selection covers, 1-based; a drag that ends at column 0 of the next line does not cover that line. */
function selectedLines(editor, wholeLineIfEmpty) {
  const sel = editor.selection;
  if (sel.isEmpty && !wholeLineIfEmpty) return null;
  const start = sel.start.line;
  const end = sel.end.character === 0 && sel.end.line > start ? sel.end.line - 1 : sel.end.line;
  const range = sel.isEmpty ? editor.document.lineAt(start).range : sel;
  return { path: editor.document.uri.fsPath, start: start + 1, end: end + 1, text: editor.document.getText(range) };
}

function activate(context) {
  context.subscriptions.push(vscode.workspace.registerFileSystemProvider("tandem-snap", snapFs, { isReadonly: true, isCaseSensitive: true }));

  const scm = vscode.scm.createSourceControl("tandem", "tandem changes");
  const group = scm.createResourceGroup("turn", "Changed by agent");
  group.hideWhenEmpty = true;
  context.subscriptions.push(scm, group);
  const diffCommand = (f) => ({ title: "Open diff", command: "vscode.diff", arguments: [toUri(f.left), toUri(f.right), String(f.title ?? ""), { preview: false }] });

  followTandemTheme();
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => THEME_KEYS.some((k) => e.affectsConfiguration(k)) && followTandemTheme()));
  // The Welcome tab can open after we activate; try again once the workbench settles.
  trimChrome();
  setTimeout(trimChrome, 1500);

  const url = process.env.TANDEM_VSCODE_BRIDGE_URL;
  if (!url) return console.warn("[tandem-bridge] TANDEM_VSCODE_BRIDGE_URL not set; bridge off");
  const run = async (msg) => {
    if (msg.op === "changes") {
      group.label = String(msg.label ?? "Changed by agent");
      group.resourceStates = msg.files.map((f) => ({ resourceUri: toUri(f.resource ?? f.right), command: diffCommand(f), decorations: { strikeThrough: !!f.deleted, tooltip: f.title } }));
      await vscode.commands.executeCommand("workbench.view.scm"); // the changed files are the side bar: tandem has no list of its own
    } else if (msg.op === "open-diff") {
      const { arguments: args } = diffCommand(msg);
      await vscode.commands.executeCommand("vscode.diff", ...args);
    } else if (msg.op === "open-file") {
      const uri = vscode.Uri.file(String(msg.path));
      if (/\.(md|markdown)$/i.test(uri.fsPath) && !msg.line) return void await vscode.commands.executeCommand("markdown.showPreview", uri);
      const at = Number.isInteger(msg.line) ? new vscode.Range(msg.line - 1, 0, msg.line - 1, 0) : undefined;
      await vscode.commands.executeCommand("vscode.open", uri, { preview: false, selection: at });
    } else throw new Error(`unknown op: ${msg.op}`);
  };
  let stopped = false, ws;
  const post = (msg) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(msg));
  const isFile = (editor) => editor?.document.uri.scheme === "file";
  let timer;
  context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const lines = isFile(textEditor) && selectedLines(textEditor, false);
      if (lines && lines.end > lines.start) post({ op: "selection", ...lines }); // one line pastes as plain text, like Cursor
    }, 150);
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tandem.addToChat", () => {
    const editor = vscode.window.activeTextEditor;
    if (!isFile(editor)) return vscode.window.showInformationMessage("Only files on disk can be added to the tandem chat.");
    post({ op: "selection", add: true, ...selectedLines(editor, true) });
  }));
  context.subscriptions.push(vscode.commands.registerCommand("tandem.back", () => post({ op: "back" })));
  const connect = () => {
    ws = new WebSocket(url); // Node 22+ global
    ws.onopen = () => ws.send(JSON.stringify({ op: "hello", workspace: vscode.workspace.workspaceFile?.fsPath ?? null }));
    ws.onmessage = async (e) => {
      let msg;
      try { msg = JSON.parse(String(e.data)); } catch { return console.warn("[tandem-bridge] dropped a non-JSON message"); }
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
