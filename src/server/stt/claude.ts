// Claude's own speech-to-text: the websocket Claude Code's /voice uses, with the Claude Code login from the keychain.
// shortcut: an undocumented endpoint, so Anthropic may change or close it; every failure throws and the UI falls back to the system's speech recognition.
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "../forges/credentials";

const URL_ = "wss://api.anthropic.com/api/ws/speech_to_text/voice_stream";
const CHUNK = 32_000; // bytes of PCM per frame (1 s)

/** The Claude Code OAuth token, unless it has expired (the CLI refreshes it, AIDE does not). */
export async function claudeToken(): Promise<string | null> {
  let raw: string | null = null;
  const { code, out } = await run(["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"]).catch(() => ({ code: 1, out: "" }));
  if (code === 0 && out) raw = out;
  else raw = await Bun.file(join(homedir(), ".claude", ".credentials.json")).text().catch(() => null);
  try {
    const oauth = JSON.parse(raw ?? "").claudeAiOauth as { accessToken?: string; expiresAt?: number } | undefined;
    return oauth?.accessToken && (!oauth.expiresAt || oauth.expiresAt > Date.now()) ? oauth.accessToken : null;
  } catch { return null; }
}

/** What was said: every TranscriptEndpoint is a finished utterance; text still pending when the stream closes counts too. */
export function transcriptFrom(frames: string[]): string {
  const said: string[] = [];
  let pending = "";
  for (const f of frames) {
    let m: { type?: string; data?: string };
    try { m = JSON.parse(f); } catch { continue; }
    if (m.type === "TranscriptInterim" || m.type === "TranscriptText") pending = m.data ?? "";
    else if (m.type === "TranscriptEndpoint") { if (pending) said.push(pending); pending = ""; }
  }
  if (pending) said.push(pending);
  return said.join(" ").trim();
}

/** `pcm`: 16 kHz mono 16-bit little-endian. */
export async function transcribeWithClaude(pcm: Uint8Array, language: string): Promise<string> {
  const token = await claudeToken();
  if (!token) throw new Error("no Claude Code login (or it has expired: run claude once)");
  const q = new URLSearchParams({ encoding: "linear16", sample_rate: "16000", channels: "1", endpointing_ms: "300", utterance_end_ms: "1000", language, use_conversation_engine: "true" });
  const ws = new WebSocket(`${URL_}?${q}`, { headers: { Authorization: `Bearer ${token}`, "User-Agent": "AIDE", "x-app": "cli" } } as unknown as string[]);
  const frames: string[] = [];
  return new Promise<string>((ok, fail) => {
    const timer = setTimeout(() => { ws.close(); fail(new Error("speech recognition timed out")); }, 20_000);
    const done = () => { clearTimeout(timer); ok(transcriptFrom(frames)); };
    ws.onopen = () => {
      ws.send('{"type":"KeepAlive"}');
      for (let i = 0; i < pcm.length; i += CHUNK) ws.send(pcm.slice(i, i + CHUNK));
      ws.send('{"type":"CloseStream"}');
    };
    ws.onmessage = (e) => {
      frames.push(String(e.data));
      const m = (() => { try { return JSON.parse(String(e.data)); } catch { return {}; } })();
      if (m.type === "TranscriptError" || m.type === "error") { clearTimeout(timer); ws.close(); fail(new Error(m.description ?? m.message ?? "speech recognition failed")); }
      else if (m.type === "TranscriptEndpoint" && ws.bufferedAmount === 0) setTimeout(() => ws.close(), 300); // CloseStream sent: the last endpoint ends it
    };
    ws.onerror = () => { clearTimeout(timer); fail(new Error("could not reach Claude's speech recognition")); };
    ws.onclose = done;
  });
}
