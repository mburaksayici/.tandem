// Non-Claude agents (codex, gemini, opencode) over ACP: a subprocess speaking JSON-RPC (one JSON object per line) on stdio.
// Hand-rolled subset instead of @agentclientprotocol/sdk (its v2 builder API is bigger than what we use).
// Output is mapped to the Claude SDK message shapes map.ts / runtime.ts already consume.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import type { PermissionMode } from "@shared/types";
import { type AgentSdk, browserMcpServers, cleanEnv } from "./sdk";

type Kind = "codex" | "gemini" | "opencode";
// launch commands per agent; codex has no ACP mode of its own, it needs the adapter package
const LAUNCH: Record<Kind, { cmd: string[]; install: string }> = {
  codex: { cmd: ["codex-acp"], install: "npm i -g @openai/codex @agentclientprotocol/codex-acp" },
  gemini: { cmd: ["gemini", "--acp", "--skip-trust"], install: "npm i -g @google/gemini-cli" },
  opencode: { cmd: ["opencode", "acp"], install: "npm i -g opencode-ai" },
};

type Json = any; // wire JSON, checked by use at the edges below
const mkMsg = (o: object) => o as unknown as SDKMessage;

export function acpSdk(kind: Kind): AgentSdk {
  const launch = LAUNCH[kind];
  const query = (({ prompt, options = {} }: { prompt: AsyncIterable<SDKUserMessage>; options?: Json }) => {
    const bin = Bun.which(launch.cmd[0]!);
    if (!bin) throw new Error(`${launch.cmd[0]} is not installed. Install it with: ${launch.install}`);
    return run(kind, [bin, ...launch.cmd.slice(1)], prompt, options);
  }) as unknown as AgentSdk["query"];
  // shortcut: we can't ask the agent before it runs (needs initialize), so say yes and fall back to session/new
  // when load is unsupported or fails. Upgrade if a stale id ever causes visible trouble.
  return { query, sessionExists: () => true, userImage: async () => null }; // shortcut: ACP agents' own stores aren't read, so their images don't show
}

