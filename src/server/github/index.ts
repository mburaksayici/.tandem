import { zSetGitHubToken } from "@shared/api";
import { route, type AreaRoutes } from "../route";
import { createGitHubPoller } from "./poller";
import { readToken, saveToken } from "./token";

export const github: AreaRoutes = (ctx) => {
  const poller = createGitHubPoller({ db: ctx.db, emit: ctx.emit, readToken });
  poller.start(); // shortcut: runs for the server's lifetime, no stop on shutdown; the process exit ends it
  return [
    route("GET /api/github", () => poller.statuses()),
    route("POST /api/github/token", async ({ body }) => {
      await saveToken(body.token);
      poller.setToken(body.token).catch((err) => console.error(`[github] poll after token failed: ${err}`));
      return { ok: true as const };
    }, zSetGitHubToken),
  ];
};
