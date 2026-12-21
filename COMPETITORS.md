# What the other agent IDEs have and AIDE does not

Written 2026-12-21. Sources: the READMEs of 15 GitHub repos (stars from the GitHub API the same day). Websites and docs were **not** read, so depth of each feature is unverified. AIDE's state comes from `MOTTOS.md`, `GAPS.md` (2026-12-19, code reading plus wave 2 runs) and a grep of `src/`. Nothing was run for this file.

## Corrections to earlier names

- **Superset is now Paradev** (`paradevai/paradev`). The old `superset-sh/superset` path redirects to its README.
- **Goose moved** to `aaif-goose/goose` (Linux Foundation AAIF).
- **Roo Code's extension was shut down 2026-05-15.** Dead.
- **Continue is read-only and unmaintained** (final 2.0.0). Dead.
- **Void**: README is a stub. Treat as paused.
- **OpenHands is now "Agent Canvas"**, a self-hosted control center. It is the closest thing to AIDE's canvas idea in this list.

## The repos, by what they are

| Stars | Repo | Kind | One line |
|---|---|---|---|
| 198,836 | stablyai/orca | desktop, MIT | Agent IDE with bots, worktrees, mobile app, orchestration |
| 97,321 | zed-industries/zed | editor, GPL | Fast editor, AI is a feature, not the product |
| 95,958 | OpenHands/OpenHands | web/self-host | Agent Canvas: any ACP agent, local/Docker/VM/cloud backends, automations |
| 72,263 | cline/cline | CLI, desktop, IDE plugins | SDK, desktop app (Tauri + Bun sidecar, same stack as AIDE), plan/act |
| 36,703 | continuedev/continue | dead | skip |
| 28,678 | voideditor/void | paused | skip |
| 28,359 | Kilo-Org/kilocode | CLI, IDE plugins, cloud | Modes, marketplace, 500+ models, CI `--auto` |
| 24,219 | RooCodeInc/Roo-Code | dead | skip |
| 6,388 | generalaction/emdash | desktop, Apache-2 | Parallel worktrees, ticket intake, PR and CI in app |
| 1,294 | Kc1t/alethe-agents | desktop (Tauri) | PTY agents, shared MCP/skills across agents |
| ~? | paradevai/paradev (Superset) | desktop, MIT | Worktrees, mobile, cloud workspaces, CLI/SDK/MCP |
| ~? | aaif-goose/goose | desktop + CLI | 85+ providers, local models, `goose acp` |
| 68 | Paseru/sinew | Tauri | Goal/Plan modes, swarm, rollback, editable tool surface |
| 62 | Parcha-ai/build | desktop | Multi-harness, auto-routing, browser preview, voice |
| 47 | Navide-dev/Navide | desktop | Goals, roles, pipelines, "intervention" model |

`~?` = star count not retrieved (GitHub rate limit).

## What AIDE already has (so it is not on the missing list)

Infinite canvas of conversation cards; panels as projects with many folders; beep and OS notifications; searchable history and reopen; work timeline; VS Code diff view; GitHub/GitLab/AWS/Azure PR and CI tracking; plugins and skills page; internal apps with run and screenshot; Tasks page for 7 trackers (Jira, monday, Trello, Smartsheet, Asana, ClickUp, Redmine); Claude STT dictation; model picker; an ACP file (`src/server/agent/acp.ts`, uncommitted); `@` file picker; cost and tokens in header.

## Missing, ranked by how many competitors have it and how much it matters for AIDE's "serious corporate work" goal

### Tier 1: nearly everyone has it

