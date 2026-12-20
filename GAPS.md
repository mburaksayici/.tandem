# AIDE gaps: usage flaws and missing basics

Rewritten 2026-12-19 (replaces the 2026-12-18 file; fixed items dropped, open ones carried over).
Scope: things a daily user trips over, not new features. Compared with VS Code (agent mode, Claude Code extension) and xAI Grok Build (CLI, beta).

**How this was made.** Wave 1: six agents read the code (about 30 s each, nothing was run). So wave 1 rows are *code-reading findings*, not observed behaviour. Wave 2 (section 9) runs the app. Competitor facts come from two web searches, so "unverified" means unverified.

Severity: **P0** loses data or work, or leaves the user stuck. **P1** a daily annoyance or a missing basic. **P2** polish.
Fix size: S under 1 hour, M half a day, L more.

---

## 1. Chat and composer (src/ui/chat, src/server/agent)

| # | Flaw | Evidence | Sev | Fix |
|---|---|---|---|---|
| C1 | No copy on code blocks, messages or tool output (Streamdown `controls={false}`) | ChatView.tsx:15-17, ToolRow.tsx:51 | P1 | S |
| C2 | No retry, edit-last-message or regenerate. Fork is buried in the send dropdown | ChatView.tsx:169-173,198 | P1 | M |
| C3 | Draft lost on collapse, switch, reload. A failed send already cleared the text | ChatView.tsx:67,91-95 | P1 | S |
| C4 | Mid-turn messages go to a hidden inbox: no "queued" state, can't edit or cancel | runtime.ts:31-43 | P1 | M |
| C5 | No image paste, drop or attach | ChatView.tsx:65,143; useChat.ts:39 | P1 | M |
| C6 | No `/` commands or menu (only `@`). Grok Build and VS Code both have them | ChatView.tsx:104,144-151 | P1 | M |
| C7 | Pending permission cards live in memory: after a server restart the conversation sits in needs-you with nothing to answer | runtime.ts:66; useChat.ts:20 | P1 | M |
| C8 | Esc does not stop a running turn (Stop is mouse-only; Esc collapses the card) | ChatView.tsx:148,161 | P2 | S |
| C9 | No "jump to bottom" and no unread-below hint | ChatView.tsx:194-196 | P2 | S |
| C10 | Errors are one line, cleared by the next call, no retry or detail | ChatView.tsx:210 | P2 | S |
| C11 | No virtualization or "show more": long tool output renders in full | ChatView.tsx:214-224; ToolRow.tsx:52 | P2 | M |
| C12 | `@` picker: stale-list Enter, Tab steals focus, no "no results" | ChatView.tsx:128,147 | P2 | S |
| C13 | Streaming text joined across blocks with `\n\n`, may reorder around tool calls | useChat.ts:42 | P2 | S |
| C14 | Tool rows: Bash command hidden when short, no full path, Read not highlighted | ToolRow.tsx:51 | P2 | S |
| C15 | No model name, tokens, cost, context fill, branch in header (tokens/cost done; model, context fill, branch not) | carried from 2026-12-18 #5 | P1 | M |
| C16 | Mic button has no visible state (idle, listening, denied) | carried #7 | P2 | S |

Fine as is: IME (`isComposing`), Shift+Enter, Stop button, session resume, deny note on Enter.

## 2. Diff, review, git (src/ui/diff, src/server/snapshot, vscode)

