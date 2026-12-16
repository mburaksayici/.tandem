// Q4b: one query per user turn with `resume`, each turn in a separate OS process (= app restart).
// Also: a process SIGKILLed mid-turn, then resumed; and a resume from a different cwd.
// Run: bun spikes/agent/3-resume.ts
import { getSessionInfo, getSessionMessages, query, type Options } from "@anthropic-ai/claude-agent-sdk";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { brief, cleanEnv, MODEL, save, tempFolder } from "./lib";

const [mode, cwd, prompt, resume] = process.argv.slice(2);

if (mode === "child") {
  // one user turn in its own process; prints every message as a JSON line
  const options: Options = { model: MODEL, cwd, settingSources: [], env: cleanEnv(), ...(resume ? { resume } : {}) };
  const t0 = Date.now();
  for await (const m of query({ prompt: prompt!, options })) console.log(JSON.stringify({ at: Date.now() - t0, m }));
  process.exit(0);
}

async function turn(cwd: string, prompt: string, resume?: string, killAfterMs?: number) {
  const p = Bun.spawn(["bun", import.meta.path, "child", cwd, prompt, ...(resume ? [resume] : [])], { stdout: "pipe", stderr: "pipe" });
  if (killAfterMs) setTimeout(() => p.kill("SIGKILL"), killAfterMs);
  const out = await new Response(p.stdout).text();
  const err = await new Response(p.stderr).text();
  const code = await p.exited;
  const lines = out.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  for (const { at, m } of lines) console.log(`  +${at}ms ${brief(m)}`);
  if (err.trim()) console.log(`  stderr: ${err.trim().slice(0, 400)}`);
  console.log(`  exit=${code}`);
  return { code, lines, err: err.slice(0, 2000) };
}

const A = tempFolder("resume", {});
const other = tempFolder("other", {});
const runs: Record<string, unknown> = {};

console.log("turn 1 (new session)");
const r1 = await turn(A, "Remember the codeword PAPAYA. Reply only: OK");
runs.turn1 = r1;
const sid = r1.lines.find((l) => l.m.type === "result").m.session_id as string;

console.log(`turn 2 (resume ${sid} in a new process)`);
runs.turn2 = await turn(A, "What is the codeword? One word.", sid);

console.log("turn 3 (long turn, SIGKILL after 3.5s)");
runs.turn3killed = await turn(A, "Write the numbers 1 to 300 as English words, comma separated. No tools.", sid, 3500);

console.log("turn 4 (resume after the kill)");
runs.turn4 = await turn(A, "In one line: what were my last two requests, and did you finish the last one?", sid);

console.log("turn 5 (resume from a different cwd)");
runs.turn5otherCwd = await turn(other, "What is the codeword? One word.", sid);

// where the transcript lives: ~/.claude/projects/<cwd with non-alphanumerics as '-'>/<sid>.jsonl
const projects = join(homedir(), ".claude", "projects");
const dir = readdirSync(projects).find((d) => existsSync(join(projects, d, `${sid}.jsonl`)));
console.log(`transcript: ~/.claude/projects/${dir}/${sid}.jsonl  (cwd was ${A})`);
const info = await getSessionInfo(sid, { dir: A });
const history = await getSessionMessages(sid, { dir: A });
console.log(`getSessionInfo: ${JSON.stringify(info)}`);
console.log(`getSessionMessages: ${history.length} messages, types ${[...new Set(history.map((h) => h.type))]}`);
save("3-resume", { cwd: A, otherCwd: other, sessionId: sid, transcriptDir: dir, info, history, runs });
