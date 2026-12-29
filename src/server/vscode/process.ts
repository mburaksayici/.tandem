// The VS Code server (VSCodium reh-web) as a child process on a unix socket. See spikes/vscode/README.md.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { HttpError } from "../route";

const VERSION = "1.143.17232";
// Pinned, not read from the release's .sha256 file: a swapped asset would come with a matching swapped checksum.
const SHA256: Record<string, string> = {
  "darwin-arm64": "2a33e8d5c39cad9a1f6c81a56c908367a60738f08ff72304ff42b62652c41b01",
  "darwin-x64": "414a4d2ec2abd60d9a2704d0dd205c256e13ece2f162a3889b914e4a92fb2184",
  "linux-x64": "0d1e00fa4e3564617aba798a88395d9a5fb507d771d711e0454bb1065a030f7c",
  "linux-arm64": "5ad0ccbda2010e99dbb8306fbabfcfd91c80a56ad579ad7903f6635b95d0615f",
  "win32-x64": "391348e8fcecce9a6a14907d9663d5d0a67726abb2a001a71aaabe2616613489",
}; // no win32-arm64: VSCodium ships none, and tandem's Windows build is x64 (it runs emulated on ARM)
const ROOT = process.env.TANDEM_VSCODE_ROOT || join(homedir(), ".tandem/vscode", VERSION);
const MAIN = join(ROOT, "out/server-main.js");

/** Download a tarball, check its sha256, unpack it, and move it to `root` in one rename, so a half-done install never looks done. */
export async function install(url: string, sha256: string, root: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const tgz = new Uint8Array(await res.arrayBuffer());
  if (new Bun.CryptoHasher("sha256").update(tgz).digest("hex") !== sha256) throw new Error("download did not match its checksum");
  const tmp = `${root}.partial`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  await Bun.write(join(tmp, ".download.tar.gz"), tgz);
  const tar = await Bun.$`tar -xzf .download.tar.gz`.cwd(tmp).quiet().nothrow();
  if (tar.exitCode !== 0) throw new Error(`could not unpack: ${tar.stderr.toString().trim()}`);
  rmSync(join(tmp, ".download.tar.gz"));
  rmSync(root, { recursive: true, force: true });
  mkdirSync(dirname(root), { recursive: true });
  renameSync(tmp, root);
}

let installing = false;
let failure: HttpError | null = null;
/** True once the server is on disk; otherwise starts the download (once) and returns false. A failed download is thrown
 *  to the next caller, once, so the UI can show it; the call after that tries again. */
export function ensureInstalled(): boolean {
  if (existsSync(MAIN)) return true;
  if (failure) { const f = failure; failure = null; throw f; }
  if (installing) return false;
  const key = `${process.platform}-${process.arch}`;
  const sha = SHA256[key];
  if (!sha) throw new HttpError(501, `VS Code doesn't run inside tandem on this computer yet (${key}). Diff still works.`);
  const file = `vscodium-reh-web-${key}-${VERSION}.tar.gz`;
  installing = true;
  install(`https://github.com/VSCodium/vscodium/releases/download/${VERSION}/${file}`, sha, ROOT)
    .then(() => console.log(`[vscode] installed ${VERSION} at ${ROOT}`), (err: Error) => { failure = new HttpError(502, `Could not set up VS Code: ${err.message}`); console.error("[vscode]", failure.message); })
    .finally(() => { installing = false; });
  return false;
}
// packaged: shipped as a Tauri resource (TANDEM_RESOURCES); dev: the source tree
const EXTENSION = process.env.TANDEM_RESOURCES
  ? join(process.env.TANDEM_RESOURCES, "vscode-extension")
  : join(import.meta.dir, "../../../vscode-extension");

/** `origin` is a 127.0.0.1 port; every request to it must carry `token` (see `withToken`). */
export interface VscodeProcess { proc: Bun.Subprocess; origin: string; token: string }

/** Headers for a request to the server: the connection token rides in its cookie, first so it wins over a browser's. */
export function withToken(headers: HeadersInit | undefined, token: string) {
  const h = new Headers(headers);
  h.set("cookie", [`vscode-tkn=${token}`, h.get("cookie")].filter(Boolean).join("; "));
  return h;
}

