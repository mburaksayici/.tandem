import type { AgentKind } from "@shared/types";
import { Mic } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { serverUrl } from "../lib/api";

type Recognizer = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
// The system's own speech recognition (Web Speech API; the Mac's on macOS). Absent in some webviews.
const Speech = (window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: new () => Recognizer }).webkitSpeechRecognition;

const RATE = 16_000;

/** Microphone -> `send` as 16 kHz mono 16-bit PCM, chunk by chunk. shortcut: ScriptProcessor is deprecated but works everywhere; move to an AudioWorklet if it goes. */
async function record(send: (pcm: ArrayBuffer) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const ctx = new AudioContext({ sampleRate: RATE });
  const source = ctx.createMediaStreamSource(stream);
  const tap = ctx.createScriptProcessor(2048, 1, 1);
  tap.onaudioprocess = (e) => {
    const x = e.inputBuffer.getChannelData(0);
    const out = new Int16Array(Math.floor(x.length * RATE / ctx.sampleRate)); // the rate is 16 kHz already where sampleRate is honoured
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, x[Math.floor(i * ctx.sampleRate / RATE)]!)) * 0x7fff;
    send(out.buffer);
  };
  source.connect(tap);
  tap.connect(ctx.destination); // silent: nothing is written to the output; the node only runs when connected
  return () => { source.disconnect(); tap.disconnect(); stream.getTracks().forEach((t) => t.stop()); void ctx.close(); };
}

export const append = (said: string) => (t: string) => (t && !/\s$/.test(t) ? `${t} ${said}` : t + said);

/**
 * Mic button for a text box: click to dictate, hold to talk. The conversation's agent transcribes live (Claude's own speech
 * recognition, through the server); `onLive` gets the words as they are typed out, `onText` the whole of them once at the end.
 * If the agent's recognition can't be reached the system's is used from then on, or the error is shown when there is none.
 */
export function MicButton({ agent, onLive, onText, onError }: { agent: AgentKind; onLive?: (text: string) => void; onText: (text: string) => void; onError: (message: string) => void }) {
  const [state, setState] = useState<"idle" | "listening" | "finishing">("idle");
  const live = useRef<{ ws: WebSocket; stop: () => void } | null>(null);
  const system = useRef<Recognizer | null>(null);
  const useSystem = useRef(false); // set once the agent's own recognition failed
  const pressedAt = useRef(0);
  const cb = useRef({ onLive, onText, onError });
  cb.current = { onLive, onText, onError };
  useEffect(() => () => { system.current?.stop(); live.current?.stop(); live.current?.ws.close(); }, []);

  const startSystem = () => {
    const r = new Speech!();
    r.lang = navigator.language;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      const said = Array.from({ length: e.results.length - e.resultIndex }, (_, i) => e.results[e.resultIndex + i]!)
        .filter((x) => x.isFinal).map((x) => x[0].transcript).join(" ").trim();
      if (said) cb.current.onText(said);
    };
    r.onerror = (e) => console.error("[speech]", e.error);
    r.onend = () => { system.current = null; setState("idle"); };
    system.current = r;
    setState("listening");
    r.start();
  };

  /** Words arrive in bursts; they are revealed a few letters at a time, faster the further behind, and committed once the last is out. */
  const startLive = async () => {
    const ws = new WebSocket(serverUrl(`/api/stt/live?agent=${agent}&language=${encodeURIComponent(navigator.language.split("-")[0]!)}`).replace(/^http/, "ws"));
    let target = "", shown = 0, closed = false, heard = false, error = "";
    const timer = setInterval(() => {
      if (shown < target.length) { shown += Math.max(1, Math.ceil((target.length - shown) / 10)); cb.current.onLive?.(target.slice(0, shown)); }
      else if (closed) { // everything is typed: hand the words over
        clearInterval(timer);
        cb.current.onLive?.("");
        if (target) cb.current.onText(target);
        setState("idle");
        if (error && !heard) { useSystem.current = !!Speech; cb.current.onError(`Dictation: ${error}${Speech ? ". Using the system's speech recognition next time" : ""}`); }
      }
    }, 20);
    ws.binaryType = "arraybuffer";
    ws.onmessage = (e) => { heard = true; target = (JSON.parse(String(e.data)) as { text: string }).text; if (target.length < shown) shown = target.length; };
    ws.onclose = (e) => { closed = true; if (e.code >= 4000) error = e.reason || "speech recognition failed"; stopMic?.(); live.current = null; setState((s) => (s === "listening" ? "finishing" : s)); };
    let stopMic: (() => void) | undefined;
    try {
      stopMic = await record((pcm) => ws.readyState === WebSocket.OPEN && ws.send(pcm));
    } catch (e) { clearInterval(timer); ws.close(); if (Speech) { useSystem.current = true; return startSystem(); } return cb.current.onError(`Dictation: ${(e as Error).message}`); }
    live.current = { ws, stop: () => { stopMic?.(); stopMic = undefined; if (ws.readyState === WebSocket.OPEN) ws.send("end"); setState("finishing"); } };
    setState("listening");
  };

  const dictate = () => {
    if (system.current) return system.current.stop();
    if (live.current) return live.current.stop();
    if (state !== "idle") return;
    if (useSystem.current && Speech) return startSystem();
    void startLive();
  };
  const listening = state === "listening";
  return (
    <button type="button" className="composer-icon composer-mic" aria-label={listening ? "Stop dictation" : "Dictate"} aria-pressed={listening || state === "finishing"} disabled={state === "finishing"}
      title={listening ? "Stop dictation" : "Dictate: click, or hold to talk"}
      onPointerDown={() => { pressedAt.current = Date.now(); dictate(); }}
      onPointerUp={() => { if (Date.now() - pressedAt.current > 400 && (live.current || system.current)) dictate(); }} // held = push-to-talk, a quick click stays on
      onClick={(e) => { if (e.detail === 0) dictate(); }}><Mic size={18} aria-hidden /></button>
  );
}
