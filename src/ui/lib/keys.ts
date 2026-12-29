const MAC = !!globalThis.navigator?.platform?.startsWith("Mac");

/** The main modifier is down: ⌘ on a Mac, Ctrl on Windows and Linux. */
export const mod = (e: { metaKey: boolean; ctrlKey: boolean }, mac = MAC) => (mac ? e.metaKey : e.ctrlKey);

/** Panels are ⌘1 to ⌘4 on a Mac; elsewhere Alt, since Ctrl+1 to Ctrl+9 already switches sections. */
export const panelMod = (e: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }, mac = MAC) =>
  mac ? e.metaKey && !e.ctrlKey && !e.altKey : e.altKey && !e.metaKey && !e.ctrlKey;
export const PANEL_KEY = MAC ? "⌘" : "Alt+";

const NAMES: Record<string, string> = { "⌘": "Ctrl", "⌃": "Ctrl", "⇧": "Shift", "⌥": "Alt", "↵": "Enter" };
/** A shortcut as this computer's keyboard names it: "⇧⌘L" stays on a Mac and reads "Shift+Ctrl+L" elsewhere. */
export const keys = (label: string, mac = MAC) =>
  mac ? label : label.replace(/[⌘⌃⇧⌥↵]/g, (k, at: number) => NAMES[k]! + (/\S/.test(label[at + 1] ?? "") ? "+" : ""));