/** The command line of a running process, or "" if it is gone. */
function commandLine(pid: number) {
  const cmd = process.platform === "win32"
    ? ["powershell", "-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`]
    : ["ps", "-o", "command=", "-p", String(pid)];
  return Bun.spawnSync(cmd).stdout.toString();
}

/** Kill a server a crashed or hot-reloaded tandem left behind (its pid file names it; the command line confirms it). */
function killStale(pidFile: string, tokenFile: string) {
  const pid = Number(existsSync(pidFile) ? readFileSync(pidFile, "utf8") : NaN);
  if (!pid) return;
  const cmd = commandLine(pid);
  if (cmd.includes("server-main.js") && cmd.includes(tokenFile)) process.kill(pid);
}

/** A free 127.0.0.1 port. shortcut: another process could take it before VS Code binds; it then fails to start and the tab offers Retry. */
function freePort() {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);
  return port;
}

/** Start the server and wait until it answers. Dies with tandem: killed on exit, and a watchdog covers SIGKILL. */
export async function startVscode(opts: { dataDir: string; basePath: string; env: Record<string, string> }): Promise<VscodeProcess> {
  if (!existsSync(MAIN)) throw new HttpError(503, "VS Code is still being set up. Try again in a minute.");
  const dir = join(opts.dataDir, "vscode");
  const run = join(opts.dataDir, "run");
  mkdirSync(run, { recursive: true, mode: 0o700 });
  // A TCP port any local process can reach, so a token guards it (the same on every OS). It goes in a file, not argv:
  // other users can read command lines.
  const tokenFile = join(run, "vscode.token");
  const pidFile = join(run, "vscode.pid");
  killStale(pidFile, tokenFile);
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
  writeFileSync(tokenFile, token, { mode: 0o600 });
  cpSync(EXTENSION, join(dir, "extensions/tandem.tandem-bridge-0.1.0"), { recursive: true, force: true });
  const port = freePort();
  const origin = `http://127.0.0.1:${port}`;

  // Drop VSCODE_* vars inherited from whatever launched us, else the server attaches to that editor's IPC.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.toUpperCase().startsWith("VSCODE_"))), ...opts.env };
  const watchdog = `const p=${process.pid};setInterval(()=>{try{process.kill(p,0)}catch{process.exit(0)}},2000).unref()`;
  const t0 = performance.now();
  // Spawn its node directly: bin/codium-server is a shell wrapper without exec, so killing it orphans the server.
  const proc = Bun.spawn([
    join(ROOT, process.platform === "win32" ? "node.exe" : "node"), "--import", `data:text/javascript,${encodeURIComponent(watchdog)}`, MAIN,
    "--host", "127.0.0.1", "--port", String(port), "--connection-token-file", tokenFile, "--server-base-path", opts.basePath,
    "--disable-workspace-trust", // the agent already edits these folders; trust prompts add nothing
    "--reconnection-grace-time", "10800", // 3 h: a window that drops (sleep, reload) gets its extension host and tsservers back warm
    "--accept-server-license-terms", "--telemetry-level", "off",
    "--user-data-dir", join(dir, "data"), "--extensions-dir", join(dir, "extensions"),
  ], { env, stdin: "ignore", stdout: Bun.file(join(dir, "server.log")), stderr: "inherit" });
  writeFileSync(pidFile, String(proc.pid));
  process.once("exit", () => proc.kill());

  for (;;) {
    const ok = await fetch(`${origin}${opts.basePath}/version`, { headers: withToken(undefined, token) }).then((r) => r.ok, () => false);
    if (ok) break;
    if (proc.exitCode !== null || performance.now() - t0 > 20_000) {
      proc.kill();
      throw new Error(`[vscode] server did not start (exit ${proc.exitCode}), see ${join(dir, "server.log")}`);
    }
    await Bun.sleep(50);
  }
  console.log(`[vscode] server ready in ${Math.round(performance.now() - t0)} ms (pid ${proc.pid})`);
  return { proc, origin, token };
}
