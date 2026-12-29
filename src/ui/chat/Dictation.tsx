import type { AgentKind } from "@shared/types";
import { Mic } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { serverUrl } from "../lib/api";
import { getDraft, setDraft, talk } from "../lib/drafts";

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
 * One dictation for the whole app, kept outside any view: it goes on while you look at another page, and its words land
 * in the text box it started from (`key`, a draft key) whether or not that box is still on screen.
 */
export type Dictation = { key: string; state: "listening" | "finishing" | "failed"; live: string };
let now: Dictation | null = null;
let stopMic: (() => void) | null = null;
let taker: ((said: string) => void) | null = null; // a send waiting for the words
let useSystem = false; // set once the agent's own recognition failed
const subs = new Set<() => void>();
/** The mounted text box per key; without one, the words go to the key's draft. */
const sinks = new Map<string, { onText: (said: string) => void; onError: (message: string) => void }>();
const set = (d: Dictation | null) => { now = d; subs.forEach((f) => f()); };
const live = (s: string) => now && now.state !== "failed" && set({ ...now, live: s });

export const useDictation = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => now);
/** The words being typed out for `key`, shown after its text until they are committed. */
export const useLive = (key: string) => // its own words only, so the other text boxes don't redraw with every letter
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => (now?.key === key && now.state !== "failed" ? now.live : ""));
export const isDictating = (key: string) => now?.key === key && now.state !== "failed";
/** Stop; the words still land where they belong. */
export const stopDictation = () => { if (now?.state === "failed") set(null); else stopMic?.(); };
/** Stop and hand the words to the caller (a send) instead of the text box. */
export function takeDictation(key: string): Promise<string> {
  if (!isDictating(key)) return Promise.resolve("");
  return new Promise((resolve) => { taker = resolve; stopMic?.(); });
}

function finish(key: string, said: string, error?: string) {
  stopMic = null;
  const take = taker;
  taker = null;
  const sink = sinks.get(key);
  if (take) take(said);
  else if (said) { if (sink) sink.onText(said); else setDraft(key, append(said)(getDraft(key))); }
  if (error && sink) sink.onError(error);
  set(error && !sink ? { key, state: "failed", live: error } : null); // no box to show it: the top bar does
}

function startSystem(key: string) {
  const r = new Speech!();
  r.lang = navigator.language;
  r.continuous = true;
  r.interimResults = false;
  let said = "";
  r.onresult = (e) => {
    const heard = Array.from({ length: e.results.length - e.resultIndex }, (_, i) => e.results[e.resultIndex + i]!)
      .filter((x) => x.isFinal).map((x) => x[0].transcript).join(" ").trim();
    if (heard) { said = append(heard)(said); live(said); }
  };
  r.onerror = (e) => console.error("[speech]", e.error);
  r.onend = () => finish(key, said);
  stopMic = () => { r.stop(); if (now) set({ ...now, state: "finishing" }); };
  set({ key, state: "listening", live: "" });
  r.start();
}

/** Words arrive in bursts; they are revealed a few letters at a time, faster the further behind, and committed once the last is out (at once when a send waits). */
async function startLive(key: string, agent: AgentKind) {
  set({ key, state: "listening", live: "" });
  const ws = new WebSocket(serverUrl(`/api/stt/live?agent=${agent}&language=${encodeURIComponent(navigator.language.split("-")[0]!)}`).replace(/^http/, "ws"));
  let target = "", shown = 0, closed = false, heard = false, error = "";
  const timer = setInterval(() => {
    if (closed && (taker || shown >= target.length)) { // everything is typed: hand the words over
      clearInterval(timer);
      if (error && !heard) useSystem = !!Speech;
      finish(key, target, error && !heard ? `Dictation failed: ${error}.${Speech ? " Next time tandem uses your system's speech recognition." : ""}` : undefined);
    } else if (shown < target.length) { shown += Math.max(1, Math.ceil((target.length - shown) / 10)); live(target.slice(0, shown)); }
  }, 20);
  ws.binaryType = "arraybuffer";
  ws.onmessage = (e) => { heard = true; target = (JSON.parse(String(e.data)) as { text: string }).text; if (target.length < shown) shown = target.length; };
  ws.onclose = (e) => { closed = true; if (e.code >= 4000) error = e.reason.replace(/\.$/, "") || "the speech service closed the connection"; mic?.(); if (now?.state === "listening") set({ ...now, state: "finishing" }); };
  let mic: (() => void) | undefined;
  try {
    mic = await record((pcm) => ws.readyState === WebSocket.OPEN && ws.send(pcm));
  } catch (e) {
    clearInterval(timer); ws.onclose = null; ws.close(); set(null);
    if (Speech) { useSystem = true; return startSystem(key); }
    return finish(key, "", `Dictation: ${(e as Error).message}`);
  }
  stopMic = () => { mic?.(); mic = undefined; if (ws.readyState === WebSocket.OPEN) ws.send("end"); if (now) set({ ...now, state: "finishing" }); };
  if (taker || closed) stopMic(); // sent, or the socket died, while the mic was opening
}

/**
 * Mic button for a text box: click to dictate, hold to talk. The agent transcribes live (Claude's own speech recognition,
 * through the server); `onText` gets the words once at the end, `useLive(to)` shows them as they are typed out.
 * If the agent's recognition can't be reached the system's is used from then on, or the error is shown when there is none.
 */
export function MicButton({ to, agent, onText, onError }: { to: string; agent: AgentKind; onText: (text: string) => void; onError: (message: string) => void }) {
  const d = useDictation();
  const pressedAt = useRef(0);
  const cb = useRef({ onText, onError });
  cb.current = { onText, onError };
  useEffect(() => {
    const sink = { onText: (t: string) => cb.current.onText(t), onError: (m: string) => cb.current.onError(m) };
    sinks.set(to, sink);
    if (now?.key === to && now.state === "failed") { sink.onError(now.live); set(null); } // failed while away: show it here
    return () => { if (sinks.get(to) === sink) sinks.delete(to); };
  }, [to]);

  const mine = d?.key === to && d.state !== "failed";
  const elsewhere = !!d && !mine && d.state !== "failed"; // one dictation at a time
  const dictate = () => {
    if (mine) return d.state === "listening" && stopMic?.();
    if (elsewhere) return;
    if (useSystem && Speech) return startSystem(to);
    void startLive(to, agent);
  };
  const listening = mine && d.state === "listening";
  return (
    <button type="button" className="composer-icon composer-mic" aria-label={listening ? "Stop dictation" : "Dictate"} aria-pressed={mine} disabled={elsewhere || (mine && d.state === "finishing")}
      title={elsewhere ? "Dictating in another conversation: stop it from the top bar" : listening ? "Stop dictation" : "Dictate: click, or hold to talk"}
      onPointerDown={() => { pressedAt.current = Date.now(); dictate(); }}
      onPointerUp={() => { if (Date.now() - pressedAt.current > 400 && now?.key === to && now.state === "listening") stopMic?.(); }} // held = push-to-talk, a quick click stays on
      // talk() on the click, not the press: it can move the pane, and the release must still land on this button
      onClick={(e) => { if (e.detail === 0) dictate(); if (isDictating(to)) talk(to); }}><Mic size={18} aria-hidden /></button>
  );
}
