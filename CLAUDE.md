# tandem

Desktop agent IDE prototype: Tauri 2 shell + Bun sidecar server + React UI. Claude Code via `@anthropic-ai/claude-agent-sdk`; other agents over ACP. tandem is only a redirector: agent features (browser, MCP, skills) belong to the agent.

Target agents: Claude Code, Codex, Gemini CLI, OpenClaw, OpenCode, Cline, Hermes Agent, CodeBuddy, Kimi Code, MiniMax Code, Pi, Grok, Cursor, DeepSeek Harness, Qoder, Google Antigravity, Kiro CLI, ZCode, TRAE CLI, Command Code, plus any ACP agent. Wired today: all of them (`AGENT_KINDS` in `src/shared/types.ts`; launch commands in `src/server/agent/acp.ts` `LAUNCH`; history import in `src/server/agent/import.ts`).

- **Every feature ships for all targets:** every supported agent and model (Claude, Codex, Gemini, OpenCode, ...) and macOS, Windows and Linux. Never build a feature for only Claude or only macOS. If a target can't have it, say why in the report and leave a `shortcut:` comment.
- **Read `MOTTOS.md` first.** Section A holds the user's words, verbatim: never edit them, only append. B is the product, C is how we build.
- Plan: `~/.claude/plans/i-like-infinite-sparkling-swan.md`. Research, design, gaps and every other doc: see the rule below.
- Skills to follow: `lean-code`, `swe-principles`, `testing-lean`, `ui-craft`, `local-app-security`, `git-hygiene`, `why-log`, `db-change`, `release` (in `.claude/skills/`).
- Contracts: `src/shared/types.ts` and `src/shared/api.ts`. Change them only on purpose, and say so.

Layout:
- `src-tauri/`: thin Rust shell (window, sidecar, dialog, notification)
- `src/server/<area>/`: Bun server modules, one per area
- `src/ui/<area>/`: React UI per area
- `src/shared/`: contracts
- `spikes/`: throwaway experiments
- `refs/`: read-only reference repos (gitignored)

Commands:
- `bun install`
- `bun test`
- `bunx tsc --noEmit`
- `bun run dev`: server + Vite
- `bun run tauri dev`: full app

Docs rule (always): every new `.md` (research, design, plans, notes, READMEs, competitor or reference material) goes in `~/Desktop/AIDEMarketing/<folder>/` (competitors, research, design, gaps, spikes, rules, ...), never in this repo. Only `CLAUDE.md`, `MOTTOS.md` and `.claude/skills/*/SKILL.md` stay here, since tools need them. Never name other IDEs or products in this repo; that material lives in AIDEMarketing.
