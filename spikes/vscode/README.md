# Spike: real VS Code embedded in AIDE's webview

## Verdict: GO

A real VS Code workbench runs in an `<iframe>` inside our UI. That holds in Playwright WebKit, Google Chrome, and a
**real `WKWebView` whose page origin is `tauri://localhost`**, which is exactly what Tauri does on macOS. From our
Bun server we open a diff between a shadow-git snapshot and the working copy, and we fill a "changed files" list.
Clicking a file in that list opens its diff. Find, search, typing and Open VSX extensions all work, and the host page
keeps its own keyboard.

The precondition is **not** openvscode-server. It ships Linux-only builds: its latest release is v1.109.5 (Feb 2026),
with assets for linux-x64, arm64 and armhf only. We use **VSCodium `reh-web` darwin-arm64** instead (MIT, 1.143.17232,
Oct 2026). It is the same upstream `vscode-reh-web` build target that openvscode-server packages, and it uses Open VSX
by default. Fallback if VSCodium ever stops shipping it: coder/code-server (MIT, has macOS arm64 builds, 213 MB).

## Evidence (screenshots in `/tmp/aide-wave1/`, all looked at)

| Check | WebKit (Playwright) | Chrome | WKWebView, `tauri://localhost` parent |
|---|---|---|---|
| Workbench loads in cross-site iframe through our proxy | yes, 1.1–1.8 s | yes, 1.0–1.5 s | yes |
| Bridge `changes` + `open-diff`: diff opens, changed files listed in SCM view | yes | yes | yes |
| Typing in the diff's modified side | yes | yes | not automated |
| Cmd+F find widget in editor | yes | yes | not automated |
| Cmd+Shift+F search finds results across both folders | yes | yes | not automated |
| Cmd+Shift+X, search "prettier" on Open VSX | yes (results list) | yes | not automated |
| Host page received keys while VS Code focused | none | none | not automated |
| Host chat textarea still takes input | yes | yes | not automated |
| 2nd window after 1st closed gets the diff | n/a | n/a | yes (after outbound-bridge fix) |
| **Naive setup**: iframe straight to VS Code, cookie token, same-site parent | loads | loads | n/a |
| **Naive setup**: iframe straight to VS Code, cookie token, cross-site parent | **403 Forbidden** | **403 Forbidden** | n/a |

Files: `B-webkit-1-workbench.png`, `B-webkit-2-diff.png`, `B-webkit-3-find.png`, `B-webkit-4-search.png`,
`B-webkit-5-extensions.png`, the same set as `B-chrome-*`, `B-*-matrix-direct-{samesite,crosssite}.png`,
`B-wkwebview-tauri-origin-diff.png` and `B-wkwebview-second-window.png`.

Measured on an M-series Mac:
- **Server start** (spawn until `/version` answers on the socket): 130–190 ms, about 365 ms cold the first time.
- **Workbench usable in the iframe** (explorer rows rendered): 1.0–1.8 s.
- **Extension bridge connected** after the window loads: about 3 s.
- **Memory (RSS of the server process tree):**
  - Idle, no window: about 255 MB (server, pty host, file watcher).
  - One window with three TypeScript files open: about 1.0 GB. That is roughly the server at 230 MB, the extension host at 120–190 MB, two tsservers at 140–270 MB each, and the typings installer at 55–95 MB.
  - A closed window's extension host lives until `--reconnection-grace-time` runs out. We use 60 s and saw it exit after about 90 s; the default is 3 h.

## How to run

```sh
~/.bun/bin/bun spikes/vscode/run.ts                 # demo folders, snapshot, server, proxy, bridge; writes /tmp/aide-b/state.json
~/.bun/bin/bun spikes/vscode/browser-test.ts webkit # or chrome; screenshots to /tmp/aide-wave1/B-<engine>-*.png
bash spikes/vscode/wk-test.sh /tmp/aide-wave1/B-wkwebview.png   # real WKWebView, tauri://localhost parent
```

