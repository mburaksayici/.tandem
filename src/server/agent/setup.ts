// Which agents are on this computer and signed in, so the first-run guide can say what to fix before it imports.
// Read-only: looks for binaries and the files each CLI writes when you sign in; it never reads a secret.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentSetup } from "@shared/api";
import { AGENT_KINDS } from "@shared/types";
import { run } from "../forges/credentials";
import { route, type AreaRoutes } from "../route";
import { agentBin, LAUNCH } from "./acp";

const has = (...p: string[]) => existsSync(join(homedir(), ...p));

// shortcut: default config dirs only (no CODEX_HOME / XDG_DATA_HOME); an API key in the env counts as signed in.
// Agents not listed sign in through ACP itself (authMethods) on first run, so tandem can't know beforehand: null.
const SIGN_IN: Partial<Record<keyof typeof LAUNCH, { signedIn: () => boolean; login: string }>> = {
  codex: { signedIn: () => has(".codex", "auth.json") || !!process.env.OPENAI_API_KEY, login: "codex login" },
  gemini: { signedIn: () => has(".gemini", "oauth_creds.json") || !!process.env.GEMINI_API_KEY, login: "gemini" },
  opencode: { signedIn: () => has(".local", "share", "opencode", "auth.json"), login: "opencode auth login" },
  kiro: { signedIn: () => has(".kiro") || has(".aws", "sso", "cache"), login: "kiro-cli login" },
  cursor: { signedIn: () => has(".cursor", "cli-config.json"), login: "cursor-agent login" },
};

export const agentSetup: AreaRoutes = () => [
  route("GET /api/agents/setup", async (): Promise<AgentSetup[]> => {
    // macOS keeps the Claude Code login in the keychain (no -w: asks whether it exists without decrypting it, so no prompt); Windows and Linux in a file
    const keychain = process.platform === "darwin" && (await run(["security", "find-generic-password", "-s", "Claude Code-credentials"]).catch(() => ({ code: 1 }))).code === 0;
    const claudeIn = keychain || has(".claude", ".credentials.json") || !!process.env.ANTHROPIC_API_KEY;
    return AGENT_KINDS.map((agent): AgentSetup => {
      if (agent === "claude") return { agent, installed: claudeIn || !!Bun.which("claude"), signedIn: claudeIn, install: "npm i -g @anthropic-ai/claude-code", login: "claude" };
      const known = SIGN_IN[agent];
      return { agent, installed: !!agentBin(agent), signedIn: known ? known.signedIn() : null, install: LAUNCH[agent].install, login: known?.login ?? "" };
    });
  }),
];
