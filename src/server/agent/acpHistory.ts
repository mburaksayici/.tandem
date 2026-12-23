// Any ACP agent's own history, asked over ACP itself (the way works for agents whose files tandem can't read):
// `session/list` enumerates sessions when the agent advertises `sessionCapabilities.list`, `session/load` replays one
// as `session/update` notifications. Read-only: tandem sends no prompt, so nothing is added to the agent's history.
import { homedir } from "node:os";
import type { AgentKind } from "@shared/types";
import { agentBin, LAUNCH } from "./acp";
import type { Transcript } from "./import";
import { cleanEnv } from "./sdk";
import { collector, type Found, type Source } from "./sources";

type Json = any; // wire JSON, checked by use below
type Kind = Exclude<AgentKind, "claude">;

/** One short-lived ACP connection: requests with a timeout, notifications to `onUpdate`, every agent request refused. */
function connect(kind: Kind, cwd: string, onUpdate: (u: Json) => void = () => {}) {
  const bin = agentBin(kind);
  if (!bin) return null;
  const launch = LAUNCH[kind];
  const proc = Bun.spawn({ cmd: [bin, ...launch.cmd.slice(1)], cwd, env: { ...cleanEnv(), ...launch.env } as Record<string, string>, stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  let next = 1;
  const waiting = new Map<number, { ok: (v: Json) => void; fail: (e: Error) => void }>();
  const write = (o: object) => { proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n"); proc.stdin.flush(); };
  void (async () => {
    const dec = new TextDecoder();
    let buf = "";
    for await (const c of proc.stdout) {
      buf += dec.decode(c, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        let m: Json;
        try { m = JSON.parse(line); } catch { continue; } // logs some agents print on stdout
        if (m.method && m.id !== undefined) write({ id: m.id, error: { code: -32601, message: "tandem is only reading history" } }); // fs, permissions: no
        else if (m.method === "session/update") onUpdate(m.params?.update ?? {});
        else if (m.id !== undefined && waiting.has(m.id)) {
          const w = waiting.get(m.id)!;
          waiting.delete(m.id);
          if (m.error) w.fail(new Error(`${kind}: ${m.error.message ?? JSON.stringify(m.error)}`)); else w.ok(m.result ?? {});
        }
      }
    }
    for (const w of waiting.values()) w.fail(new Error(`${kind} exited`));
  })();
  const request = (method: string, params: object, ms = 20_000) => new Promise<Json>((ok, fail) => {
    const id = next++;
    const timer = setTimeout(() => { waiting.delete(id); fail(new Error(`${kind}: ${method} timed out`)); }, ms);
    waiting.set(id, { ok: (v) => { clearTimeout(timer); ok(v); }, fail: (e) => { clearTimeout(timer); fail(e); } });
    write({ id, method, params });
  });
  const init = () => request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } } });
  return { request, init, close: () => proc.kill() };
}

/** Every session the agent lists. Some agents list all their sessions, others only one folder's (`cwd`), so it asks once
 *  without a folder and once per `known` folder. [] if it is not installed or does not both list and load sessions. */
export async function acpList(kind: Kind, known: string[] = []): Promise<Omit<Found, "messages">[]> {
  const c = connect(kind, homedir());
  if (!c) return [];
  try {
    const caps = (await c.init()).agentCapabilities ?? {};
    if (!caps.sessionCapabilities?.list || !caps.loadSession) return []; // listing without loading would import cards that can't show or continue
    const out = new Map<string, Omit<Found, "messages">>();
    // shortcut: 50 folders and 20 pages each at most; plenty for a first import
    for (const cwd of [undefined, ...known.slice(0, 50)]) {
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await c.request("session/list", { ...(cwd && { cwd }), ...(cursor && { cursor }) }).catch((e) => { console.error(`[import ${kind}] session/list failed:`, e); return {}; });
        for (const s of r.sessions ?? []) {
          if (typeof s.sessionId !== "string" || typeof s.cwd !== "string") continue;
          out.set(s.sessionId, { agent: kind, id: s.sessionId, cwd: s.cwd, title: String(s.title ?? "").trim().slice(0, 60) || `${kind} session`, updatedAt: Date.parse(s.updatedAt ?? "") || 0 });
        }
        cursor = r.nextCursor;
        if (!cursor) break;
      }
    }
    return [...out.values()];
  } finally { c.close(); }
}

/** Pure: ACP history updates (as `session/load` replays them) -> tandem messages. Consecutive chunks of one speaker join into one message. */
export function fromUpdates(updates: Json[]): Transcript["messages"] {
  const c = collector();
  let user = "", agent = "";
  const flush = () => { if (user) c.prompt(user); if (agent) c.say(agent); user = agent = ""; };
  const text = (x: Json) => (x?.type === "text" ? String(x.text ?? "") : "");
  const body = (u: Json) => (Array.isArray(u.content) ? u.content : []).map((x: Json) => (x.type === "content" ? text(x.content) : x.type === "diff" ? `diff ${x.path}` : "")).filter(Boolean).join("\n")
    || (u.rawOutput === undefined ? "" : typeof u.rawOutput === "string" ? u.rawOutput : JSON.stringify(u.rawOutput));
  const done = new Set<string>();
  for (const u of updates) {
    if (u.sessionUpdate === "user_message_chunk") { if (agent) flush(); user += text(u.content); continue; }
    if (u.sessionUpdate === "agent_message_chunk") { if (user) flush(); agent += text(u.content); continue; }
    if (u.sessionUpdate !== "tool_call" && u.sessionUpdate !== "tool_call_update") continue; // thoughts, plans, modes: not history
    flush();
    if (u.sessionUpdate === "tool_call") c.tool(u.toolCallId, u.kind ?? "tool", { ...(u.rawInput && typeof u.rawInput === "object" ? u.rawInput : {}), description: u.title });
    if ((u.status === "completed" || u.status === "failed") && !done.has(u.toolCallId)) { done.add(u.toolCallId); c.result(u.toolCallId, body(u), u.status === "failed"); }
  }
  flush();
  return c.messages;
}

/** One session's history, replayed by the agent. null if it can't load sessions. */
export async function acpLoad(kind: Kind, id: string, cwd: string): Promise<Transcript["messages"] | null> {
  const updates: Json[] = [];
  const c = connect(kind, homedir(), (u) => updates.push(u)); // the session's folder goes in the request; starting there would need its permissions (macOS guards ~/Downloads, ~/Documents)
  if (!c) return null;
  try {
    if (!(await c.init()).agentCapabilities?.loadSession) return null;
    await c.request("session/load", { sessionId: id, cwd, mcpServers: [] }, 60_000);
    await Bun.sleep(200); // updates sent just before the reply are still in the pipe
    return fromUpdates(updates);
  } finally { c.close(); }
}

/** A Source for an agent tandem reads only over ACP. The listing remembers each session's folder, which loading needs. */
export function acpSource(kind: Kind): Source {
  const cwdOf = new Map<string, Omit<Found, "messages">>();
  return {
    async list(known) { const all = await acpList(kind, known); all.forEach((s) => cwdOf.set(s.id, s)); return all; },
    async read(id) {
      const s = cwdOf.get(id) ?? (await this.list(), cwdOf.get(id));
      if (!s) return null;
      const messages = await acpLoad(kind, id, s.cwd);
      return messages ? { ...s, messages } : null;
    },
  };
}
