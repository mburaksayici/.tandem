import { Moon, Settings as SettingsIcon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useTheme } from "../theme/theme";
import { sections, type SectionId } from "./sections";

type Health = { state: "checking" } | { state: "ok"; version: string } | { state: "down"; error: string };

/** Polls the server so the rail's dot shows whether the UI can reach it. */
function useHealth(): Health {
  const [health, setHealth] = useState<Health>({ state: "checking" });
  useEffect(() => {
    const check = () =>
      api("GET /api/health").then(
        ({ version }) => setHealth({ state: "ok", version }),
        (err: Error) => setHealth({ state: "down", error: err.message }),
      );
    check();
    const timer = setInterval(check, 5000);
    return () => clearInterval(timer);
  }, []);
  return health;
}

const healthText = (h: Health) =>
  h.state === "ok" ? `Server connected · v${h.version}` : h.state === "down" ? `Server unreachable: ${h.error}` : "Connecting to server";

export function Rail(props: { active: SectionId; onSelect: (id: SectionId) => void }) {
  const [theme, setTheme] = useTheme();
  const health = useHealth();
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <nav className="rail" aria-label="Sections">
      {sections.filter((s) => s.id !== "settings").map((s, i) => (
        <button
          key={s.id}
          className="rail-btn"
          aria-label={s.label}
          aria-current={props.active === s.id ? "page" : undefined}
          aria-keyshortcuts={i < 9 ? `Control+${i + 1}` : undefined}
          onClick={(e) => { e.currentTarget.blur(); props.onSelect(s.id); }}
        >
          <s.icon size={20} strokeWidth={1.75} aria-hidden />
          <span className="tip" aria-hidden>{s.label}{i < 9 && <kbd>⌃{i + 1}</kbd>}</span>
        </button>
      ))}
      <div className="rail-end">
        <button className="rail-btn" aria-label="Settings" aria-current={props.active === "settings" ? "page" : undefined} aria-keyshortcuts="Meta+Comma"
          onClick={(e) => { e.currentTarget.blur(); location.hash = "#/settings"; props.onSelect("settings"); }}>
          <SettingsIcon size={20} strokeWidth={1.75} aria-hidden />
          <span className="tip" aria-hidden>Settings<kbd>⌘,</kbd></span>
        </button>
        <button className="rail-btn" aria-label={`Switch to ${nextTheme} theme`} onClick={(e) => { e.currentTarget.blur(); setTheme(nextTheme); }}>
          {theme === "dark" ? <Sun size={20} strokeWidth={1.75} aria-hidden /> : <Moon size={20} strokeWidth={1.75} aria-hidden />}
          <span className="tip" aria-hidden>{nextTheme === "light" ? "Light theme" : "Dark theme"}</span>
        </button>
        <div className="rail-status" tabIndex={0} role="status" aria-live="polite" aria-label={healthText(health)}>
          <span className="health-dot" data-state={health.state} />
          <span className="tip" aria-hidden>{healthText(health)}</span>
        </div>
      </div>
    </nav>
  );
}