| # | Missing | Who has it | AIDE today | Note |
|---|---|---|---|---|
| 1 | **Git worktree per conversation** (agents never touch each other's files) | Orca, Emdash, Paradev, Alethe, Agent Orchestrator, Navide | none (GAPS: "worktrees + fork") | The defining feature of this category. AIDE runs several chats on one folder, so two agents can clobber each other. |
| 2 | **Accept / reject / revert of agent changes** | Orca, Paradev, Emdash, Sinew (rollback), Cline | none (GAPS D1, P0) | Snapshots are read-only. |
| 3 | **Line comments on a diff sent back to the agent** | Orca, Paradev | none (GAPS D15) | Select lines, send focused feedback to the same conversation. |
| 4 | **Commit, push, open PR, merge from the app** | Orca, Emdash, Paradev, Build | PR list is read-only (GAPS I8) | Orca also drafts commit/PR text from the diff and sends failing checks or review comments back to an agent. |
| 5 | **Plan mode** (read-only, approve, then act) | Cline, Kilo, Sinew, Roo, Paradev | unverified | Check ConvControls first. |
| 6 | **Built-in terminal** | Orca, Paradev, Alethe, Build, Sinew | none (GAPS D12) | Only inside the VS Code iframe. |
| 7 | **Slash commands and skills as commands** | most | none (GAPS C6) | |
| 8 | **More than one agent** (Codex, Gemini, OpenCode, Cursor, Copilot) | Orca (30+), Emdash, Paradev, Alethe, Build, OpenHands | Claude Code only, by design (MOTTOS A4) | Not a bug. ACP is the cheap way: `goose acp`, OpenHands, Grok Build, Gemini CLI all speak it. |

### Tier 2: strong differentiators

| # | Missing | Who has it | Note |
|---|---|---|---|
| 9 | **Mobile app / remote answer** (get pinged, reply from phone) | Orca, Paradev | AIDE's "needs you" popup is desktop only. A push to phone would fit "the human is the bottleneck". |
| 10 | **Run agents on remote hosts / cloud / SSH; survive laptop sleep** | Orca, Emdash, Paradev, OpenHands, Build | AIDE's sidecar dies with the app (GAPS section 6). |
| 11 | **Automations: schedule or event triggers** (nightly deps, weekly triage, on PR open, on failed check, webhook) | Orca, Paradev, OpenHands, Kilo (`--auto`), Cline | No `automation`/`schedule` in `src/`. AIDE already has the trackers and the CI poller, so event triggers are close. |
| 12 | **Bots from Slack, Linear, GitHub** ("fix this", come back to a tested PR) | Orca, Paradev, OpenHands | |
| 13 | **Orchestrator: one agent spawns worker agents** | Orca, Paradev (orchestrate skill), Sinew (swarm 2-8), Navide, Kilo | AIDE's own sessions can use sub-agents, but there is no UI for a tree of workers. |
| 14 | **Drive the app from a CLI / MCP server / SDK** (agents can create conversations, read others) | Orca CLI, Paradev CLI+MCP+SDK, Cline SDK, Goose oi-kit | Makes AIDE scriptable and lets one chat see another. |
| 15 | **In-app browser with design mode** (click an element, send HTML/CSS/selector to agent) | Orca, Paradev, Build | AIDE has app screenshots but no live preview pane. |
| 16 | **Race the same prompt on 2+ agents/branches and compare** | Paradev, Orca | Needs worktrees (#1). |
| 17 | **Ticket intake to a workspace** (start an agent from a Jira/Linear issue) | Emdash (10 trackers), Orca (GitHub, Linear) | AIDE has the Tasks page already. Missing: "start conversation from this task". |
| 18 | **Usage and limits page** (plan limits, reset time, switch accounts) | Orca, Paradev | AIDE shows tokens/cost per conversation only. |
| 19 | **Hot-swap agent mid-session, or move a chat between chat UI and raw CLI** | Build, Orca, Paradev ("Continue with another agent") | |

### Tier 3: smaller ideas worth stealing

| # | Idea | From |
|---|---|---|
| 20 | Per-project agent memory as plain Markdown the user can edit (`SOUL.md`, `MEMORY.md`, `.agent-team/`) | Orca, Navide |
| 21 | Goal mode: loop until done, run for hours | Sinew, Navide |
| 22 | Editable tool surface (toggle tools, edit descriptions, agent sees only what you keep) | Sinew |
| 23 | `clean_context` / compaction control and a context meter | Sinew, Goose |
| 24 | Pipelines with stages (requirements, plan, build, security review, test) and role slots | Navide, Build "Auto Build" |
| 25 | Shared MCP servers and skills managed once, synced to all agents | Alethe |
| 26 | Quick-open that jumps to any workspace or tab across all repos | Orca |
| 27 | Rich previews of PDF, image, Markdown beside the agent | Orca |
| 28 | Mobile emulator beside the agent; computer use for desktop apps | Orca |
| 29 | Voice mode that can steer the app, not only dictate | Build |
| 30 | Port detection per workspace, open that branch's dev server | Paradev |
| 31 | Terminals that survive app quit (background daemon) | Paradev |
| 32 | Auto-update, signed and notarized builds, Homebrew cask | Orca, Emdash, Build |
| 33 | Team/shared host (several people use one agent machine) | Paradev, OpenHands |
| 34 | Marketplace for agents, skills, MCP in one place | Kilo, Orca plugins |
| 35 | Local models without a separate server | Goose |
| 36 | Telemetry opt-out clearly documented, privacy page | Emdash, Orca, Alethe |

## Where AIDE is ahead (do not lose this)

None of the 15 READMEs mention these, so they look unique:

- **Panels as projects with many folders, git or not.** Everyone else is one repo = one workspace.
- **Closed is not gone: searchable history that reopens an old conversation.**
- **Work timeline drawn on a canvas, like a git graph.**
- **Internal apps as a first-class section** (how to run, screenshot).
- **Tasks from 7 non-GitHub trackers plus per-repo CI/PR/deploy tracking in one place.**
- **Canvas of cards with hover-to-grow.** Only OpenHands (Agent Canvas) is nearby, and its README says nothing about a spatial canvas.

## Suggested order for AIDE

1. **Worktree per conversation** (#1), because #3, #4, #16 and safe parallel work all depend on it.
2. **Revert / accept** (#2, GAPS D1) and **diff line comments** (#3).
3. **Commit, push, PR from app** (#4), then **start conversation from a task** (#17). Both reuse the trackers and forges code that exist.
4. **Event automations** (#11) using the existing CI poller and trackers.
5. **ACP agents** (#8): finish `acp.ts`. One integration gives Goose, Gemini CLI, OpenHands agents and others.
6. **Terminal** (#6) and **slash commands** (#7).
7. **Phone push** (#9) and **CLI/MCP control surface** (#14).

## Not checked

- Websites and docs of all 15 projects. READMEs overstate and understate. Orca, Paradev and Emdash have docs worth reading before building.
- Star counts for Paradev and Goose; Acepe (`flazouh/acepe`) and Agent Orchestrator were not fetchable.
- Orca's 198k stars looks too high next to Zed; not cross-checked.
- Whether AIDE already has plan mode, image drag-drop (MOTTOS A8 asked for it) or "always allow". `GAPS.md` says unverified; I did not run the app.
- `GAPS.md` is two days old and the working tree has many uncommitted changes since.
