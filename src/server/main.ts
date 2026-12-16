// AIDE server entry. Env: AIDE_PORT (0 = random), AIDE_TOKEN (random if unset), AIDE_DATA_DIR (~/.aide).
// Prints one line `AIDE_READY {"port":N,"token":"..."}` once listening; the Tauri shell reads it.
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Server } from "bun";
import { areas } from "./areas";
import type { ServerCtx } from "./ctx";
import { EVENTS_TOPIC, startServer } from "./server";
import { openDb } from "./store/db";
import { createVscode } from "./vscode";

// An app opened from Finder gets a bare PATH; take the login shell's so claude, git, bun and node resolve.
if (process.env.AIDE_PACKAGED) {
  const shell = process.env.SHELL || "/bin/zsh";
  const out = Bun.spawnSync([shell, "-ilc", 'printf "__AIDE_PATH__%s" "$PATH"'], { timeout: 5000 }).stdout.toString();
  const path = out.split("__AIDE_PATH__")[1]?.trim();
  if (path) process.env.PATH = path;
  else console.error(`[main] could not read PATH from ${shell}; keeping ${process.env.PATH}`);
}

const dataDir = process.env.AIDE_DATA_DIR || join(homedir(), ".aide");
const token = process.env.AIDE_TOKEN || Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
mkdirSync(dataDir, { recursive: true });

let server: Server<any> | undefined;
const ctx: ServerCtx = {
  db: openDb(join(dataDir, "aide.db")),
  dataDir,
  emit: (event) => server?.publish(EVENTS_TOPIC, JSON.stringify(event)),
};
const vscode = createVscode(ctx);
server = startServer({ port: Number(process.env.AIDE_PORT ?? 0), token, routes: [...areas.flatMap((area) => area(ctx)), ...vscode.routes], mount: vscode.mount });
console.log(`AIDE_READY ${JSON.stringify({ port: server.port, token })}`);
