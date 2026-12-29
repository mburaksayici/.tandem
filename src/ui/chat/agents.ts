import type { AgentKind, Effort, PermissionMode } from "@shared/types";

export const AGENTS: { id: AgentKind; label: string; models: { id: string | null; label: string }[] }[] = [
  {
    id: "claude", label: "Claude Code",
    models: [
      { id: "claude-opus-5-6", label: "Opus 5.6" }, { id: "claude-opus-5-5", label: "Opus 5.5" },
      { id: "claude-sonnet-5-6", label: "Sonnet 5.6" }, { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Haiku 5.5" }, { id: null, label: "Claude Code default" },
    ],
  },
  // shortcut: ACP agents choose their own model; list theirs (session/set_model) when picking one matters
  { id: "codex", label: "Codex", models: [{ id: null, label: "Default" }] },
  { id: "gemini", label: "Gemini CLI", models: [{ id: null, label: "Default" }] },
  { id: "opencode", label: "OpenCode", models: [{ id: null, label: "Default" }] },
  { id: "openclaw", label: "OpenClaw", models: [{ id: null, label: "Default" }] },
  { id: "cline", label: "Cline", models: [{ id: null, label: "Default" }] },
  { id: "hermes", label: "Hermes Agent", models: [{ id: null, label: "Default" }] },
  { id: "codebuddy", label: "CodeBuddy", models: [{ id: null, label: "Default" }] },
  { id: "kimi", label: "Kimi Code", models: [{ id: null, label: "Default" }] },
  { id: "minimax", label: "MiniMax Code", models: [{ id: null, label: "Default" }] },
  { id: "pi", label: "Pi", models: [{ id: null, label: "Default" }] },
  { id: "grok", label: "Grok", models: [{ id: null, label: "Default" }] },
  { id: "cursor", label: "Cursor", models: [{ id: null, label: "Default" }] },
  { id: "deepseek", label: "DeepSeek", models: [{ id: null, label: "Default" }] },
  { id: "qoder", label: "Qoder", models: [{ id: null, label: "Default" }] },
  { id: "antigravity", label: "Google Antigravity", models: [{ id: null, label: "Default" }] },
  { id: "kiro", label: "Kiro CLI", models: [{ id: null, label: "Default" }] },
  { id: "zcode", label: "ZCode", models: [{ id: null, label: "Default" }] },
  { id: "trae", label: "TRAE CLI", models: [{ id: null, label: "Default" }] },
  { id: "commandcode", label: "Command Code", models: [{ id: null, label: "Default" }] },
];

export const agentOf = (id: AgentKind) => AGENTS.find((a) => a.id === id) ?? AGENTS[0]!;

export const MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "default", label: "Ask every time", hint: "Approve each edit and command" },
  { id: "plan", label: "Plan", hint: "Reads and plans first; nothing changes until you approve the plan" },
  { id: "acceptEdits", label: "Auto-edit", hint: "Edits run; commands still ask" },
  { id: "auto", label: "Auto", hint: "Safe actions run; risky ones ask" },
  { id: "bypassPermissions", label: "Allow all", hint: "Never asks. Trusted folders only" },
];

/** The modes as this agent really runs them. Agents other than Claude Code send no risk level and know no plan step
 *  (server agent/acp.ts): Auto allows whatever they ask, Plan asks each time. */
export const modesOf = (agent: AgentKind) => agent === "claude" ? MODES : MODES.map((m) =>
  m.id === "auto" ? { ...m, hint: "Never asks, the same as Allow all with this agent" }
    : m.id === "plan" ? { ...m, hint: "Asks each time; this agent has no plan step here" } : m);

export const EFFORTS: { id: Effort | null; label: string }[] = [
  { id: null, label: "Effort: default" }, { id: "low", label: "Low" }, { id: "medium", label: "Medium" },
  { id: "high", label: "High" }, { id: "xhigh", label: "Extra high" }, { id: "max", label: "Max" },
];
