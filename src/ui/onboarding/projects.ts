import type { AgentSession } from "@shared/types";
import { baseName } from "../lib/paths";

export interface Project { cwd: string; name: string; sessions: Pick<AgentSession, "agent" | "id">[]; updatedAt: number }

// throwaway folders (macOS and Linux temp, Windows %TEMP%): listed, never first
const SCRATCH = /^\/(private\/)?(tmp|var\/folders)\/|[\\/]AppData[\\/]Local[\\/]Temp[\\/]/i;

/** Sessions by the folder they ran in: the busiest real folders first (ties: most recent), scratch folders last. Each one is a panel to be. */
export function projectsOf(sessions: AgentSession[]): Project[] {
  const by = new Map<string, Project>();
  for (const s of sessions) {
    // shortcut: one project per exact cwd, so a repo and its subfolder are two; merge by git root if that gets noisy
    const p = by.get(s.cwd) ?? { cwd: s.cwd, name: baseName(s.cwd).slice(0, 80), sessions: [], updatedAt: 0 };
    by.set(s.cwd, p);
    p.sessions.push({ agent: s.agent, id: s.id });
    p.updatedAt = Math.max(p.updatedAt, s.updatedAt);
  }
  return [...by.values()].sort((a, b) => +SCRATCH.test(a.cwd) - +SCRATCH.test(b.cwd) || b.sessions.length - a.sessions.length || b.updatedAt - a.updatedAt);
}
