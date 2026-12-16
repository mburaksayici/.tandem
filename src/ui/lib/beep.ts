let audio: AudioContext | undefined;

/** One soft sine note with a quick attack and an exponential fade. */
function tone(ac: AudioContext, freq: number, start: number, seconds: number, gain: number) {
  const osc = ac.createOscillator();
  const env = ac.createGain();
  osc.type = "sine";
  osc.frequency.value = freq;
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(gain, start + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
  osc.connect(env).connect(ac.destination);
  osc.start(start);
  osc.stop(start + seconds);
}

/** "needs-you": two rising notes (E5 → A5) that ask for attention. "done": one soft G5 chime. */
export function beep(kind: "needs-you" | "done") {
  audio ??= new AudioContext();
  void audio.resume();
  const t = audio.currentTime;
  if (kind === "needs-you") {
    tone(audio, 659.25, t, 0.2, 0.16);
    tone(audio, 880, t + 0.15, 0.32, 0.16);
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
