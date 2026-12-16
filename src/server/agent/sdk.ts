// The real Claude Agent SDK edge. Tests pass a fake `AgentSdk` instead.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";

export interface AgentSdk {
  query: typeof query;
  /** Does Claude Code still have this session's transcript (so `resume` can work)? */
  sessionExists(sessionId: string): boolean;
}

// shortcut: ignores CLAUDE_CONFIG_DIR, upgrade if users relocate ~/.claude
const projectsDir = join(homedir(), ".claude", "projects");

export const realSdk: AgentSdk = {
  query,
  // transcripts live at <projects>/<encoded cwd>/<id>.jsonl; any cwd will do for resume
  sessionExists: (id) => existsSync(projectsDir) && !new Bun.Glob(`*/${id}.jsonl`).scanSync({ cwd: projectsDir }).next().done,
};

/** Env without a parent Claude Code session's vars, which leak in when AIDE is started from a Claude Code terminal. */
export function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => k === "CLAUDE_CODE_OAUTH_TOKEN" || !/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|CLAUDE_AGENT_SDK_VERSION$)/.test(k),
    ),
  );
}
