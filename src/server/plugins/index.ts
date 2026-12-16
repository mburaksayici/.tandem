import { homedir } from "node:os";
import { zInstallPlugin } from "@shared/api";
import { route, type AreaRoutes } from "../route";
import { readClaudeSetup } from "./claude-setup";
import { installPlugin } from "./install";

export const plugins: AreaRoutes = (ctx) => [
  route("GET /api/plugins", () => {
    const rows = ctx.db.query<{ path: string }, []>("SELECT DISTINCT path FROM folders").all();
    return readClaudeSetup({ home: homedir(), projectDirs: rows.map((r) => r.path) });
  }),
  route("POST /api/plugins/install", ({ body }) => installPlugin(body.name), zInstallPlugin),
];