| # | Flaw | Evidence | Sev | Fix |
|---|---|---|---|---|
| D1 | **No revert, accept or reject** at turn, file or hunk level. Snapshots are read-only. VS Code and Grok Build (checkpoints) both let you undo an agent turn | api.ts:93-94; snapshot.ts | **P0** | M (turn/file), L (hunk) |
| D2 | Diff right side is the live file, not the turn's "after": old turn diffs drift with later edits | vscode/uris.ts:23 | P1 | S |
| D3 | User edits during a turn are folded into the turn diff, no warning | snapshot.ts:109-110 | P1 | M |
| D4 | Diff only appears after the turn ends; a failed hook means no diff, silently | runtime.ts:92-96 | P1 | M |
| D5 | The user's real `.git` is invisible: no branch, dirty, staged, untracked, commit | snapshot.ts:8-9; Folders.tsx | P1 | M |
| D6 | No open-in-editor at a line, no reveal in Finder (diff lives in an iframe) | diff/Page.tsx:169 | P1 | M |
| D7 | Files over 5 MB and dirs like dist/build/target skipped silently | snapshot.ts:14-17,69-72 | P2 | S |
| D8 | Binary files: only a "bin" tag, no preview | diff/Page.tsx:62 | P2 | S-M |
| D9 | One turn at a time; no cumulative "all changes in this conversation" | diff/Page.tsx:79,96 | P2 | M |
| D10 | First file auto-opens on every turn change, stealing place; zero-file turns hidden | diff/Page.tsx:138,95 | P2 | S |
| D11 | Diff needs VS Code to boot (up to 45 s); no fallback list or inline diff if it fails | diff/Page.tsx:11,118-130 | P2 | L |
| D12 | No terminal or file tree in AIDE itself (only inside the VS Code iframe) | none found | P1 | L |
| D13 | Shadow repo never garbage collected; `add -A` over the whole folder every turn | snapshot.ts:56-76 | P2 | M |
| D14 | Removing a folder makes its files vanish from open-diff | vscode/index.ts:80-83 | P2 | S |
| D15 | No line comments on the diff (changed or surrounding lines) that go back into the same conversation as feedback. Superset and Claude Code Desktop have it. Source: r/ClaudeAI thread, RESEARCH #11 | none found | P1 | M |
| D16 | No agent-generated **walkthrough** of a turn or conversation: ordered steps by logical flow, explanation per step, jump to code, prev/next (CodeTour-style). Cheap first version: a "Walk me through this" button that sends a fixed prompt with the turn's diff and renders the reply as steps. Source: same thread | none found | P1 | M |

## 3. Shell, canvas, navigation (src/ui/shell, canvas, palette; src-tauri)

| # | Flaw | Evidence | Sev | Fix |
|---|---|---|---|---|
| S1 | Window size, position, maximized not saved (hardcoded 1440x900, maximized) | main.rs:88-92 | P1 | S (window-state plugin) |
| S2 | No Settings page, no Cmd+, , no Preferences menu item; theme has no UI entry | sections.ts:11-19; main.rs:58-76 | P1 | M |
| S3 | Cards can only be closed: no rename, archive, delete, duplicate, context menu | Card.tsx:18-24 | P1 | M |
| S4 | OS notification click does not open the card (no id, no handler); the bell does | beep.ts:32-40; App.tsx:47-52 | P1 | M |
| S5 | Palette has only search hits and "go to section": no actions (new conversation, add folder, toggle theme, close card), no switching between cards or panels | Palette.tsx:22-25 | P1 | M |
| S6 | No ErrorBoundary: a render throw blanks the whole shell | none in src/ui | P1 | S |
| S7 | Blank app if the sidecar hangs (boot wait has no timeout) | main.rs:30-31,82-86 | P1 | S |
| S8 | No multi-select, marquee, Delete key | canvas/Page.tsx:140-155 | P2 | M |
| S9 | No Cmd +/-/0 zoom, no fit button; fitView only on mount/resize; viewport not saved | canvas/Page.tsx:79,85,91-95,148-154 | P2 | S |
| S10 | Deep link to a card not on the canvas does nothing, no message | canvas/Page.tsx:121-126 | P2 | S |
| S11 | Last section, open card not restored on reopen | App.tsx:16; usePanels.ts:11 | P2 | S |
| S12 | Shortcuts clash: Ctrl+1..7 sections vs Cmd+1..4 panels; Cmd+N fires under modals; no Cmd+Shift+P | App.tsx:24; PanelTabs.tsx:15 | P2 | S |
| S13 | Menu bar minimal (no New, Close, Help, Zoom) | main.rs:58-76 | P2 | S |
| S14 | No keyboard move between cards, no focus management on page change | Card.tsx:18 | P2 | M |
| S15 | Canvas empty field, React Flow attribution through chat, small brand text, "nothing needs you" looks disabled | carried #6, #8, #9 | P2 | S |

## 4. Server, data, reliability (src/server, src-tauri)

