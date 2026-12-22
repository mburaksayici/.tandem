// AI group suggestions: one call, "n: title" in, named groups of n out. Pure core; the agent call is injected.
import { tmpdir } from "node:os";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { GroupProposal } from "@shared/api";
import type { AgentKind, Feature } from "@shared/types";
import type { AgentSdk } from "../agent/sdk";
import { cleanEnv } from "../agent/sdk";

export interface Candidate { id: string; title: string }

// shortcut: newest 200 only, one prompt; batch it if panels outgrow that
export const MAX_CANDIDATES = 200;

const zOut = z.object({ groups: z.array(z.object({ name: z.string(), ids: z.array(z.number().int()) })) });

const schema = {
  type: "object",
  properties: { groups: { type: "array", items: { type: "object", properties: { name: { type: "string" }, ids: { type: "array", items: { type: "integer" } } }, required: ["name", "ids"], additionalProperties: false } } },
  required: ["groups"],
  additionalProperties: false,
};

/** Numbered 1..N so the model can't invent a real id and the prompt stays short. */
export function buildPrompt(cands: Candidate[], features: Pick<Feature, "name">[]): string {
  return [
    `Existing groups: ${features.length ? features.map((f) => JSON.stringify(f.name)).join(", ") : "(none)"}`,
    "Group these coding conversations by topic. Put one in an existing group if it fits (use the exact name). Create a new group only for 2 or more conversations. Leave unrelated ones out.",
    'Reply with JSON only: {"groups":[{"name":"...","ids":[1,2]}]}',
    ...cands.map((c, i) => `${i + 1}: ${c.title.replace(/\s+/g, " ").trim()}`),
  ].join("\n");
}

/** Model output to proposals. Drops unknown or repeated ids, and new groups with fewer than 2 members. */
export function toProposals(raw: unknown, cands: Candidate[], features: Pick<Feature, "id" | "name">[]): GroupProposal[] {
  const { groups } = zOut.parse(raw);
  const taken = new Set<number>();
  const byName = new Map(features.map((f) => [f.name.toLowerCase(), f]));
  const merged = new Map<string, GroupProposal>(); // a name the model repeats is one group
  for (const g of groups) {
    const name = g.name.trim().slice(0, 80);
    const ids = g.ids.filter((n) => n >= 1 && n <= cands.length && !taken.has(n));
    if (!name || !ids.length) continue;
    ids.forEach((n) => taken.add(n));
    const key = name.toLowerCase();
    const prev = merged.get(key);
    if (prev) prev.convIds.push(...ids.map((n) => cands[n - 1]!.id));
    else merged.set(key, { featureId: byName.get(key)?.id, name: byName.get(key)?.name ?? name, convIds: ids.map((n) => cands[n - 1]!.id) });
  }
  return [...merged.values()].filter((p) => p.featureId || p.convIds.length >= 2).map(({ featureId, ...p }) => (featureId ? { featureId, ...p } : p));
}

export async function suggestGroups(
  run: (prompt: string) => Promise<unknown>, cands: Candidate[], features: Pick<Feature, "id" | "name">[],
): Promise<GroupProposal[]> {
  if (!cands.length) return [];
  return toProposals(await run(buildPrompt(cands.slice(0, MAX_CANDIDATES), features)), cands, features);
}

/** The first {...} in free text; ACP agents have no structured output, so the schema is in the prompt. */
export function jsonIn(text: string): unknown {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("the agent did not reply with JSON");
  return JSON.parse(text.slice(a, b + 1));
}

/** One tool-less turn on the given agent. Claude gets json_schema output; ACP agents are asked for JSON and parsed. */
export const oneShot = (sdk: AgentSdk, kind: AgentKind) => async (prompt: string): Promise<unknown> => {
  const user: SDKUserMessage = { type: "user", message: { role: "user", content: prompt }, parent_tool_use_id: null, session_id: "" };
  const input = (async function* () { yield user; })();
  const options = kind === "claude"
    ? { tools: [], settingSources: [], maxTurns: 2, persistSession: false, cwd: tmpdir(), env: cleanEnv(), outputFormat: { type: "json_schema" as const, schema } }
    : { cwd: tmpdir(), permissionMode: "default" as const }; // no canUseTool: any tool request is denied
  let result: { subtype: string; structured_output?: unknown; result?: string } | undefined;
  for await (const m of sdk.query({ prompt: kind === "claude" ? prompt : input, options })) if (m.type === "result") result = m as typeof result;
  if (result?.subtype !== "success") throw new Error(`${kind} could not suggest groups`);
  return kind === "claude" ? result.structured_output : jsonIn(result.result ?? "");
};
