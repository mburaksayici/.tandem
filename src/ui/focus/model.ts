import type { Conversation } from "@shared/types";

/** Which conversations Focus draws from: every project, one panel, or one lassoed group. */
export type Scope = "all" | `panel:${string}` | `feature:${string}`;

export const MAX_PANES = 5;

const inScope = (c: Conversation, scope: Scope) =>
  scope === "all" || (scope.startsWith("panel:") ? c.panelId === scope.slice(6) : c.featureId === scope.slice(8));

/**
 * The panes to show: the `max` most recent in scope that the user has not hidden, laid out oldest-first
 * so a pane keeps its place while others come and go. `rank` is when each was last active (an alert bumps it).
 */
export function pickPanes(convs: Conversation[], o: { scope: Scope; rank: Record<string, number>; hidden: Set<string>; max: number }) {
  const at = (c: Conversation) => o.rank[c.id] ?? c.updatedAt;
  return convs
    .filter((c) => inScope(c, o.scope) && !o.hidden.has(c.id))
    .sort((a, b) => at(b) - at(a))
    .slice(0, o.max)
    .sort((a, b) => a.createdAt - b.createdAt);
}
