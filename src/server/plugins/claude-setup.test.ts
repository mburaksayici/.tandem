import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readClaudeSetup } from "./claude-setup";
import { installPlugin } from "./install";

const put = (path: string, content: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
};

/** A temp HOME shaped like a real Claude Code install. */
function fixture() {
  const home = mkdtempSync(join(tmpdir(), "tandem-plugins-"));
  const project = mkdtempSync(join(tmpdir(), "tandem-project-"));
  const installPath = join(home, ".claude/plugins/cache/tidy/tidy/1.2.0");
  put(join(home, ".claude/plugins/installed_plugins.json"), {
    version: 2,
    plugins: {
      "tidy@tidy": [{ scope: "user", installPath, version: "1.2.0", installedAt: "2026-01-01T00:00:00.000Z" }],
      "off@tidy": [{ scope: "user", installPath: join(home, "missing"), version: "0.1.0" }],
    },
  });
  put(join(installPath, ".claude-plugin/plugin.json"), { name: "tidy", version: "1.2.0", description: "Keeps code tidy." });
  put(join(installPath, "skills/tidy-up/SKILL.md"), "---\nname: tidy-up\n---\n");
  put(join(installPath, "agents/sweeper.md"), "# sweeper");
  put(join(home, ".claude/plugins/known_marketplaces.json"), {
    tidy: { source: { source: "github", repo: "someone/tidy" }, installLocation: "/x", lastUpdated: "2026-01-01T00:00:00.000Z" },
  });
  put(join(home, ".claude/settings.json"), { enabledPlugins: { "tidy@tidy": true, "off@tidy": false } });
  put(join(home, ".claude/skills/notes/SKILL.md"), "---\nname: notes\ndescription: >-\n  Take notes\n  quickly.\n---\nbody");
  put(join(project, ".claude/skills/lint/SKILL.md"), "---\nname: lint\ndescription: \"Lint it.\"\n---\n");
  put(join(home, ".claude.json"), { mcpServers: { db: { type: "stdio", command: "db-mcp", args: ["--token", "SECRET_ARG"], env: { API_KEY: "SECRET_ENV" } } } });
  put(join(project, ".mcp.json"), { mcpServers: { web: { type: "http", url: "https://mcp.example.com/x?key=SECRET_URL", headers: { Authorization: "SECRET_HDR" } } } });
  return { home, project };
}

const byId = (setup: ReturnType<typeof readClaudeSetup>, id: string) => setup.plugins.find((p) => p.id === id);

test("plugin is listed with manifest description, contents and enabled flag", () => {
  const setup = readClaudeSetup({ home: fixture().home, projectDirs: [] });
  expect(byId(setup, "tidy@tidy")).toMatchObject({ kind: "plugin", name: "tidy", marketplace: "tidy", version: "1.2.0", enabled: true, description: "Keeps code tidy. (1 skills, 1 agents)" });
  expect(byId(setup, "off@tidy")).toMatchObject({ enabled: false, description: "" });
  expect(setup.marketplaces).toEqual([{ name: "tidy", source: "someone/tidy" }]);
});

test("user and project skills come from SKILL.md frontmatter", () => {
  const { home, project } = fixture();
  const setup = readClaudeSetup({ home, projectDirs: [project, project] });
  expect(byId(setup, "skill:notes")).toMatchObject({ scope: "user", description: "Take notes quickly." });
  expect(setup.plugins.filter((p) => p.name === "lint")).toEqual([expect.objectContaining({ scope: "project", description: "Lint it." })]);
});

test("a symlinked user skill dir is listed", () => {
  const { home, project } = fixture();
  symlinkSync(join(project, ".claude/skills/lint"), join(home, ".claude/skills/linked"));
  expect(byId(readClaudeSetup({ home, projectDirs: [] }), "skill:lint")).toMatchObject({ scope: "user" });
});

test("mcp servers are listed without args, env, headers or url secrets", () => {
  const { home, project } = fixture();
  const setup = readClaudeSetup({ home, projectDirs: [project] });
  expect(byId(setup, "mcp:db")).toMatchObject({ kind: "mcp", scope: "user", description: "stdio db-mcp" });
  expect(setup.plugins.find((p) => p.name === "web")).toMatchObject({ scope: "project", description: "http mcp.example.com" });
  expect(JSON.stringify(setup)).not.toContain("SECRET");
});

test("corrupt JSON empties only that source", () => {
  const { home } = fixture();
  put(join(home, ".claude/plugins/installed_plugins.json"), "{ not json");
  put(join(home, ".claude.json"), { mcpServers: "wrong shape" });
  const setup = readClaudeSetup({ home, projectDirs: [] });
  expect(setup.plugins.map((p) => p.id)).toEqual(["skill:notes"]);
  expect(setup.marketplaces).toHaveLength(1);
});

test("empty home yields empty lists", () => {
  expect(readClaudeSetup({ home: mkdtempSync(join(tmpdir(), "tandem-empty-")), projectDirs: ["/nope"] })).toEqual({ plugins: [], marketplaces: [] });
});

test("install rejects ids that are not plugin@marketplace", async () => {
  await expect(installPlugin("--scope=project")).rejects.toMatchObject({ status: 400 });
  await expect(installPlugin("a@b; rm -rf ~")).rejects.toMatchObject({ status: 400 });
});
