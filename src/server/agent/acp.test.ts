import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { acpSdk, agentBin } from "./acp";

/** Runs `body` with a directory of fake CLIs first on PATH. */
async function withBin(files: Record<string, string>, body: (dir: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "fake-bin-"));
  for (const [name, src] of Object.entries(files)) writeFileSync(join(dir, name), src, { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${dir}:${path}`;
  try { await body(dir); } finally { process.env.PATH = path; }
}

test("a CLI name that resolves into a macOS app bundle is that app's launcher, not the CLI", async () => {
  const app = mkdtempSync(join(tmpdir(), "app-"));
  mkdirSync(join(app, "OpenCode.app", "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "OpenCode.app", "Contents", "MacOS", "OpenCode"), "#!/bin/sh\n", { mode: 0o755 });
  await withBin({}, async (dir) => {
    symlinkSync(join(app, "OpenCode.app", "Contents", "MacOS", "OpenCode"), join(dir, "opencode"));
    expect(agentBin("opencode")).toBeNull();
    writeFileSync(join(dir, "cline"), "#!/bin/sh\n", { mode: 0o755 });
    expect(agentBin("cline")).toBe(join(dir, "cline"));
  });
});

test("an ACP agent's slash commands reach the composer", async () => {
  await withBin({ qoder: `#!/usr/bin/env bun
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
for await (const line of console) {
  const m = JSON.parse(line);
  if (m.method === "initialize") send({ id: m.id, result: { agentCapabilities: {} } });
  if (m.method === "session/new") {
    send({ id: m.id, result: { sessionId: "s1" } });
    send({ method: "session/update", params: { sessionId: "s1", update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "review", description: "Review the diff" }, { name: "/init" }] } } });
  }
}
` }, async () => {
    const prompt = (async function* (): AsyncGenerator<SDKUserMessage> { await Bun.sleep(5000); })(); // no prompt: only the session starts
    const q = acpSdk("qoder").query({ prompt, options: { cwd: tmpdir() } }) as unknown as AsyncIterable<{ type: string }> & { supportedCommands(): Promise<unknown> };
    for await (const m of q) if (m.type === "system") break; // init: the session exists
    await Bun.sleep(100);
    expect(await q.supportedCommands()).toEqual([{ name: "review", description: "Review the diff" }, { name: "init", description: "" }]);
  });
});

test("an ACP agent's thoughts arrive as a thinking block before its reply", async () => {
  await withBin({ qoder: `#!/usr/bin/env bun
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\\n");
const say = (update) => send({ method: "session/update", params: { sessionId: "s1", update } });
for await (const line of console) {
  const m = JSON.parse(line);
  if (m.method === "initialize") send({ id: m.id, result: { agentCapabilities: {} } });
  if (m.method === "session/new") send({ id: m.id, result: { sessionId: "s1" } });
  if (m.method === "session/prompt") {
    say({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Check the " } });
    say({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "tests first." } });
    say({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
    send({ id: m.id, result: { stopReason: "end_turn" } });
  }
}
` }, async () => {
    const prompt = (async function* (): AsyncGenerator<SDKUserMessage> {
      yield { type: "user", message: { role: "user", content: "go" }, parent_tool_use_id: null, session_id: "" } as SDKUserMessage;
      await Bun.sleep(5000);
    })();
    const q = acpSdk("qoder").query({ prompt, options: { cwd: tmpdir() } }) as unknown as AsyncIterable<{ type: string; message?: { content: { type: string; thinking?: string; text?: string }[] } }>;
    const blocks: { type: string; thinking?: string; text?: string }[] = [];
    for await (const m of q) {
      if (m.type === "assistant") blocks.push(...m.message!.content);
      if (m.type === "result") break;
    }
    expect(blocks).toEqual([{ type: "thinking", thinking: "Check the tests first." }, { type: "text", text: "Done." }]);
  });
}, 20_000);
