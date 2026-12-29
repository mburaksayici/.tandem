import { keys, mod } from "../lib/keys";
import { Hash, Moon, PanelLeft, Settings as SettingsIcon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import type { Conversation } from "@shared/types";
import { StateBadge } from "../canvas/StateBadge";
import { useConversationsOf } from "../canvas/useConversations";
import { api } from "../lib/api";
import type { PanelsState } from "../panels/usePanels";
import { useSettings } from "../settings/store";
import { useTheme } from "../theme/theme";
import { sections, type SectionId } from "./sections";
import type { Waiting } from "./useNeedsYou";

type Health = { state: "checking" } | { state: "ok"; version: string } | { state: "down"; error: string };

/** Polls the server so the foot's dot shows whether the UI can reach it. */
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
  h.state === "ok" ? `tandem is running, version ${h.version}` : h.state === "down" ? `Can't reach tandem's background process. Restart the app. (${h.error})` : "Starting…";

// these pages want every pixel: the sidebar folds to a rail when you enter them
const WIDE = new Set<SectionId>(["focus", "diff", "code"]);
const KEY = "tandem.sidebar";
const groups: { label: string; ids: SectionId[] }[] = [
  { label: "Work", ids: ["canvas", "focus", "timeline", "history"] },
  { label: "Code", ids: ["diff", "code", "repos", "tasks"] },
  { label: "Tools", ids: ["plugins", "apps"] },
];

/** Open on most pages, a rail on wide ones, narrow windows and in Channels, whose own list sits beside it; ⌘\ flips it and the choice sticks. */
export function useSidebar(section: SectionId, channels: boolean) {
  const [open, setOpen] = useState(true);
  useEffect(() => setOpen(!channels && !WIDE.has(section) && localStorage.getItem(KEY) !== "closed" && innerWidth >= 1280), [section, channels]);
  const toggle = () => setOpen((o) => {
    if (!channels && !WIDE.has(section)) localStorage.setItem(KEY, o ? "closed" : "open");
    return !o;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (mod(e) && e.key === "\\") { e.preventDefault(); toggle(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return { open, toggle };
}

export const SidebarToggle = (props: { open: boolean; onToggle: () => void }) => (
  <button className="icon-btn" aria-label={props.open ? "Collapse sidebar" : "Expand sidebar"} aria-keyshortcuts="Meta+Backslash"
    title={`${props.open ? "Collapse" : "Expand"} sidebar  ${keys("⌘\\")}`} onClick={props.onToggle}>
    <PanelLeft size={18} aria-hidden />
  </button>
);

const open = (panels: PanelsState, panelId: string, convId: string) => { panels.select(panelId); location.hash = `#/canvas/${convId}`; };

/** A conversation in the sidebar: its status dot, title, and its panel when there are several. */
function ConvItem(props: { conv: Conversation; panels: PanelsState; showPanel: boolean }) {
  const c = props.conv;
  return (
    <button className="side-item side-conv" title={c.title} onClick={() => open(props.panels, c.panelId, c.id)}>
      <StateBadge state={c.state} /><span className="side-label">{c.title || "New conversation"}</span>
      {props.showPanel && <span className="side-meta">{props.panels.panels.find((p) => p.id === c.panelId)?.name}</span>}
    </button>
  );
}

export function Sidebar(props: { active: SectionId; onSelect: (id: SectionId) => void; open: boolean; waiting: Waiting[]; panels: PanelsState; rail?: React.ReactNode }) {
  const [theme, setTheme] = useTheme();
  const health = useHealth();
  const nextTheme = theme === "dark" ? "light" : "dark";
  const many = props.panels.panels.length > 1;
  const { convs } = useConversationsOf(props.panels.panels.map((p) => p.id));
  const [{ sidebarLatest, channels }] = useSettings();
  const asking = new Set(props.waiting.map((w) => w.conv.id));
  const latest = convs.filter((c) => !asking.has(c.id)) // those are listed just above.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, sidebarLatest);
  const shortcut = (id: SectionId) => sections.findIndex((s) => s.id === id) + 1;

  const item = (id: SectionId) => {
    const found = sections.find((x) => x.id === id)!;
    const s = id === "canvas" && channels ? { label: "Channels", icon: Hash } : found;
    const n = shortcut(id);
    const badge = id === "canvas" && !props.open ? props.waiting.length : 0; // open, the list below says it
    return (
      <button key={id} className="side-item" aria-current={props.active === id ? "page" : undefined}
        aria-label={props.open ? undefined : s.label} aria-keyshortcuts={n < 10 ? `Control+${n}` : undefined}
        onClick={(e) => { if (e.detail) e.currentTarget.blur(); props.onSelect(id); }}>
        <s.icon size={18} aria-hidden />
        <span className="side-label">{s.label}</span>
        {badge > 0 && <span className="side-badge" aria-label={`${badge} ${badge === 1 ? "needs" : "need"} you`}>{badge}</span>}
        {n < 10 && <kbd className="side-kbd">{keys(`⌃${n}`)}</kbd>}
        {!props.open && <span className="pop tip" aria-hidden>{s.label}{n < 10 && <kbd>{keys(`⌃${n}`)}</kbd>}</span>}
      </button>
    );
  };

  return (
    <nav className="sidebar" data-open={props.open || undefined} aria-label="Sections">
      {props.rail}
      <div className="side-scroll">
        {groups.map((g, i) => (
          <div key={g.label} className="side-group">
            {props.open && i > 0 && <h2 className="side-head">{g.label}</h2>}
            {g.ids.map(item)}
            {/* live work sits under Work: what needs you, then the latest */}
            {props.open && i === 0 && props.waiting.length > 0 && (
              <>
                <h2 className="side-head">Needs you <span className="side-count">{props.waiting.length}</span></h2>
                {props.waiting.slice(0, 5).map((w) => (
                  <button key={w.conv.id} className="side-item side-conv" title={w.conv.title} onClick={() => open(props.panels, w.conv.panelId, w.conv.id)}>
                    <StateBadge state="needs-you" /><span className="side-label">{w.conv.title || "New conversation"}</span>
                  </button>
                ))}
              </>
            )}
            {props.open && i === 0 && latest.length > 0 && (
              <div className="side-running">
                <h2 className="side-head">Latest</h2>
                {latest.map((c) => <ConvItem key={c.id} conv={c} panels={props.panels} showPanel={many} />)}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="side-foot">
        <button className="side-item" aria-current={props.active === "settings" ? "page" : undefined} aria-keyshortcuts="Meta+Comma"
          aria-label={props.open ? undefined : "Settings"}
          onClick={(e) => { if (e.detail) e.currentTarget.blur(); location.hash = "#/settings"; props.onSelect("settings"); }}>
          <SettingsIcon size={18} aria-hidden />
          <span className="side-label">Settings</span>
          <kbd className="side-kbd">{keys("⌘,")}</kbd>
          {!props.open && <span className="pop tip" aria-hidden>Settings<kbd>{keys("⌘,")}</kbd></span>}
        </button>
        <div className="side-foot-row">
          <button className="icon-btn" aria-label={`Switch to ${nextTheme} theme`} title={nextTheme === "light" ? "Light theme" : "Dark theme"}
            onClick={(e) => { e.currentTarget.blur(); setTheme(nextTheme); }}>
            {theme === "dark" ? <Sun size={16} aria-hidden /> : <Moon size={16} aria-hidden />}
          </button>
          {health.state !== "ok" && <div className="side-health" tabIndex={0} role="status" aria-live="polite" aria-label={healthText(health)} title={healthText(health)}>
            <span className="health-dot" data-state={health.state} />
          </div>}
        </div>
      </div>
    </nav>
  );
}
