// Spike helpers: clean env, temp folders, sample saving. Throwaway.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export const MODEL = "haiku";

/** Env without a parent Claude Code session's vars (we run nested inside one while spiking). */
export function cleanEnv(): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => k === "CLAUDE_CODE_OAUTH_TOKEN" || !/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|CLAUDE_AGENT_SDK_VERSION$)/.test(k),
    ),
  );
}

export function tempFolder(name: string, files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `aide-spike-${name}-`)));
  for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
  return dir;
}

const HOME = homedir();
/** Strip the home path and anything token-shaped before a sample goes into git. */
export function redact(v: unknown): unknown {
  const s = JSON.stringify(v, null, 2)
    .replaceAll(HOME, "~")
    .replaceAll(HOME.replace(/[^a-zA-Z0-9]/g, "-"), "-HOME") // ~/.claude/projects/<encoded path> form
    .replace(/sk-ant-[\w-]+/g, "sk-ant-REDACTED")
    .replace(/"(api_?key|[\w]*token|oauth[\w]*|authorization)":\s*"[^"]*"/gi, '"$1": "REDACTED"');
  return JSON.parse(s);
}

export function save(name: string, data: unknown) {
  mkdirSync(join(import.meta.dir, "samples"), { recursive: true });
  writeFileSync(join(import.meta.dir, "samples", `${name}.json`), JSON.stringify(redact(data), null, 2) + "\n");
  console.log(`[saved] samples/${name}.json`);
}

/** One-line view of an SDK message for the console. */
export function brief(m: any): string {
  const t = m.subtype ? `${m.type}/${m.subtype}` : m.type;
  if (m.type === "assistant")
    return `${t} ${m.message.content
      .map((b: any) => (b.type === "text" ? `text:${JSON.stringify(b.text.slice(0, 80))}` : b.type === "tool_use" ? `tool_use:${b.name}` : b.type))
      .join(" ")}`;
  if (m.type === "user") return `${t} ${Array.isArray(m.message.content) ? m.message.content.map((b: any) => b.type).join(",") : "text"}`;
  if (m.type === "stream_event") return `${t} ${m.event.type}${m.event.delta?.type ? ":" + m.event.delta.type : ""}`;
  if (m.type === "result") return `${t} is_error=${m.is_error} cost=${m.total_cost_usd} dur=${m.duration_ms}`;
  return t;
}
