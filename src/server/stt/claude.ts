// Claude's own speech-to-text: the websocket Claude Code's /voice uses, with the Claude Code login from the keychain.
// shortcut: an undocumented endpoint, so Anthropic may change or close it; every failure throws and the UI falls back to the system's speech recognition.
import { homedir } from "node:os";
import { join } from "node:path";
import { run } from "../forges/credentials";

const URL_ = "wss://api.anthropic.com/api/ws/speech_to_text/voice_stream";
const CHUNK = 32_000; // bytes of PCM per frame (1 s)

/** The Claude Code OAuth token, unless it has expired (the CLI refreshes it, tandem does not). */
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

export interface ClaudeStream {
  send(pcm: Uint8Array<ArrayBuffer>): void; // 16 kHz mono 16-bit little-endian
  finish(): void; // no more audio: the stream ends once the last words are in
  close(): void;
}

/** A live transcription: `onText` gets everything said so far each time it changes; `onEnd` fires once, with the error if there was one. */
export async function claudeStream(language: string, onText: (text: string) => void, onEnd: (error?: Error) => void): Promise<ClaudeStream> {
  const token = await claudeToken();
  if (!token) throw new Error("Dictation uses your Claude Code sign-in. Sign in to Claude Code, then try again.");
  const q = new URLSearchParams({ encoding: "linear16", sample_rate: "16000", channels: "1", endpointing_ms: "300", utterance_end_ms: "1000", language, use_conversation_engine: "true" });
  const ws = new WebSocket(`${URL_}?${q}`, { headers: { Authorization: `Bearer ${token}`, "User-Agent": "tandem", "x-app": "cli" } } as unknown as string[]);
  const frames: string[] = [];
  const queue: Uint8Array<ArrayBuffer>[] = [];
  let finishing = false, ended = false, idle: ReturnType<typeof setTimeout> | undefined;
  const end = (error?: Error) => { if (ended) return; ended = true; clearTimeout(idle); onEnd(error); };
  const closeSoon = (ms: number) => { clearTimeout(idle); idle = setTimeout(() => ws.close(), ms); };
  ws.onopen = () => { ws.send('{"type":"KeepAlive"}'); for (const c of queue.splice(0)) ws.send(c); if (finishing) ws.send('{"type":"CloseStream"}'); };
  ws.onmessage = (e) => {
    const frame = String(e.data);
    const m = (() => { try { return JSON.parse(frame); } catch { return {}; } })();
    if (m.type === "TranscriptError" || m.type === "error") { end(new Error(m.description ?? m.message ?? "speech recognition failed")); return ws.close(); }
    frames.push(frame);
    onText(transcriptFrom(frames));
    if (finishing) closeSoon(m.type === "TranscriptEndpoint" ? 300 : 1500); // CloseStream sent: the last endpoint, or a quiet 1.5 s, ends it
  };
  ws.onerror = () => end(new Error("could not reach Claude's speech recognition"));
  ws.onclose = () => end();
  return {
    send(pcm) { if (ws.readyState === WebSocket.OPEN) ws.send(pcm); else queue.push(pcm); },
    finish() {
      finishing = true;
      if (ws.readyState === WebSocket.OPEN) ws.send('{"type":"CloseStream"}');
      closeSoon(4000);
    },
    close() { end(); ws.close(); },
  };
}
