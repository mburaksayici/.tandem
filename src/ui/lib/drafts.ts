/** Unsent composer text by conversation id, or NEW for the new-conversation form, so it outlives the view that shows it. */
export const NEW = "new";
/** The message box of one channel: each keeps its own unsent text. */
export const channelDraft = (panelId: string, channelId: string) => `${NEW}:${panelId}:${channelId}`;

// shortcut: in memory only, a reload drops drafts; move to sessionStorage if that bites
const drafts = new Map<string, { text: string; at: number }>();

export const getDraft = (key: string) => drafts.get(key)?.text ?? "";
/** When the draft was last typed, 0 if there is none: typing counts as activity. */
export const draftAt = (key: string) => drafts.get(key)?.at ?? 0;

export function setDraft(key: string, text: string) {
  if (text === getDraft(key)) return; // a remount writing back the same text is not typing
  if (text) drafts.set(key, { text, at: Date.now() });
  else drafts.delete(key);
}

const listeners = new Set<(convId: string) => void>();
/** Hear which conversation the user talks in: typing, dictating, sending or starting it. */
export const onTalk = (f: (convId: string) => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const talk = (convId: string) => { if (!convId.startsWith(NEW)) listeners.forEach((f) => f(convId)); };
