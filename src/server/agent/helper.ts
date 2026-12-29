// The helper agent: the one tandem runs its own small jobs on (card titles, group suggestions, work log, app detection).
// The user picks it once (first-run guide or Settings); every job then works with Claude, Codex, Gemini or OpenCode alike.
import type { Database } from "bun:sqlite";
import { tmpdir } from "node:os";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { zHelper } from "@shared/api";
import type { AgentKind } from "@shared/types";
import { agentProvider } from "../providers";
import { route, type AreaRoutes } from "../route";
import { acpSdk } from "./acp";
import { cleanEnv, realSdk, withProvider, type AgentSdk } from "./sdk";

export const sdkOf = (kind: AgentKind): AgentSdk => (kind === "claude" ? realSdk : acpSdk(kind));

export const getHelper = (db: Database): AgentKind =>
  (db.query<{ value: string }, []>("SELECT value FROM settings WHERE key = 'helper_agent'").get()?.value as AgentKind | undefined) ?? "claude";

/** A one-shot job: a prompt, the JSON schema of the answer, an optional system prompt. `model: null` = the agent's default; Claude's default here is Haiku, it is cheap. */
export interface Job { prompt: string; schema: Record<string, unknown>; system?: string; model?: string | null; env?: Record<string, string | undefined> }
export type Ask = (job: Job) => Promise<unknown>;

/** The first {...} in free text; ACP agents have no structured output, so the schema is in the prompt. */
export function jsonIn(text: string): unknown {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("The agent's answer couldn't be read. Try again.");
  return JSON.parse(text.slice(a, b + 1));
}

/** One tool-less turn on `kind`; resolves to the JSON it answered (unvalidated: callers parse it). Throws if the turn fails. */
export async function ask(sdk: AgentSdk, kind: AgentKind, job: Job): Promise<unknown> {
  if (kind === "claude") {
    const options = {
      ...(job.model !== null && { model: job.model ?? "haiku" }), tools: [], settingSources: [], maxTurns: 2, // structured output may take a retry turn
      persistSession: false, cwd: tmpdir(), env: job.env ?? cleanEnv(), ...(job.system && { systemPrompt: job.system }),
      outputFormat: { type: "json_schema" as const, schema: job.schema },
    };
    let out: unknown;
    for await (const m of sdk.query({ prompt: job.prompt, options })) if (m.type === "result") out = m.subtype === "success" ? m.structured_output : undefined;
    if (out === undefined) throw new Error("The agent gave no answer. Try again.");
    return out;
  }
  const text = [job.system, job.prompt, `Reply with only one JSON object that matches this JSON schema, no prose:\n${JSON.stringify(job.schema)}`].filter(Boolean).join("\n\n");
  const user: SDKUserMessage = { type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, session_id: "" };
  // shortcut: ACP agents keep this turn in their own history (cwd = tmpdir, which the importer skips); no ACP flag turns that off
  const options = { cwd: tmpdir(), permissionMode: "default" as const, ...(job.model && { model: job.model }), ...(job.env && { env: job.env }) }; // no canUseTool: any tool request is denied
  let result: { subtype: string; result?: string } | undefined;
  for await (const m of sdk.query({ prompt: (async function* () { yield user; })(), options })) if (m.type === "result") result = m as typeof result;
  if (result?.subtype !== "success") throw new Error("The agent gave no answer. Try again.");
  return jsonIn(result.result ?? "");
}

/** `ask` on the helper agent, with the model provider bound to it. `sdkFor` lets the runtime and tests pass their own SDK. */
export const askHelper = (db: Database, sdkFor: (kind: AgentKind) => AgentSdk = sdkOf): Ask => async (job) => {
  const kind = getHelper(db);
  return ask(sdkFor(kind), kind, { ...job, env: job.env ?? withProvider(await agentProvider(db, kind)) });
};

export const helper: AreaRoutes = ({ db }) => [
  route("GET /api/helper", () => ({ agent: getHelper(db) })),
  route("POST /api/helper", ({ body }) => {
    db.query("INSERT INTO settings (key, value) VALUES ('helper_agent', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(body.agent);
    return { agent: body.agent };
  }, zHelper),
];