| # | Flaw | Evidence | Sev | Fix |
|---|---|---|---|---|
| R1 | **No login/auth state.** No "not logged in" path: a missing Claude login is a raw SDK error | sdk.ts:41-47; none in src | **P0** | M |
| R2 | **Sidecar never restarted** after a crash; UI retries a dead port forever, no offline state | main.rs:23-45,112; api.ts:45-49 | **P0** | M |
| R3 | **WebSocket reconnect has no replay**: events during a drop are lost, in-flight stream goes stale (becomes P1 if useChat refetches on reconnect; unchecked) | api.ts:39-51; server.ts:76 | **P0** | M |
| R4 | User's `~/.claude` plugins, hooks, CLAUDE.md leak into every run, no off switch (the "ponytail replies" bug) | runtime.ts:205 | P1 | S |
| R5 | No settings for env, proxy, default model or permission mode | sdk.ts:41; db.ts:10 | P1 | M |
| R6 | No log file, no diagnostics page; `/api/health` is `{ok,version}` only | main.rs:33,38; health/ | P1 | M |
| R7 | No global error toast; API errors only throw | api.ts:28-29 | P1 | M |
| R8 | No single-instance guard: two apps share `~/.aide/aide.db` | Cargo.toml, tauri.conf.json | P1 | S |
| R9 | Ad hoc migrations (`table_info`, no `user_version`); newer DB in older app undetected | db.ts:9-15 | P1 | M |
| R10 | No retention, prune, VACUUM; FTS grows forever (delete-conversation exists) | schema.sql | P2 | M |
| R11 | History search capped at 50, no pagination, FTS only | history/search.ts:9-10,33,46 | P2 | S |
| R12 | `ws.onmessage` JSON.parse unguarded; one throwing listener blocks the rest | api.ts:44 | P2 | S |
| R13 | No auto-update, no first-run onboarding | no updater in src-tauri | P2 | L |

## 5. Folders, GitHub, Plugins, Apps

| # | Flaw | Evidence | Sev | Fix |
|---|---|---|---|---|
| I1 | No way to remove or replace a saved GitHub token | github/Page.tsx:70; token.ts:15-33 | P1 | M |
| I2 | Plugins/skills: no enable/disable, uninstall, update (badge read-only) | plugins/Page.tsx:75-88 | P1 | M |
| I3 | MCP servers cannot be added or removed | plugins/Page.tsx:91-141 | P1 | M |
| I4 | Apps cannot be deleted | apps/index.ts:127; AppForm.tsx | P1 | S |
| I5 | Folders: no rename, no "missing on disk" state, disconnect without confirm or undo | panels/index.ts:82,95-102; Folders.tsx:60-77 | P1 | M |
| I6 | Rejected token cached, never re-read; fine-grained token gives raw "repository not found" | poller.ts:40,64,87 | P2 | S |
| I7 | "checked Xs ago" goes stale; no polling indicator | github/Page.tsx:59,127 | P2 | S |
| I8 | PR rows are links only: no body, files, review threads, comment or merge | github/Page.tsx:173-207 | P2 | L |
| I9 | Plugin install: blocking 120 s POST, no cancel, raw CLI error | install.ts:6-23 | P2 | S |
| I10 | App logs: 1 s full-snapshot polling, no copy/clear, no scroll pause, no port-clash detection, crash shows only "Stopped" | apps/Page.tsx:145-153; runner.ts:57,81 | P2 | S-M |
| I11 | Plugins, Apps, GitHub show a blank page while loading | plugins/Page.tsx:47; github/Page.tsx:43 | P2 | S |

## 6. Basics the competitors have (web research, partly unverified)

| Basic | VS Code | Grok Build | AIDE |
|---|---|---|---|
| Plan mode (read-only, approve plan, then implement) | yes (Agent/Plan/Ask picker) | yes (Shift+Tab, plan.md) | check ConvControls; not verified |
| Permission modes incl. bypass / request approval | yes | partly (unverified) | has a picker; "always allow tool" unverified |
| Checkpoints / undo of agent edits | via git/SCM; Claude checkpoints | in repo (unverified) | **none** (D1) |
| Per-session worktree isolation | yes | unverified | none (P1, from old doc) |
| Background sessions that survive window close | yes (Copilot CLI) | headless `-p` | sidecar dies with the app |
| Slash commands, skills as commands | yes | yes | none (C6) |
| AGENTS.md / CLAUDE.md rules | yes | yes | inherits ~/.claude (R4), no UI |
| MCP management | yes | yes | read-only (I3) |
| Hooks | yes | yes | inherited only |
| ACP so other tools can drive it | n/a | yes | `acp.ts` uncommitted; Grok Build is itself an ACP agent, so a **second agent for free** |
| Model picker, context meter, usage | yes (unverified detail) | unverified | picker only (C15) |
| Auto-update | yes | unverified | none (R13) |
| Terminal and file tree | yes | it is a terminal | none (D12) |

