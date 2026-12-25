// AI group suggestions: one call, "n: title" in, named groups of n out. Pure core; the agent call is injected.
import { z } from "zod";
import type { GroupProposal } from "@shared/api";
import type { Feature } from "@shared/types";

export interface Candidate { id: string; title: string }

// shortcut: newest 1000 only, one prompt; older ones stay where they are. Batch it if panels outgrow that
export const MAX_CANDIDATES = 1000;

const zOut = z.object({ groups: z.array(z.object({ name: z.string(), ids: z.array(z.number().int()) })) });

const schema = {
  type: "object",
  properties: { groups: { type: "array", items: { type: "object", properties: { name: { type: "string" }, ids: { type: "array", items: { type: "integer" } } }, required: ["name", "ids"], additionalProperties: false } } },
  required: ["groups"],
  additionalProperties: false,
};

/** Numbered 1..N so the model can't invent a real id and the prompt stays short. `kept`: the groups that stay and can take more. */
export function buildPrompt(cands: Candidate[], kept: Pick<Feature, "name">[], count: number): string {
  return [
    ...(kept.length
      ? [`Existing groups: ${kept.map((f) => JSON.stringify(f.name)).join(", ")}`,
        `Sort these coding conversations by topic. One that fits an existing group goes there (use its exact name); sort the rest into at most ${count} new groups.`]
      : [`Sort these coding conversations by topic into exactly ${count} groups, no fewer and no more.`]),
    "Every conversation goes into one group; leave none out.",
    'Reply with JSON only: {"groups":[{"name":"...","ids":[1,2]}]}',
    ...cands.map((c, i) => `${i + 1}: ${c.title.replace(/\s+/g, " ").trim()}`),
  ].join("\n");
}

/** Model output to proposals. Drops unknown or repeated ids. Every conversation lands somewhere: those the model left out, and those in new groups
 *  past the `count` biggest, share one last group, "Other". */
export function toProposals(raw: unknown, cands: Candidate[], kept: Pick<Feature, "id" | "name">[], count: number): GroupProposal[] {
  const { groups } = zOut.parse(raw);
  const taken = new Set<number>();
  const byName = new Map(kept.map((f) => [f.name.toLowerCase(), f]));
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
  const all = [...merged.values()];
  const biggest = new Set(all.filter((p) => !p.featureId).sort((a, b) => b.convIds.length - a.convIds.length).slice(0, count)); // the model may make too many
  const out = all.filter((p) => p.featureId || biggest.has(p)).map(({ featureId, ...p }) => (featureId ? { featureId, ...p } : p));
  const placed = new Set(out.flatMap((p) => p.convIds));
  const left = cands.filter((c) => !placed.has(c.id)).map((c) => c.id);
  const other = out.find((p) => p.name.toLowerCase() === "other");
  if (left.length && other) other.convIds.push(...left);
  else if (left.length) out.push({ name: "Other", convIds: left });
  return out;
}

export async function suggestGroups(
  run: (prompt: string) => Promise<unknown>, cands: Candidate[], kept: Pick<Feature, "id" | "name">[], count: number,
): Promise<GroupProposal[]> {
  if (!cands.length) return [];
  return toProposals(await run(buildPrompt(cands, kept, count)), cands, kept, count);
}

/** The JSON schema of the answer, for the helper's `ask`. */
export const groupsSchema = schema;
