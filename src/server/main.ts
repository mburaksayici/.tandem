// tandem server entry. Env: TANDEM_PORT (0 = random), TANDEM_TOKEN (random if unset), TANDEM_DATA_DIR (~/.tandem).
// Prints one line `TANDEM_READY {"port":N,"token":"..."}` once listening; the Tauri shell reads it.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { areas } from "./areas";
import type { ServerCtx } from "./ctx";
import { EVENTS_TOPIC, startServer, type Mount } from "./server";
import { createStt } from "./stt";
import { openDb } from "./store/db";
import { createVscode } from "./vscode";
import { migrateLegacyDataDir } from "./store/legacy";

// An app opened from Finder gets a bare PATH; take the login shell's so claude, git, bun and node resolve.
if (process.env.TANDEM_PACKAGED) {
  const shell = process.env.SHELL || "/bin/zsh";
  const out = Bun.spawnSync([shell, "-ilc", 'printf "__TANDEM_PATH__%s" "$PATH"'], { timeout: 5000 }).stdout.toString();
  const path = out.split("__TANDEM_PATH__")[1]?.trim();
  if (path) process.env.PATH = path;
  else console.error(`[main] could not read PATH from ${shell}; keeping ${process.env.PATH}`);
}

if (!process.env.TANDEM_DATA_DIR) migrateLegacyDataDir(homedir());
const dataDir = process.env.TANDEM_DATA_DIR || join(homedir(), ".tandem");
const token = process.env.TANDEM_TOKEN || Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
mkdirSync(dataDir, { recursive: true });

let server: Server<any> | undefined;
const ctx: ServerCtx = {
  db: openDb(join(dataDir, "tandem.db")),
  dataDir,
  emit: (event) => server?.publish(EVENTS_TOPIC, JSON.stringify(event)),
};
const vscode = createVscode(ctx);
/** Two mounts side by side: the first that answers a request owns it, and a socket goes back to the mount that upgraded it (`data.kind`). */
const combine = (a: Mount, b: Mount): Mount => {
  const of = (ws: ServerWebSocket<any>) => (ws.data.kind === "stt" ? b : a);
  return {
    fetch: async (req, server) => (await b.fetch(req, server)) ?? a.fetch(req, server),
    websocket: { open: (ws) => of(ws).websocket.open(ws), message: (ws, m) => of(ws).websocket.message(ws, m), close: (ws) => of(ws).websocket.close(ws) },
  };
};
server = startServer({ port: Number(process.env.TANDEM_PORT ?? 0), token, routes: [...areas.flatMap((area) => area(ctx)), ...vscode.routes], mount: combine(vscode.mount, createStt(token)) });
console.log(`TANDEM_READY ${JSON.stringify({ port: server.port, token })}`);
