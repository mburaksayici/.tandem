import { homedir } from "node:os";
import { join } from "node:path";
import { zInstallPlugin } from "@shared/api";
import { HttpError } from "../route";

const TIMEOUT_MS = 120_000;

/** Install `<plugin>@<marketplace>` with the real Claude Code CLI (user scope). */
export async function installPlugin(name: string): Promise<{ ok: true; output: string }> {
  if (!zInstallPlugin.safeParse({ name }).success) throw new HttpError(400, `“${name}” is not a plugin name. Use name@marketplace.`);
  // A GUI-launched sidecar may lack ~/.local/bin (the native installer's location) on PATH.
  const claude = Bun.which("claude") ?? join(homedir(), ".local", "bin", "claude");
  let proc;
  try {
    // No -y: a marketplace-declared install command must be confirmed by a person, so the CLI refuses it here.
    proc = Bun.spawn([claude, "plugin", "install", name], { stdin: "ignore", stdout: "pipe", stderr: "pipe", timeout: TIMEOUT_MS });
  } catch (err) {
    throw new HttpError(500, `Can't find Claude Code. Install it, then try again. (${err})`);
  }
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const output = (stdout + stderr).trim();
  if (proc.signalCode) throw new HttpError(500, `Installing ${name} took too long and was stopped. Try again.\n${output}`);
  if (code !== 0) throw new HttpError(500, `Claude Code couldn't install ${name}:\n${output || `exit ${code}`}`);
  return { ok: true, output };
}
