// AI group suggestions: one call, "n: title" in, named groups of n out. Pure core; the agent call is injected.
import { z } from "zod";
import type { GroupProposal } from "@shared/api";
import type { Feature } from "@shared/types";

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
export function buildPrompt(cands: Candidate[], features: Pick<Feature, "name">[], max: number): string {
  return [
    `Existing groups: ${features.length ? features.map((f) => JSON.stringify(f.name)).join(", ") : "(none)"}`,
    "Group these coding conversations by topic. Put one in an existing group if it fits (use the exact name). Create a new group only for 2 or more conversations. Leave unrelated ones out.",
    `Make at most ${max} groups in total.`,
    'Reply with JSON only: {"groups":[{"name":"...","ids":[1,2]}]}',
    ...cands.map((c, i) => `${i + 1}: ${c.title.replace(/\s+/g, " ").trim()}`),
  ].join("\n");
}

/** Model output to proposals. Drops unknown or repeated ids, new groups with fewer than 2 members, and all but the `max` biggest. */
export function toProposals(raw: unknown, cands: Candidate[], features: Pick<Feature, "id" | "name">[], max: number): GroupProposal[] {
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
  const all = [...merged.values()].filter((p) => p.featureId || p.convIds.length >= 2);
  const keep = new Set([...all].sort((a, b) => b.convIds.length - a.convIds.length).slice(0, max)); // the model may ignore the cap
  return all.filter((p) => keep.has(p)).map(({ featureId, ...p }) => (featureId ? { featureId, ...p } : p));
}

export async function suggestGroups(
  run: (prompt: string) => Promise<unknown>, cands: Candidate[], features: Pick<Feature, "id" | "name">[], max: number,
): Promise<GroupProposal[]> {
  if (!cands.length) return [];
  return toProposals(await run(buildPrompt(cands.slice(0, MAX_CANDIDATES), features, max)), cands, features, max);
}

/** The JSON schema of the answer, for the helper's `ask`. */
export const groupsSchema = schema;
