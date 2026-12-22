// The VS Code server (VSCodium reh-web) as a child process on a unix socket. See spikes/vscode/README.md.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { HttpError } from "../route";

// shortcut: the server is installed by hand (spikes/vscode/README.md has the URL); download + sha256 check on first use before shipping
const ROOT = process.env.TANDEM_VSCODE_ROOT || join(homedir(), ".tandem/vscode/1.143.17232");
// packaged: shipped as a Tauri resource (TANDEM_RESOURCES); dev: the source tree
const EXTENSION = process.env.TANDEM_RESOURCES
  ? join(process.env.TANDEM_RESOURCES, "vscode-extension")
  : join(import.meta.dir, "../../../vscode-extension");

export interface VscodeProcess { proc: Bun.Subprocess; socket: string }

/** Kill a server a crashed or hot-reloaded tandem left behind (its pid file names it; the command line confirms it). */
function killStale(pidFile: string, socket: string) {
  const pid = Number(existsSync(pidFile) ? readFileSync(pidFile, "utf8") : NaN);
  if (!pid) return;
  const cmd = Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)]).stdout.toString();
  if (cmd.includes("server-main.js") && cmd.includes(socket)) process.kill(pid, "SIGTERM");
}

/** Start the server and wait until it answers. Dies with tandem: killed on exit, and a watchdog covers SIGKILL. */
export async function startVscode(opts: { dataDir: string; basePath: string; env: Record<string, string> }): Promise<VscodeProcess> {
  const main = join(ROOT, "out/server-main.js");
  if (!existsSync(main)) throw new HttpError(503, `VS Code server is not installed at ${ROOT} (see spikes/vscode/README.md)`);
  const dir = join(opts.dataDir, "vscode");
  const run = join(opts.dataDir, "run");
  mkdirSync(run, { recursive: true, mode: 0o700 }); // only we may reach the socket: it has no connection token
  const socket = join(run, "vscode.sock");
  const pidFile = join(run, "vscode.pid");
  killStale(pidFile, socket);
  rmSync(socket, { force: true }); // a killed server leaves its socket file, and listen() then fails with EADDRINUSE
  cpSync(EXTENSION, join(dir, "extensions/tandem.tandem-bridge-0.1.0"), { recursive: true, force: true });

  // Drop VSCODE_* vars inherited from whatever launched us, else the server attaches to that editor's IPC.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VSCODE_"))), ...opts.env };
  const watchdog = `const p=${process.pid};setInterval(()=>{try{process.kill(p,0)}catch{process.exit(0)}},2000).unref()`;
  const t0 = performance.now();
  // Spawn its node directly: bin/codium-server is a bash wrapper without exec, so killing it orphans the server.
  const proc = Bun.spawn([
    join(ROOT, "node"), "--import", `data:text/javascript,${encodeURIComponent(watchdog)}`, main,
    "--socket-path", socket, "--without-connection-token", "--server-base-path", opts.basePath,
    "--disable-workspace-trust", // the agent already edits these folders; trust prompts add nothing
    "--reconnection-grace-time", "10800", // 3 h: a window that drops (sleep, reload) gets its extension host and tsservers back warm
    "--accept-server-license-terms", "--telemetry-level", "off",
    "--user-data-dir", join(dir, "data"), "--extensions-dir", join(dir, "extensions"),
  ], { env, stdin: "ignore", stdout: Bun.file(join(dir, "server.log")), stderr: "inherit" });
  writeFileSync(pidFile, String(proc.pid));
  process.once("exit", () => proc.kill());

  for (;;) {
    const ok = await fetch(`http://localhost${opts.basePath}/version`, { unix: socket } as RequestInit).then((r) => r.ok, () => false);
    if (ok) break;
    if (proc.exitCode !== null || performance.now() - t0 > 20_000) {
      proc.kill();
      throw new Error(`[vscode] server did not start (exit ${proc.exitCode}), see ${join(dir, "server.log")}`);
    }
    await Bun.sleep(50);
  }
  console.log(`[vscode] server ready in ${Math.round(performance.now() - t0)} ms (pid ${proc.pid})`);
  return { proc, socket };
}