function run(kind: Kind, cmd: string[], prompt: AsyncIterable<SDKUserMessage>, options: Json) {
  const cwd: string = options.cwd ?? process.cwd();
  const dirs: string[] = options.additionalDirectories ?? [];
  let mode: PermissionMode = options.permissionMode ?? "default";
  const roots = [cwd, ...dirs].map((d) => resolve(d));
  const proc = Bun.spawn({ cmd, cwd, env: (options.env ?? cleanEnv()) as Record<string, string>, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  void (async () => {
    const dec = new TextDecoder();
    for await (const c of proc.stderr) for (const l of dec.decode(c).split("\n")) if (l.trim()) console.error(`[acp ${kind}] ${l}`);
  })();

  // ---- output queue (the AsyncIterable the runtime reads)
  const out: SDKMessage[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let failure: unknown;
  const push = (m: object) => { out.push(mkMsg(m)); wake?.(); };
  const finish = (err?: unknown) => { ended = true; failure ??= err; wake?.(); };

  // ---- JSON-RPC
  let nextId = 1;
  const waiting = new Map<number, { ok: (v: Json) => void; fail: (e: Error) => void }>();
  const write = (o: object) => { proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n"); proc.stdin.flush(); };
  // shortcut: no per-request timeout; a hung agent is stopped by interrupt/close. Add one if hangs show up.
  const request = (method: string, params: object) =>
    new Promise<Json>((ok, fail) => { const id = nextId++; waiting.set(id, { ok, fail }); write({ id, method, params }); });

  // ---- turn state
  let sid = "";
  let loading = false; // session/load replays history as updates; drop those
  let text = ""; // current streaming text block
  let blockId = "";
  let turnText = "";
  const toolOpen = new Set<string>();
  const toolDone = new Set<string>();
  const perms = new Set<AbortController>();
  const base = () => ({ uuid: crypto.randomUUID(), session_id: sid, parent_tool_use_id: null });

  const flush = () => {
    if (!text) return;
    push({ type: "assistant", message: { id: blockId, role: "assistant", content: [{ type: "text", text }] }, ...base() });
    text = "";
  };
  const textOf = (c: Json): string =>
    (Array.isArray(c) ? c : [])
      .map((x: Json) => (x.type === "content" && x.content?.type === "text" ? x.content.text : x.type === "diff" ? `diff ${x.path}\n${x.newText}` : ""))
      .filter(Boolean).join("\n");
  const inputOf = (u: Json) => ({ ...(u.rawInput && typeof u.rawInput === "object" ? u.rawInput : {}), description: u.title });

  function toolResult(u: Json) {
    if (!["completed", "failed"].includes(u.status) || toolDone.has(u.toolCallId)) return;
    toolDone.add(u.toolCallId);
    const body = textOf(u.content) || (u.rawOutput === undefined ? "" : typeof u.rawOutput === "string" ? u.rawOutput : JSON.stringify(u.rawOutput));
    push({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: u.toolCallId, content: body, is_error: u.status === "failed" }] }, ...base() });
  }

  function onUpdate(u: Json) {
    if (loading) return;
    switch (u.sessionUpdate) {
      case "agent_message_chunk":
        if (u.content?.type !== "text") return;
        if (!text) blockId = crypto.randomUUID();
        text += u.content.text;
        turnText += u.content.text;
        push({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: u.content.text } }, api_message_id: blockId, ...base() });
        return;
      case "tool_call":
        if (toolOpen.has(u.toolCallId)) return;
        flush();
        toolOpen.add(u.toolCallId);
        push({ type: "assistant", message: { id: crypto.randomUUID(), role: "assistant", content: [{ type: "tool_use", id: u.toolCallId, name: u.kind ?? "tool", input: inputOf(u) }] }, ...base() });
        toolResult(u);
        return;
      case "tool_call_update":
        if (toolOpen.has(u.toolCallId)) toolResult(u);
        return; // shortcut: thoughts, plans, usage and mode updates are dropped
    }
  }

  // agent -> client requests: permission and file access
  async function onRequest(method: string, p: Json): Promise<Json> {
    if (method === "session/request_permission") {
      const pick = (...k: string[]) => p.options?.find((o: Json) => k.includes(o.kind))?.optionId;
      const ctl = new AbortController();
      perms.add(ctl);
      try {
        const tc = p.toolCall ?? {};
        // modes that don't ask: auto-allow (acceptEdits only the edits)
        const auto = mode === "bypassPermissions" || mode === "auto" || (mode === "acceptEdits" && tc.kind === "edit");
        // no canUseTool = nobody to ask = deny
        const r = auto ? { behavior: "allow" } : await options.canUseTool?.(tc.kind ?? "tool", inputOf(tc), { signal: ctl.signal, toolUseID: tc.toolCallId });
        if (ctl.signal.aborted) return { outcome: { outcome: "cancelled" } };
        const id = r?.behavior === "allow" ? pick("allow_once") ?? pick("allow_always") : pick("reject_once") ?? pick("reject_always");
        return id ? { outcome: { outcome: "selected", optionId: id } } : { outcome: { outcome: "cancelled" } };
      } finally {
        perms.delete(ctl);
      }
    }
    if (method === "fs/read_text_file" || method === "fs/write_text_file") {
      const path = resolve(cwd, String(p.path));
      if (!roots.some((r) => path === r || path.startsWith(r + sep))) throw new Error(`${path} is outside the connected folders`);
      if (method === "fs/write_text_file") {
        writeFileSync(path, String(p.content));
        return null;
      }
      const from = Math.max((p.line ?? 1) - 1, 0);
      const lines = readFileSync(path, "utf8").split("\n").slice(from, p.limit ? from + p.limit : undefined);
      return { content: lines.join("\n") };
    }
    throw Object.assign(new Error(`method not supported: ${method}`), { code: -32601 });
  }

  async function onLine(line: string) {
    let m: Json;
    try { m = JSON.parse(line); } catch { return console.error(`[acp ${kind}] non-JSON on stdout: ${line.slice(0, 200)}`); }
    if (m.method && m.id !== undefined) {
      try { write({ id: m.id, result: await onRequest(m.method, m.params ?? {}) }); }
      catch (e) { write({ id: m.id, error: { code: (e as { code?: number }).code ?? -32603, message: e instanceof Error ? e.message : String(e) } }); }
    } else if (m.method === "session/update") onUpdate(m.params?.update ?? {});
    else if (m.id !== undefined && waiting.has(m.id)) {
      const w = waiting.get(m.id)!;
      waiting.delete(m.id);
      if (m.error) w.fail(new Error(`${kind}: ${m.error.message ?? JSON.stringify(m.error)}`));
      else w.ok(m.result ?? {});
    }
  }

  // stdout reader; the agent exiting fails everything waiting
  void (async () => {
    const dec = new TextDecoder();
    let buf = "";
    for await (const c of proc.stdout) {
      buf += dec.decode(c, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) void onLine(l); }
    }
    const err = new Error(`${kind} exited${proc.exitCode ? ` with code ${proc.exitCode}` : ""}`);
    for (const w of waiting.values()) w.fail(err);
    waiting.clear();
    finish(ended ? undefined : err);
  })();

  // ---- session + prompt loop
  void (async () => {
    try {
      const init = await request("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true } } });
      const caps = init.agentCapabilities ?? {};
      const params = { cwd, mcpServers: browserMcpServers(), ...(dirs.length && caps.sessionCapabilities?.additionalDirectories ? { additionalDirectories: dirs } : {}) };
      let models: Json;
      if (options.resume && caps.loadSession) {
        loading = true;
        try { sid = options.resume; models = (await request("session/load", { sessionId: sid, ...params })).models; }
        catch (e) { console.error(`[acp ${kind}] session/load failed, starting fresh:`, e); sid = ""; }
        loading = false;
      }
      if (!sid) {
        const s = await request("session/new", params);
        sid = s.sessionId;
        models = s.models;
      }
      if (options.model && models?.availableModels?.some((m: Json) => m.modelId === options.model))
        await request("session/set_model", { sessionId: sid, modelId: options.model }).catch((e) => console.error(`[acp ${kind}] set_model failed:`, e));
      push({ type: "system", subtype: "init", cwd, model: options.model ?? models?.currentModelId ?? kind, tools: [], ...base() });

      for await (const u of prompt) {
        const c = u.message.content;
        const blocks: Json[] = typeof c === "string" ? [{ type: "text", text: c }] : c.flatMap((b): Json[] =>
          b.type === "text" ? [{ type: "text", text: b.text }] : b.type === "image" && b.source.type === "base64" ? [{ type: "image", mimeType: b.source.media_type, data: b.source.data }] : []);
        turnText = "";
        const { stopReason } = await request("session/prompt", { sessionId: sid, prompt: blocks });
        flush();
        const stop = stopReason === "cancelled";
        push({
          type: "result", subtype: stop ? "error_during_execution" : "success", is_error: stop, result: turnText, errors: [],
          terminal_reason: stop ? "aborted_streaming" : "completed", duration_ms: 0, num_turns: 1, stop_reason: stopReason, ...base(),
        });
      }
      finish();
    } catch (e) {
      finish(e);
    } finally {
      proc.kill();
    }
  })();

  async function* iterate() {
    try {
      while (true) {
        if (out.length) { yield out.shift()!; continue; }
        if (failure) throw failure;
        if (ended) return;
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
    } finally {
      finish();
      proc.kill();
    }
  }
  return Object.assign(iterate(), {
    async interrupt() {
      for (const p of perms) p.abort();
      if (sid) write({ method: "session/cancel", params: { sessionId: sid } });
    },
    // shortcut: only applies if the id is a valid ACP model id; no check against availableModels
    async setPermissionMode(m: PermissionMode) { mode = m; },
    async setModel(m?: string) { if (sid && m) await request("session/set_model", { sessionId: sid, modelId: m }); },
  });
}
