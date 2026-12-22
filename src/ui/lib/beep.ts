let audio: AudioContext | undefined;

/** How a note sounds. overtone = [frequency ratio, level]; ring stretches the fade; pluck sweeps the lowpass shut. */
interface Timbre { wave: OscillatorType; gain: number; overtone?: [number, number]; ring?: number; lowpass?: number; pluck?: boolean; vibrato?: boolean }

const TIMBRES: Timbre[] = [
  { wave: "sine", gain: 0.12, overtone: [2, 0.2] }, // chime
  { wave: "triangle", gain: 0.16, overtone: [3, 0.12] }, // glass
  { wave: "sine", gain: 0.11, overtone: [2.76, 0.35], ring: 1.8 }, // bell: an inharmonic partial
  { wave: "sawtooth", gain: 0.07, lowpass: 3000, pluck: true }, // pluck
  { wave: "square", gain: 0.045, lowpass: 1400, vibrato: true }, // reed
];

/** Notes as [semitones above root, start s, length s, slide to semitones?]. */
const PATTERNS: { root: number; notes: [number, number, number, number?][] }[] = [
  { root: 783.99, notes: [[0, 0, 0.9]] }, // one note
  { root: 587.33, notes: [[0, 0, 0.2], [7, 0.13, 0.55]] }, // rising fifth
  { root: 523.25, notes: [[7, 0, 0.2], [0, 0.13, 0.55]] }, // falling fifth
  { root: 698.46, notes: [[0, 0, 0.16], [4, 0.09, 0.16], [7, 0.18, 0.5]] }, // arpeggio
  { root: 880, notes: [[0, 0, 0.09], [0, 0.1, 0.09], [0, 0.2, 0.35]] }, // knock-knock-knock
  { root: 659.25, notes: [[0, 0, 0.55, 5]] }, // slide up a fourth
];

/** Panel sounds: pattern i % 6 with timbre i % 5. 5 and 6 share no factor, so all 30 pairs differ and neighbours differ in both. */
export const VOICES = PATTERNS.length * TIMBRES.length;
export const voiceOf = (i: number) => ({ pattern: PATTERNS[i % PATTERNS.length]!, timbre: TIMBRES[i % TIMBRES.length]! });

/** One note with a quick attack and an exponential fade. */
function tone(ac: AudioContext, freq: number, start: number, seconds: number, gain: number, t: Partial<Timbre> & { to?: number } = {}) {
  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = t.wave ?? "sine";
  osc.frequency.setValueAtTime(freq, start);
  if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, start + seconds * 0.6);
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(gain, start + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
  let out: AudioNode = ac.destination;
  if (t.lowpass) {
    const filter = ac.createBiquadFilter();
    filter.frequency.setValueAtTime(t.lowpass, start);
    if (t.pluck) filter.frequency.exponentialRampToValueAtTime(300, start + seconds);
    filter.connect(ac.destination);
    out = filter;
  }
  if (t.vibrato) {
    const lfo = ac.createOscillator();
    const depth = ac.createGain();
    lfo.frequency.value = 6;
    depth.gain.value = freq * 0.012;
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(start);
    lfo.stop(start + seconds);
  }
  osc.connect(env).connect(out);
  osc.start(start);
  osc.stop(start + seconds);
}

/** "needs-you": two rising notes (E5 → A5) that ask for attention. "done": the panel's own sound when `voice`
 *  (the panel's order) is given, else one soft G5 chime. */
export function beep(kind: "needs-you" | "done", voice?: number) {
  audio ??= new AudioContext();
  void audio.resume();
  const t = audio.currentTime;
  if (kind === "needs-you") {
    tone(audio, 659.25, t, 0.2, 0.16);
    tone(audio, 880, t + 0.15, 0.32, 0.16);
  } else if (voice !== undefined) {
    const { pattern, timbre } = voiceOf(voice);
    for (const [semi, at, length, slide] of pattern.notes) {
      const freq = pattern.root * 2 ** (semi / 12);
      const to = slide === undefined ? undefined : pattern.root * 2 ** (slide / 12);
      const seconds = length * (timbre.ring ?? 1);
      tone(audio, freq, t + at, seconds, timbre.gain, { ...timbre, to });
      if (timbre.overtone) tone(audio, freq * timbre.overtone[0], t + at, seconds / 2, timbre.gain * timbre.overtone[1], { ...timbre, to: to && to * timbre.overtone[0] });
    }
  } else {
    tone(audio, 783.99, t, 0.9, 0.12);
    tone(audio, 1567.98, t, 0.45, 0.025); // a faint octave makes it ring like a chime
  }
}

/** System notification: Tauri's plugin inside the app, the web Notification API in a browser. */
export async function notify(title: string, body: string) {
  if ("__TAURI_INTERNALS__" in window) {
    const n = await import("@tauri-apps/plugin-notification");
    if (!(await n.isPermissionGranted()) && (await n.requestPermission()) !== "granted") return;
    n.sendNotification({ title, body });
    return;
  }
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") await Notification.requestPermission();
  if (Notification.permission === "granted") new Notification(title, { body });
}
