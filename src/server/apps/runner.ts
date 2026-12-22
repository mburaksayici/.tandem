// Runs internal apps: one process group per app (the user's own run command, started by the user),
// the last ~200 output lines in memory, readiness by polling the app's URL.
import type { Subprocess } from "bun";

const MAX_LINES = 200;
const KILL_GRACE_MS = 3000;

export interface RunnerEvents {
  onExit(id: string, code: number | null): void;
  onReady(id: string): void;
}

/** Any HTTP answer (even a 404 or 500) means the server is up. */
const isUp = (url: string) =>
  fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

/** Signal the whole group (pid = pgid, spawned detached) so the shell's children die too. */
function killGroup(proc: Subprocess, signal: NodeJS.Signals) {
  try {
    process.kill(-proc.pid, signal);
  } catch (err) {
    // already gone is fine; macOS says EPERM when only zombies are left in the group
    if (!["ESRCH", "EPERM"].includes((err as NodeJS.ErrnoException).code ?? "")) throw err;
  }
}

export function createRunner(events: RunnerEvents, opts = { readyTimeoutMs: 120_000, pollMs: 500 }) {
  const live = new Map<string, Subprocess>();
  const logs = new Map<string, string[]>();

  const append = (id: string, lines: string[]) => {
    const buf = logs.get(id) ?? [];
    buf.push(...lines);
    logs.set(id, buf.slice(-MAX_LINES));
  };

  async function pump(id: string, stream: ReadableStream<Uint8Array>) {
    const decoder = new TextDecoder();
    let partial = "";
    for await (const chunk of stream) {
      const parts = (partial + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
      partial = parts.pop()!;
      append(id, parts);
    }
    if (partial) append(id, [partial]);
  }

  async function waitReady(id: string, proc: Subprocess, url: string) {
    const deadline = Date.now() + opts.readyTimeoutMs;
    while (live.get(id) === proc && Date.now() < deadline) {
      if (await isUp(url)) {
        if (live.get(id) === proc) events.onReady(id);
        return;
      }
      await Bun.sleep(opts.pollMs);
    }
    if (live.get(id) === proc) append(id, [`[tandem] ${url} did not answer within ${opts.readyTimeoutMs / 1000}s`]);
  }

  return {
    isRunning: (id: string) => live.has(id),
    logs: (id: string) => logs.get(id) ?? [],

    /** Start `run` in `cwd` via a login shell; polls `readyUrl` if given. No-op if already running. */
    start(id: string, run: string, cwd: string, readyUrl: string | null) {
      if (live.has(id)) return;
      logs.set(id, [`$ ${run}`]);
      const proc = Bun.spawn(["/bin/sh", "-lc", run], { cwd, detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      live.set(id, proc);
      const output = Promise.all([
        pump(id, proc.stdout).catch((err) => append(id, [`[tandem] stdout: ${err}`])),
        pump(id, proc.stderr).catch((err) => append(id, [`[tandem] stderr: ${err}`])),
      ]);
      // after the output drains, so the exit line comes last
      void Promise.all([proc.exited, output]).then(([code]) => {
        if (live.get(id) !== proc) return;
        live.delete(id);
        append(id, [`[tandem] exited with ${proc.signalCode ?? code}`]);
        events.onExit(id, code);
      });
      if (readyUrl) void waitReady(id, proc, readyUrl);
    },

    /** SIGTERM the group, SIGKILL after a grace period; resolves once the shell has exited. */
    async stop(id: string) {
      const proc = live.get(id);
      if (!proc) return;
      killGroup(proc, "SIGTERM");
      const timer = setTimeout(() => killGroup(proc, "SIGKILL"), KILL_GRACE_MS);
      await proc.exited;
      clearTimeout(timer);
      killGroup(proc, "SIGKILL"); // stragglers that ignored SIGTERM after the shell left
    },

    /** On server exit: synchronous, best effort. */
    killAll() {
      for (const proc of live.values()) killGroup(proc, "SIGTERM");
    },
  };
}
