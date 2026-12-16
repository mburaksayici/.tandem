// Pure helpers for the Plugins page.
import type { MarketplaceInfo, PluginInfo } from "@shared/types";

export const KINDS = [
  { kind: "plugin", title: "Plugins" },
  { kind: "skill", title: "Skills" },
  { kind: "mcp", title: "MCP servers" },
] as const;

/** Case-insensitive match on name, marketplace or description; enabled first, then by name. */
export function filterPlugins(plugins: PluginInfo[], q: string): PluginInfo[] {
  const needle = q.trim().toLowerCase();
  return plugins
    .filter((p) => !needle || [p.name, p.marketplace ?? "", p.description].some((s) => s.toLowerCase().includes(needle)))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
}

/** "name@market" completions for what's typed so far: the name part with each known marketplace. */
export function suggestions(typed: string, marketplaces: MarketplaceInfo[]): string[] {
  const [name, market = ""] = typed.trim().split("@");
  if (!name) return [];
  return marketplaces.filter((m) => m.name.startsWith(market)).map((m) => `${name}@${m.name}`);
}
