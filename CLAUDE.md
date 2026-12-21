# AIDE

Desktop agent IDE prototype: Tauri 2 shell + Bun sidecar server + React UI. Claude Code via `@anthropic-ai/claude-agent-sdk`; other agents over ACP. AIDE is only a redirector: agent features (browser, MCP, skills) belong to the agent.

Target agents: Claude Code, Codex, Gemini CLI, OpenClaw, OpenCode, Cline, Hermes Agent, CodeBuddy, Kimi Code, MiniMax Code, Pi, Grok, Cursor, DeepSeek Harness, Qoder, Google Antigravity, Kiro CLI, ZCode, TRAE CLI, Command Code, plus any ACP agent. Wired today: Claude Code, Codex, Gemini CLI, OpenCode (`src/server/agent/acp.ts` `LAUNCH`).

- **Read `MOTTOS.md` first.** Section A holds the user's words, verbatim: never edit them, only append. B is the product, C is how we build.
- Plan: `~/.claude/plans/i-like-infinite-sparkling-swan.md`. Research: `RESEARCH.md`. Visual redesign target: `DESIGN.md`.
- Skills to follow: `lean-code`, `swe-principles`, `testing-lean`, `ui-craft`, `local-app-security`, `reuse-oss`, `git-hygiene` (in `.claude/skills/`).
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
