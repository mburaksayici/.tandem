import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z, type ZodType } from "zod";
import type { MarketplaceInfo, PluginInfo } from "@shared/types";

// Shapes of the Claude Code files we read (only the fields we use).
const zInstalled = z.object({
  plugins: z.record(z.string(), z.array(z.object({ scope: z.string().optional(), installPath: z.string(), version: z.string().optional() }))),
});
const zMarketplaces = z.record(z.string(), z.object({
  source: z.object({ source: z.string(), repo: z.string().optional(), url: z.string().optional(), path: z.string().optional() }),
}));
const zSettings = z.object({ enabledPlugins: z.record(z.string(), z.boolean()).optional() });
const zManifest = z.object({ description: z.string().optional() });
const zMcp = z.object({
  mcpServers: z.record(z.string(), z.object({ command: z.string().optional(), url: z.string().optional(), type: z.string().optional() })).optional(),
});
const zFrontmatter = z.object({ name: z.string().optional(), description: z.string().optional() });

/** Read and validate a JSON file. Missing → null quietly; corrupt or wrong shape → null with a warning. */
function readJson<T>(path: string, schema: ZodType<T>): T | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
    if (parsed.success) return parsed.data;
    console.warn(`[plugins] unexpected shape in ${path}: ${parsed.error.message}`);
  } catch (err) {
    console.warn(`[plugins] cannot read ${path}: ${err}`);
  }
  return null;
}

const listDir = (dir: string) => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []);

function readSkill(file: string): { name?: string; description?: string } {
  try {
    const fm = readFileSync(file, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
    const parsed = zFrontmatter.safeParse(fm ? Bun.YAML.parse(fm) : {});
    if (parsed.success) return parsed.data;
    console.warn(`[plugins] bad frontmatter in ${file}: ${parsed.error.message}`);
  } catch (err) {
    console.warn(`[plugins] cannot read ${file}: ${err}`);
  }
  return {};
}

function readSkills(skillsDir: string, scope: PluginInfo["scope"], idSuffix: string): PluginInfo[] {
  return listDir(skillsDir)
    .filter((e) => existsSync(join(skillsDir, e.name, "SKILL.md"))) // skill dirs are often symlinks
    .map((e) => {
      const path = join(skillsDir, e.name, "SKILL.md");
      const fm = readSkill(path);
      const name = fm.name ?? e.name;
      return { id: `skill:${name}${idSuffix}`, kind: "skill", name, marketplace: null, version: null, scope, enabled: true, description: fm.description ?? "", path };
    });
}

/** "6 skills, 3 agents" for a plugin install dir. */
function contents(dir: string): string {
  const skills = listDir(join(dir, "skills")).filter((e) => existsSync(join(dir, "skills", e.name, "SKILL.md"))).length;
  const md = (sub: string) => listDir(join(dir, sub)).filter((e) => e.isFile() && e.name.endsWith(".md")).length;
  const parts: [number, string][] = [[skills, "skills"], [md("commands"), "commands"], [md("agents"), "agents"]];
  return parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(", ");
}

function readMcp(file: string, scope: PluginInfo["scope"], idSuffix: string): PluginInfo[] {
  const servers = readJson(file, zMcp)?.mcpServers ?? {};
  // Never expose args, env, headers or full URLs: they can carry secrets.
  return Object.entries(servers).map(([name, s]) => {
    let target = s.command ?? "";
    if (!target && s.url) target = URL.canParse(s.url) ? new URL(s.url).host : "";
    return { id: `mcp:${name}${idSuffix}`, kind: "mcp", name, marketplace: null, version: null, scope, enabled: true, description: [s.type, target].filter(Boolean).join(" "), path: file };
  });
}

/** Inspect Claude Code's real on-disk setup. Read-only; a broken source yields an empty list, never a throw. */
export function readClaudeSetup({ home, projectDirs }: { home: string; projectDirs: string[] }): { plugins: PluginInfo[]; marketplaces: MarketplaceInfo[] } {
  const claudeDir = join(home, ".claude");
  const enabled = readJson(join(claudeDir, "settings.json"), zSettings)?.enabledPlugins ?? {};
  const installed = readJson(join(claudeDir, "plugins", "installed_plugins.json"), zInstalled)?.plugins ?? {};

  // shortcut: one entry per plugin id (the first) and only user settings.json decides `enabled`; read project settings when project-scoped plugins matter.
  const plugins: PluginInfo[] = Object.entries(installed).flatMap(([id, entries]) => {
    const entry = entries[0];
    if (!entry) return [];
    const at = id.lastIndexOf("@");
    const manifest = readJson(join(entry.installPath, ".claude-plugin", "plugin.json"), zManifest);
    const inside = contents(entry.installPath);
    return [{
      id, kind: "plugin", name: at > 0 ? id.slice(0, at) : id, marketplace: at > 0 ? id.slice(at + 1) : null,
      version: entry.version ?? null, scope: entry.scope === "user" ? "user" : "project", enabled: enabled[id] === true,
      description: [manifest?.description ?? "", inside && `(${inside})`].filter(Boolean).join(" "), path: entry.installPath,
    }];
  });

  const marketplaces = Object.entries(readJson(join(claudeDir, "plugins", "known_marketplaces.json"), zMarketplaces) ?? {})
    .map(([name, m]) => ({ name, source: m.source.repo ?? m.source.url ?? m.source.path ?? m.source.source }));

  const projects = [...new Set(projectDirs)].flatMap((dir) => [
    ...readSkills(join(dir, ".claude", "skills"), "project", `@${dir}`),
    ...readMcp(join(dir, ".mcp.json"), "project", `@${dir}`),
  ]);

  return {
    plugins: [...plugins, ...readSkills(join(claudeDir, "skills"), "user", ""), ...readMcp(join(home, ".claude.json"), "user", ""), ...projects],
    marketplaces,
  };
}
