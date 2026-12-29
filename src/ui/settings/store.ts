// App preferences: kept in localStorage, read anywhere (getSettings) or live in React (useSettings), applied to <html>.
import type { AgentKind, PermissionMode } from "@shared/types";
import { useSyncExternalStore } from "react";
import { FAMILIES } from "../theme/themes";

/** The older styles in theme/tokens.css ("graphite" was the house style, "classic" is Modern). */
export const CLASSICS = ["graphite", "classic", "solarized", "contrast", "monokai", "abyss", "quiet"] as const;
export const STYLES = [...FAMILIES.map((f) => f.id), ...CLASSICS] as const;
export type Style = (typeof STYLES)[number];
/** Styles with only one half: they ignore the Theme setting. */
export const ONE_HALF: Partial<Record<Style, "dark" | "light">> = { monokai: "dark", abyss: "dark", quiet: "light" };

export interface Settings {
  theme: "dark" | "light" | "system";
  style: Style;
  look: number; // 2: the 32 themes. Saved without it, the old house style moves to the new one, once
  scale: number; // whole-UI zoom: 0.9 … 1.3
  reduceMotion: boolean;
  sounds: boolean; // beeps for "needs you" and "done"
  systemNotifications: boolean;
  ciFailures: boolean; // alert when CI or a deploy fails
  ciPasses: boolean; // alert when checks turn green or a deploy lands
  prComments: boolean; // alert when someone (or a review bot) comments on an open PR
  defaultAgent: AgentKind;
  defaultModel: string | null;
  defaultMode: PermissionMode;
  channels: boolean; // the whole window as channels: panels in a rail, groups as channels, conversations as messages
  sidebarLatest: number; // latest conversations listed in the sidebar; 0 hides the list
}

export const DEFAULTS: Settings = {
  theme: "dark", style: "midnight", look: 2, scale: 1, reduceMotion: false, sounds: true, systemNotifications: true, ciFailures: true, ciPasses: true, prComments: true,
  defaultAgent: "claude", defaultModel: "claude-opus-5-6", defaultMode: "acceptEdits", channels: false, sidebarLatest: 5,
};

const KEY = "tandem.settings";
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    const legacyTheme = localStorage.getItem("tandem.theme"); // before Settings existed
    const style = STYLES.includes(saved.style as Style) && (saved.look || saved.style !== "graphite") ? saved.style! : "midnight"; // studio and console were retired
    return { ...DEFAULTS, ...(legacyTheme === "light" && { theme: "light" as const }), ...saved, style, look: 2, ...(saved.defaultModel == null && (saved.defaultAgent ?? "claude") === "claude" && { defaultModel: DEFAULTS.defaultModel }) };
  } catch {
    return DEFAULTS;
  }
}

let current = load();

export const getSettings = () => current;

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  apply();
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export function useSettings(): [Settings, typeof updateSettings] {
  return [useSyncExternalStore(subscribe, getSettings), updateSettings];
}

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
export const resolvedTheme = (s = current) => ONE_HALF[s.style] ?? (s.theme === "system" ? (darkQuery.matches ? "dark" : "light") : s.theme);

/** Theme, zoom and motion onto <html>; runs at load and on every change. */
function apply() {
  const html = document.documentElement;
  html.dataset.theme = resolvedTheme();
  html.dataset.style = current.style;
  html.style.zoom = current.scale === 1 ? "" : String(current.scale);
  if (current.reduceMotion) html.dataset.reduceMotion = ""; else delete html.dataset.reduceMotion;
  if ("__TAURI_INTERNALS__" in window) void matchWindowTheme();
}

/** The window's own parts (sidebar material, native dialogs) follow the system theme unless told tandem's; null hands it back. */
async function matchWindowTheme() {
  const theme = current.theme === "system" && !ONE_HALF[current.style] ? null : resolvedTheme();
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  await getCurrentWindow().setTheme(theme).catch((e) => console.warn("Window theme not set:", e));
}
apply();
darkQuery.addEventListener("change", () => { if (current.theme === "system") { apply(); listeners.forEach((l) => l()); } });