Sources: https://x.ai/cli, https://docs.x.ai/build/overview, https://code.visualstudio.com/docs/agents/agent-harnesses, https://code.visualstudio.com/docs/agents/agent-types/copilot-cli.

## 7. Carried over from the 2026-12-18 file (still open, not re-verified)

- Items 1 (canvas toolbar overlap), 10 (Apps icon 20 px low), 12 (one 404 on load) were never reproduced.
- Fixed since: resize re-fit, rail tooltip, CORS ports, tokens/cost in header, conversation delete.
- Feature gaps vs codeg and infinitary stay as listed there. Short form: worktrees + fork, Git commit/push/merge, usage page, decision cards with evidence, auto-run tests after a turn, tags/groups on canvas, context-mode as a recommended plugin, `ctx_doctor`-style health page, per-panel instructions file. Full text is in git history only if you committed it; the file was untracked, so this line is all that remains.

## 8. Suggested order (usage first)

1. **P0 trio**: R2 sidecar restart plus offline banner, R3 refetch on reconnect, R1 login state and message. Then D1 turn revert.
2. **Cheap P1s in one sweep** (all S): C1 copy, C3 drafts, C8 Esc stops, D2 after-snapshot, S1 window state, S6 ErrorBoundary, S7 boot timeout, R8 single instance, R4 plugin isolation switch, I4 delete app.
3. **Daily friction M**: C2 retry/edit, C4 queued messages, C6 slash menu, S3 card rename/delete, S4 notification deep link, S5 palette actions, S2 settings page, R6/R7 diagnostics and toasts.
4. **Then** D5 git status, worktrees, terminal.

## 9. Wave 2: observed in real use

Four agents ran the app (browser build, own ports and data dirs). All four reports are in. The diff/history one was partial (History and Timeline were not tested).

### 9a. Chat flows (2 real Claude turns, screenshots in /tmp/aide-w2-chat/)

| # | Seen | Expected | Sev |
|---|---|---|---|
| L1 | New conversation with "Ask every time": after ~10 s the canvas rendered **empty** (no card, toolbar said "Connect folders"). Server still had it (needs-you). Reload brought it back. One capture, so a refetch race or flicker, not re-checked | open work never vanishes | P1 |
| L2 | Composer textarea about 200 px wide in a ~940 px composer; the placeholder wraps over 3 lines | full-width input | P2 |
| L3 | Card text while waiting on a permission read "Claude is reading the task…" | "Waiting for permission: Bash" | P2 |
| L4 | Message sent during a pending permission shows as a normal user bubble, no "queued" marker (confirms C4) | visible queued state | P2 |
| L5 | First user bubble hard-clipped under the header, no padding or fade | padding | P2 |
| L6 | Bash tool row keeps a spinner while the permission card below waits | a "waiting" state | P2 |
| L7 | Header after turn 1: "228 tokens · $0.07". Tokens look too low for that cost; one number is probably wrong. Unverified | consistent numbers | P2 |
| L8 | New-conversation dialog: "Clear" button gets the focus ring instead of the prompt textarea | prompt focused | P2 |

Worked: reload mid-turn restored the permission card, `@` picker, Allow resumed and the file changed, "1 file changed +1 −0" chip, scroll stays put while streaming, Stop shows "Interrupted by you".
Not tested: server kill mid-turn, narrow resize, copy, stop-then-resend, a third turn.
Dev note: the UI hardcodes port 7420 unless `window.__AIDE__` is injected, so a second server needs a hack.

### 9b. Canvas and navigation (10 conversations seeded into sqlite, no real turns; shots in /tmp/aide-w2-canvas/)

| # | Seen | Expected | Sev |
|---|---|---|---|
| V1 | On load and reload, auto-fit puts the first card row **under the toolbar**; the "1 folder" chip and "New conversation" button cover card titles | fit with top padding | P1 |
| V2 | **Cmd+K did nothing** in the test. Caveat: `Palette.tsx:110` does bind Cmd+K (Meta only, no Ctrl), so the palette exists and the agent's "no palette in source" is wrong. Either the key event never reached it in that run, or it is broken. **Re-check by hand** | palette opens | P1 if broken |
| V3 | A seeded "running" card with no live session showed "Working" forever, and the chat offered Stop. A real server crash mid-turn would likely leave the same stale state; there is no reset on server start. Not confirmed with a real crash | stale running reset to idle/interrupted at boot | P1 |
| V4 | Zoom/fit controls (bottom-left) sit on top of the bottom-left card | controls clear of content | P2 |
| V5 | Cards for conversations with no turn say "Claude is reading the task…" (same text as L3) | "No messages yet" | P2 |
| V6 | Some cards show a status dot with no label; "Nothing needs you" did not change for a seeded needs-you state (the seeded value may be invalid) | label on every dot | P2 |
| V7 | Per-card Close is hover-only, which also made it untestable by script | visible or keyboard-reachable | P2 |
| V8 | Same 404 on every load as the old item 12, still unidentified | none | P2 |
| V9 | New-conversation dialog focus goes to "Clear", not the prompt (same as L8) | prompt focused | P2 |

