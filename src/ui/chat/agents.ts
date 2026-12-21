import type { AgentKind, Effort, PermissionMode } from "@shared/types";

export const AGENTS: { id: AgentKind; label: string; models: { id: string | null; label: string }[] }[] = [
  {
    id: "claude", label: "Claude Code",
    models: [{ id: null, label: "Default" }, { id: "opus", label: "Opus" }, { id: "sonnet", label: "Sonnet" }, { id: "haiku", label: "Haiku" }],
  },
  // shortcut: ACP agents choose their own model; list theirs (session/set_model) when picking one matters
  { id: "codex", label: "Codex", models: [{ id: null, label: "Default" }] },
  { id: "gemini", label: "Gemini CLI", models: [{ id: null, label: "Default" }] },
  { id: "opencode", label: "OpenCode", models: [{ id: null, label: "Default" }] },
];

export const agentOf = (id: AgentKind) => AGENTS.find((a) => a.id === id) ?? AGENTS[0]!;

export const MODES: { id: PermissionMode; label: string; hint: string }[] = [
  { id: "default", label: "Ask every time", hint: "Approve each edit and command" },
  { id: "plan", label: "Plan", hint: "Reads and plans first; nothing changes until you approve the plan" },
  { id: "acceptEdits", label: "Auto-edit", hint: "Edits run; commands still ask" },
  { id: "auto", label: "Auto", hint: "Safe actions run; risky ones ask" },
  { id: "bypassPermissions", label: "Allow all", hint: "Never asks. Trusted folders only" },
];

export const EFFORTS: { id: Effort | null; label: string }[] = [
  { id: null, label: "Effort: default" }, { id: "low", label: "Low" }, { id: "medium", label: "Medium" },
  { id: "high", label: "High" }, { id: "xhigh", label: "Extra high" }, { id: "max", label: "Max" },
];
