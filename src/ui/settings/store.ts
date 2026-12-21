// App preferences: kept in localStorage, read anywhere (getSettings) or live in React (useSettings), applied to <html>.
import type { AgentKind, PermissionMode } from "@shared/types";
import { useSyncExternalStore } from "react";

export interface Settings {
  theme: "dark" | "light" | "system";
  style: "graphite" | "classic"; // token set, see theme/tokens.css ("graphite" is the AIDE house style)
  scale: number; // whole-UI zoom: 0.9 … 1.3
  reduceMotion: boolean;
  sounds: boolean; // beeps for "needs you" and "done"
  systemNotifications: boolean;
  ciFailures: boolean; // alert when CI or a deploy fails
  ciPasses: boolean; // alert when checks turn green or a deploy lands
  defaultAgent: AgentKind;
  defaultModel: string | null;
  defaultMode: PermissionMode;
}

export const DEFAULTS: Settings = {
  theme: "dark", style: "graphite", scale: 1, reduceMotion: false, sounds: true, systemNotifications: true, ciFailures: true, ciPasses: true,
  defaultAgent: "claude", defaultModel: null, defaultMode: "acceptEdits",
};

const KEY = "aide.settings";
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    const legacyTheme = localStorage.getItem("aide.theme"); // before Settings existed
    const style = saved.style === "classic" ? "classic" : "graphite"; // studio and console were retired
    return { ...DEFAULTS, ...(legacyTheme === "light" && { theme: "light" as const }), ...saved, style };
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
export const resolvedTheme = (s = current) => (s.theme === "system" ? (darkQuery.matches ? "dark" : "light") : s.theme);

/** Theme, zoom and motion onto <html>; runs at load and on every change. */
function apply() {
  const html = document.documentElement;
  html.dataset.theme = resolvedTheme();
  html.dataset.style = current.style;
  html.style.zoom = current.scale === 1 ? "" : String(current.scale);
  if (current.reduceMotion) html.dataset.reduceMotion = ""; else delete html.dataset.reduceMotion;
}
apply();
darkQuery.addEventListener("change", () => { if (current.theme === "system") { apply(); listeners.forEach((l) => l()); } });
