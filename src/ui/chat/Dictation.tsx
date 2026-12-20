import type { AgentKind } from "@shared/types";
import { Loader2, Mic } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";

type Recognizer = { lang: string; continuous: boolean; interimResults: boolean; start(): void; stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null };
// The system's own speech recognition (Web Speech API; the Mac's on macOS). Absent in some webviews.
const Speech = (window as unknown as { SpeechRecognition?: new () => Recognizer; webkitSpeechRecognition?: new () => Recognizer }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: new () => Recognizer }).webkitSpeechRecognition;

const RATE = 16_000;

/** Microphone -> 16 kHz mono 16-bit PCM. shortcut: ScriptProcessor is deprecated but works everywhere; move to an AudioWorklet if it goes. */
async function record() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const ctx = new AudioContext({ sampleRate: RATE });
  const source = ctx.createMediaStreamSource(stream);
  const tap = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  tap.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
  source.connect(tap);
  tap.connect(ctx.destination); // silent: nothing is written to the output; the node only runs when connected
  return async (): Promise<string> => {
    source.disconnect(); tap.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    const rate = ctx.sampleRate;
    await ctx.close();
    const samples = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    chunks.reduce((at, c) => (samples.set(c, at), at + c.length), 0);
    const out = new Int16Array(Math.floor(samples.length * RATE / rate)); // rate is 16 kHz already where sampleRate is honoured
    for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, samples[Math.floor(i * rate / RATE)]!)) * 0x7fff;
    let bin = "";
    const bytes = new Uint8Array(out.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
}

const append = (said: string) => (t: string) => (t && !/\s$/.test(t) ? `${t} ${said}` : t + said);

/**
 * Mic button for a text box: click to dictate, hold to talk. Words go in through `onText`.
 * The conversation's agent transcribes first (Claude's own speech recognition, server side);
 * if it can't, the system's is used from then on, or the error is shown when there is none.
 */
export function MicButton({ agent, onText, onError }: { agent: AgentKind; onText: (update: (text: string) => string) => void; onError: (message: string) => void }) {
  const [state, setState] = useState<"idle" | "listening" | "working">("idle");
  const stopRecording = useRef<(() => Promise<string>) | null>(null);
  const system = useRef<Recognizer | null>(null);
  const useSystem = useRef(false); // set once the agent's own recognition failed
  const pressedAt = useRef(0);
  useEffect(() => () => { system.current?.stop(); void stopRecording.current?.(); }, []);

  const startSystem = () => {
    const r = new Speech!();
    r.lang = navigator.language;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      const said = Array.from({ length: e.results.length - e.resultIndex }, (_, i) => e.results[e.resultIndex + i]!)
        .filter((x) => x.isFinal).map((x) => x[0].transcript).join(" ").trim();
      if (said) onText(append(said));
    };
    r.onerror = (e) => console.error("[speech]", e.error);
    r.onend = () => { system.current = null; setState("idle"); };
    system.current = r;
    setState("listening");
    r.start();
  };
  const fail = (e: unknown) => { setState("idle"); onError(`Dictation: ${(e as Error).message}`); };

  const dictate = async () => {
    if (system.current) return system.current.stop();
    if (stopRecording.current) { // second click: send what was recorded
      const stop = stopRecording.current;
      stopRecording.current = null;
      setState("working");
      try {
        const { text } = await api("POST /api/stt", { body: { agent, audio: await stop(), language: navigator.language.split("-")[0]! } });
        if (text) onText(append(text));
        setState("idle");
      } catch (e) {
        useSystem.current = !!Speech;
        fail(new Error(`${(e as Error).message}${Speech ? ". Using the system's speech recognition next time" : ""}`));
      }
      return;
    }
    if (state === "working") return;
    if (useSystem.current && Speech) return startSystem();
    try { stopRecording.current = await record(); setState("listening"); }
    catch (e) { if (Speech) { useSystem.current = true; startSystem(); } else fail(e); }
  };
  const listening = state === "listening";
  return (
    <button type="button" className="composer-icon composer-mic" aria-label={listening ? "Stop dictation" : "Dictate"} aria-pressed={listening} disabled={state === "working"}
      title={listening ? "Stop dictation" : "Dictate: click, or hold to talk"}
      onPointerDown={() => { pressedAt.current = Date.now(); void dictate(); }}
      onPointerUp={() => { if (Date.now() - pressedAt.current > 400 && (stopRecording.current || system.current)) void dictate(); }} // held = push-to-talk, a quick click stays on
      onClick={(e) => { if (e.detail === 0) void dictate(); }}>{state === "working" ? <Loader2 size={18} className="spin" aria-hidden /> : <Mic size={18} aria-hidden />}</button>
  );
}