The server is downloaded once into `~/.aide/vscode/1.143.17232/` (verify against the release's `.sha256`), kept outside
the repo:
`https://github.com/VSCodium/vscodium/releases/download/1.143.17232/vscodium-reh-web-darwin-arm64-1.143.17232.tar.gz`

Launch command (spawn **its `node` directly**, see problems below):

```
~/.aide/vscode/1.143.17232/node ~/.aide/vscode/1.143.17232/out/server-main.js \
  --socket-path <dir 0700>/vscode.sock --without-connection-token \
  --server-base-path /vscode/<secret> \
  --default-workspace <panel>.code-workspace   # or ?workspace=<path> in the iframe URL
  --disable-workspace-trust --reconnection-grace-time 60 \
  --accept-server-license-terms --telemetry-level off \
  --user-data-dir ~/.aide/vscode/data --extensions-dir ~/.aide/vscode/extensions
env: everything except VSCODE_*, plus AIDE_SNAP_ROOT and AIDE_VSCODE_BRIDGE_URL
```

## Token and origin strategy (the key risk), with the reasoning

1. VS Code's own connection token **does not work in a cross-site iframe.** `?tkn=` is swapped for a
   `vscode-tkn` cookie with `SameSite=Lax`, followed by a redirect. Every static asset then needs that cookie (403
   without it), and at boot the workbench reads the token back from `document.cookie` to authenticate its WebSocket.
   Lax cookies are never sent on cross-site iframe subrequests, so this fails in every engine, not only WebKit. Our
   prod parent `tauri://localhost` is cross-site to any `http://` origin. The matrix above shows it: same-site loads,
   cross-site gets `Forbidden.`
2. `--without-connection-token` on a TCP port is **unsafe**. The source shows `handleUpgrade` never checks `Origin`, and
   WebSocket auth is only the in-protocol token. So any web page in any browser could open `ws://127.0.0.1:<port>` and
   drive the remote agent (terminal, files).
3. **Chosen:** run VS Code with `--without-connection-token` on a **unix socket** (browsers cannot reach unix sockets).
   Our Bun server reverse-proxies HTTP and WebSocket to it under a **capability path**: `--server-base-path
   /vscode/<secret>`. Every workbench URL, asset and WebSocket carries that path, so no cookie is involved and it works
   from any parent origin. The proxy returns 401 for any path outside it. It sets `x-forwarded-host` so VS Code points
   its WebSocket at the proxy. All of this is about 30 lines in `run.ts`, using `fetch(..., { unix })` and
   `new WebSocket("ws+unix://<sock>:<path>")`. In production `<secret>` = the per-launch AIDE token, which fits the
   `?token= for iframes` rule. Browsers send only the origin as Referer on cross-origin requests, so the path does not
   leak to Open VSX.

Chrome note: Chrome's Local Network Access check blocks loopback iframes in pages it considers "public". A page served
by Playwright's `route()` counts as public; a real dev server on localhost is fine. That is why the test serves its host
page from a real Bun server.

## Extension bridge API (`extension/`, plain JS, no build, installed as an unpacked folder)

Copy the folder to `<extensions-dir>/aide.aide-bridge-0.0.1/`. The server registers it in `extensions.json` on start,
so no `.vsix` is needed. It runs in the server-side Node extension host.

- **`aide-snap:` FileSystemProvider, read-only.** URI `aide-snap:/<snapId>/<sha>/<relpath>` serves
  `git --git-dir=$AIDE_SNAP_ROOT/<snapId> show <sha>:<relpath>`. No work tree is needed. It validates `snapId`
  `[\w-]+`, `sha` hex 7–40, and no `..`. Spawn uses an argument array. A file missing at that sha (added by the agent)
  reads as empty. The basename stays in the path, so language detection works.
- **Bridge, outbound.** The extension dials `$AIDE_VSCODE_BRIDGE_URL` (`ws://127.0.0.1:<aide>/bridge?token=…`) and
  reconnects every second. Our server sends JSON and the extension replies `{id, ok:true}` or `{id, error}`:
  - `{id, op:"open-diff", left, right, title}` runs `vscode.diff(left, right, title, {preview:false})`.
  - `{id, op:"changes", label, files:[{left,right,title}]}` fills the "AIDE changes" group in the Source Control view,
    and clicking a row opens its diff. This is the "changed files, click to go to the diff" feature, rendered natively
    inside VS Code.
  - Only `file:` and `aide-snap:` URIs are accepted.
  - On activation it closes VS Code's own chat side bar so the code gets the width.
- In the spike, our server exposes `POST /aide/<op>` with `Authorization: Bearer <bridge token>`. It forwards to the
  **newest** connected window and returns 503 if none, or 502 on error or a 10 s timeout. A missing token gets 401
  (verified).

Why outbound: the first version had the extension listen on a fixed port. After the window closed, its extension host
lived on and kept the port. The next window could not bind, and `/open-diff` hung forever on a host with no UI
(observed). With outbound plus "newest wins", every reload re-registers itself.

## Recommended production design (for agent K: `src/server/vscode/` + `src/ui/diff/`)

**Server (`src/server/vscode/`)**
- **Install:** download and pin the VSCodium reh-web tarball into `~/.aide/vscode/<ver>/` on first use and check its
  sha256. Copy our extension from the app bundle into `~/.aide/vscode/extensions/`.
- **One server per app, started lazily** by `GET /api/panels/:id/vscode`:
  - Use the flags above. Socket in `~/.aide/run/` (mode 0700). `--server-base-path /vscode/<AIDE_TOKEN>`.
  - Spawn `node out/server-main.js` directly. Kill it on app exit.
  - Return `{ url: "http://127.0.0.1:<port>/vscode/<token>/?workspace=<abs path>" }`. One server can serve every
    panel's workspace through `?workspace=`.
- **Per-panel workspace file:** `~/.aide/workspaces/<panelId>.code-workspace` with `{folders:[{path,name}]}`. Rewrite it
  when the panel's folders change; VS Code picks up the edit live.
- **Proxy (`proxy.ts`):** lift `run.ts` section 3, i.e. the capability check, HTTP over `unix`, and the WebSocket relay
  with a queue until upstream opens. Mount it on the main Bun server, *before* the Bearer-token middleware, because
  iframe subrequests cannot carry headers and the path is the auth.
- **Bridge (`bridge.ts`):**
  - Extension WebSocket at `/api/vscode/bridge?token=`.
  - Change one thing from the spike: have the extension send a hello `{workspace: vscode.workspace.workspaceFile}` on
    connect, and route each command to the **newest window of that panel**.
- **`POST /api/vscode/open-diff` (`zOpenDiff`):**
  - Look up `TurnDiff.before[folderId]`. Left is `aide-snap:/<folderId>/<beforeSha>/<path>`.
  - Right is `file://<folder.path>/<path>`. For status `D`, use `aide-snap:/<folderId>/<afterSha>/<path>`.
  - Send `changes` (all files of that turn) first, then `open-diff`.
  - `snapId` = `folderId`, and the snapshot git dir must be `$AIDE_SNAP_ROOT/<folderId>`. That matches the snapshot
    agent's layout if it uses `~/.aide/snap/<folderId>`.

**UI (`src/ui/diff/`)**
- `DiffPage`: full-screen flex. The VS Code `<iframe>` fills the space and the conversation's chat is a small column on
  the right (about 360 px). The changed-files list lives inside VS Code (SCM view), so no React list is needed. Add one
  only if we want it outside the iframe.
- **Keep the iframe mounted** (hide it, don't unmount) after the first open. That saves the 1–2 s reload and keeps that
  window's bridge connection as "newest". On open, wait until the bridge reports a window for that panel, then call
  `open-diff`.
- Big text: `editor.fontSize` and similar in the workspace file's `settings` (not verified, see below).

## Known problems and risks

- **Welcome tab still opens.** In the web build, User and application settings live in browser storage. The server's
  `--user-data-dir/User/settings.json` and workspace-level `workbench.startupEditor` /
  `workbench.secondarySideBar.defaultVisibility` were all ignored. Fix: the extension closes it on activation, as it
  already does for the aux bar (it can close the `Welcome` tab via `vscode.window.tabGroups`).
- **Memory:** about 1 GB once TypeScript files are open, and each extra live window adds about 500–700 MB. Use one
  window per visible panel, keep it mounted, and set the grace time to 60 s.
- **Orphaned extension hosts.** A closed window's host stays alive for the grace time and is still connected to the
  bridge. A command sent in that gap goes to the dead host and times out after 10 s. "Newest wins" plus waiting for the
  new window's connection avoids it.
- **`bin/codium-server` is a bash wrapper without `exec`.** Killing it orphans the node server (observed twice). Spawn
  `node out/server-main.js` directly.
- **Env leakage.** Launched from inside an editor terminal, the server attached to that editor's IPC socket through
  inherited `VSCODE_*` vars (observed). Strip them.
- **Open VSX only.** Microsoft-only extensions (Pylance, C# Dev Kit, Copilot, Remote-*) are not available.
- **Untested in real Tauri: menu accelerators.** Tauri's default macOS menu binds Cmd+W (close window), Cmd+Q, Cmd+H
  and Cmd+M, and menu accelerators fire before the webview sees the key. Cmd+W closes an editor in VS Code, so ship a
  custom app menu without Cmd+W. Keyboard tests inside the real WKWebView were not automated; Playwright WebKit covers
  the same engine.
- **Not verified:**
  - Clipboard inside the cross-origin iframe (`allow="clipboard-read; clipboard-write"` is set).
  - Persistence of VS Code UI state (browser storage) across app restarts in WKWebView.
  - Terminal and debugger panels.
- **Server log noise:** a `DEP0169 url.parse()` deprecation warning from VS Code itself. Harmless.

## If this ever becomes NO-GO: Monaco fallback

Use `monaco-editor`'s `createDiffEditor` in `src/ui/diff/`:
- Original text comes from `GET /api/snap/:folderId/:sha/*path` (server runs `git --git-dir … show`).
- Modified text comes from the file.
- A React changed-files list sits on the left, the chat on the right.
- Monaco brings find (Cmd+F) and syntax colours.

It loses project-wide search, extensions, the terminal and language servers. That is why it is only the fallback.
