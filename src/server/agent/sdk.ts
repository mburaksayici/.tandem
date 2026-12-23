// The real Claude Agent SDK edge. Tests pass a fake `AgentSdk` instead.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import type { PermissionMode } from "@shared/types";

/** What the runtime needs from a running agent turn stream: Claude's `Query` has it, and so do the ACP adapters. */
export interface AgentQuery extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
  setPermissionMode?(mode: PermissionMode): Promise<unknown>; // absent = applies at the next session
  supportedCommands?(): Promise<{ name: string; description: string }[]>; // absent = only the basics are offered
  setModel?(model?: string): Promise<void>; // switch model mid-session; absent = applies at the next session
  // Claude's Query has it at runtime but not in its published types; absent = the agent has no Remote Control
  enableRemoteControl?(enabled: boolean, name?: string): Promise<{ session_url?: string }>;
}

export interface AgentSdk {
  query(args: Parameters<typeof query>[0]): AgentQuery;
  /** Does Claude Code still have this session's transcript (so `resume` can work)? */
  sessionExists(sessionId: string): boolean;
  /** The n-th image of a user message, read from the agent's own transcript by the uuid tandem sent it with. Null if gone. */
  userImage(uuid: string, n: number, sessionId?: string | null): Promise<{ mediaType: string; bytes: Uint8Array<ArrayBuffer> } | null>;
}

// shortcut: ignores CLAUDE_CONFIG_DIR, upgrade if users relocate ~/.claude
const projectsDir = join(homedir(), ".claude", "projects");

/** The packaged sidecar can't reach the SDK's bundled CLI, so it runs the user's own `claude`. Dev uses the bundled one. */
export function claudeExecutable(): string | undefined {
  if (process.env.TANDEM_CLAUDE_PATH) return process.env.TANDEM_CLAUDE_PATH;
  if (!process.env.TANDEM_PACKAGED) return undefined;
  return Bun.which("claude") ?? join(homedir(), ".local/bin/claude");
}

/** Claude in Chrome follows the user's own Claude Code setting (`/chrome` > enabled by default); tandem only passes `--chrome` on. */
export function chromeArgs(): Record<string, null> {
  try {
    const cfg = JSON.parse(readFileSync(join(homedir(), ".claude.json"), "utf8")) as { claudeInChromeDefaultEnabled?: boolean };
    return cfg.claudeInChromeDefaultEnabled ? { chrome: null } : {};
  } catch { return {}; }
}

/** Browser use for ACP agents that have none built in: a Playwright MCP server in its own browser, on under the same switch as Claude in Chrome. */
export function browserMcpServers() {
  return Object.keys(chromeArgs()).length ? [{ name: "playwright", command: "npx", args: ["-y", "@playwright/mcp@latest"], env: [] }] : [];
}

export const realSdk: AgentSdk = {
  query: (args) => {
    const path = claudeExecutable();
    return query(path ? { ...args, options: { ...args.options, pathToClaudeCodeExecutable: path } } : args);
  },
  // transcripts live at <projects>/<encoded cwd>/<id>.jsonl; any cwd will do for resume
  sessionExists: (id) => existsSync(projectsDir) && !new Bun.Glob(`*/${id}.jsonl`).scanSync({ cwd: projectsDir }).next().done,
  userImage: async (uuid, n, sessionId) => {
    const find = async (files: string[]) => {
      for (const file of files) {
        const line = (await Bun.file(file).text()).split("\n").find((l) => l.includes(`"uuid":"${uuid}"`));
        const content = line && (JSON.parse(line) as { message?: { content?: unknown } }).message?.content;
        const img = Array.isArray(content) ? content.filter((b) => b?.type === "image")[n] : undefined;
        if (img?.source?.type === "base64") return { mediaType: img.source.media_type, bytes: Buffer.from(img.source.data, "base64") as Uint8Array<ArrayBuffer> };
      }
      return null;
    };
    if (!existsSync(projectsDir)) return null;
    const own = sessionId ? [...new Bun.Glob(`*/${sessionId}.jsonl`).scanSync({ cwd: projectsDir, absolute: true })] : [];
    // the conversation's own transcript first; a fork or a restarted session keeps the line elsewhere, so then search all (seconds)
    return (await find(own)) ?? find((await Bun.$`grep -rlF --include='*.jsonl' ${`"uuid":"${uuid}"`} ${projectsDir}`.quiet().nothrow().text()).split("\n").filter(Boolean));
  },
};

/** Env without a parent Claude Code session's vars, which leak in when tandem is started from a Claude Code terminal. */
export function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => k === "CLAUDE_CODE_OAUTH_TOKEN" || !/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|CLAUDE_AGENT_SDK_VERSION$)/.test(k),
    ),
  );
}

/** cleanEnv plus a bound provider's vars; a provider replaces the Claude login, so its OAuth token goes. */
export function withProvider(provider: { env: Record<string, string> } | null): Record<string, string | undefined> {
  if (!provider) return cleanEnv();
  const { CLAUDE_CODE_OAUTH_TOKEN: _, ...env } = cleanEnv();
  return { ...env, ...provider.env };
}