Worked: drag persisted after reload, 900 px width re-fits with all 10 cards (text small), click opens chat, Cmd+N opens the dialog, Esc closes it.
Not tested: close/reopen, History reopen, Cmd+1..4, Ctrl+1..7 pages, light theme, 1600 px, wheel zoom, empty/error states.

### 9d. Diff (2 real turns; shots in /tmp/aide-w2-diff/, only two were looked at)

| # | Seen | Expected | Sev |
|---|---|---|---|
| X1 | **Confirmed D3.** I edited `a.txt` and created `z-user.txt` myself during an agent turn; the turn diff came back "3 files changed" and credited both of my edits to the agent, with no marker | only the agent's changes, or external changes flagged | P1 |
| X2 | The turn-2 diff stacks my edits on the agent's `b.txt` line, so the turn can't be reviewed or reverted alone (same root cause as X1) | isolated turn | P1 |
| X3 | Clicking a file showed "Opening the diff…" for 5 s, then cleared; the script then never finished (120 s+). Whether the iframe really showed the diff is **unknown**; the 45 s timeout never fired | verified diff open | unverified |
| X4 | Bash row for a file edit is truncated with "…", full command only on expand | readable | P2 |
| X5 | Dev only: a second Vite fails its dependency scan because it scans `refs/obeya` (unresolved `uqr`, `d3-contour`, `pdfjs-dist`) | clean start | P2 |

Worked: the turn dropdown listed both turns with correct counts; turn 1 correctly showed a modified, a new and a deleted file (+3 −2); the chat card summary matched.
Not tested: History (search, open, read, delete), Timeline, a non-git folder, deleted/new file views in VS Code, a VS Code failure.

### 9c. First run and folder errors (empty data dir, HOME set to an empty dir; shots in /tmp/aide-w2-first/)

| # | Seen | Expected | Sev |
|---|---|---|---|
| F1 | Relative path in the folder drawer gives a raw zod error: `paths.0: Invalid string: must start with "/"` | "Use an absolute path starting with /" | P1 |
| F2 | Nonexistent path and a file path both say "not a directory: …" | "does not exist" vs "is a file" | P2 |
| F3 | One valid plus one invalid path: nothing is added, the error names only the bad one | say the valid one was not added, or add it | P2 |
| F4 | Connecting the same folder twice (also with trailing slash) shows no feedback | "already connected" | P2 |
| F5 | Folder shown as `/private/tmp/...` after typing `/tmp/...` (symlink resolved) | show what the user typed, or explain | P2 |
| F6 | Empty state never mentions that Claude must be logged in; "Panel" is unexplained until you read the paragraph (supports R1) | login hint, plainer words | P2 |
| F7 | In the new-conversation dialog Enter inserts a newline; only Cmd+Enter starts it, hint is small. Chat-habit users think it is stuck | visible hint, or Enter sends | P2 |
| F8 | Browser build on any port other than 7420 shows nothing useful, no hint (dev only) | error naming the server it tried | P2 |

Not tested (the agent was stopped early): the no-login Claude turn, GitHub with no or garbage token, empty Plugins and Apps, server killed while the UI is open, server on another port, offline, the native folder picker. **R1 and R2 are still code-reading findings only.**

## 10. Not checked

Never exercised even in wave 2: History page, Timeline, no-login Claude turn, GitHub with a token, server killed while the UI is open, light theme. Wave 2 agents took 34 minutes each against a 10-minute budget, so a third pass should cover exactly these.

Tauri window itself (beep, notification, mic, native menu, quit), the VS Code diff iframe with a real edit in the packaged app, light theme beyond wave 2, ACP agents, ConvControls and PermissionCard in detail.
