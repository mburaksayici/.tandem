import { keys, PANEL_KEY } from "../lib/keys";
import type { AgentKind, PermissionMode } from "@shared/types";
import { Bell, Bot, Check, Cpu, GitPullRequest, Info, Keyboard, Monitor, Moon, Palette, Play, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { AGENTS, agentOf, modesOf } from "../chat/agents";
import { api } from "../lib/api";
import { beep } from "../lib/beep";
import { CodeHosts } from "./CodeHosts";
import { Providers } from "./Providers";
import "./settings.css";
import { FAMILIES } from "../theme/themes";
import { CLASSICS, ONE_HALF, resolvedTheme, useSettings, type Settings, type Style } from "./store";

const TABS = [
  { id: "general", label: "General", icon: Bell, title: "General", sub: "Sounds and alerts for conversations, pull requests and deployments." },
  { id: "appearance", label: "Appearance", icon: Palette, title: "Appearance", sub: "Theme, size and motion." },
  { id: "agents", label: "Agents", icon: Bot, title: "Agents", sub: "What a new conversation starts with. Each conversation can still change it." },
  { id: "providers", label: "Model providers", icon: Cpu, title: "Model providers", sub: "Let an agent use another company's models, or your own server." },
  { id: "hosts", label: "Code hosts", icon: GitPullRequest, title: "Code hosts", sub: "Sign in to where your repos live. Pull requests, checks and deployments then appear in Repos." },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard, title: "Keyboard shortcuts", sub: "Everything you can do without the mouse." },
  { id: "about", label: "About", icon: Info, title: "About tandem", sub: "Version, data and where secrets are kept." },
] as const;
type TabId = (typeof TABS)[number]["id"];

const tabFromHash = (): TabId => (TABS.find((t) => t.id === location.hash.split("/")[2])?.id ?? "general");

/** `#/settings/<tab>`: a side list of sections, one column of grouped settings. */
export default function SettingsPage() {
  const [tab, setTab] = useState<TabId>(tabFromHash);
  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const current = TABS.find((t) => t.id === tab)!;
  const go = (id: TabId) => { history.replaceState(null, "", `#/settings/${id}`); setTab(id); };

  return (
    <div className="settings">
      <nav className="set-nav" aria-label="Settings">
        <h1 className="set-nav-title">Settings</h1>
        {TABS.map((t) => (
          <button key={t.id} className="set-nav-item" aria-current={t.id === tab ? "page" : undefined} onClick={() => go(t.id)}>
            <t.icon size={18} aria-hidden /> {t.label}
          </button>
        ))}
      </nav>
      <main className="set-main">
        <div className="set-col">
          <header className="set-head">
            <h2>{current.title}</h2>
            <p>{current.sub}</p>
          </header>
          {tab === "general" && <General />}
          {tab === "appearance" && <Appearance />}
          {tab === "agents" && <Agents />}
          {tab === "providers" && <Providers />}
          {tab === "hosts" && <CodeHosts />}
          {tab === "shortcuts" && <Shortcuts />}
          {tab === "about" && <About />}
        </div>
      </main>
    </div>
  );
}

// ---- building blocks ----

export function Section(props: { title: string; description?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="set-section">
      <div className="set-section-head">
        <div><h3>{props.title}</h3>{props.description && <p>{props.description}</p>}</div>
        {props.action}
      </div>
      <div className="set-card">{props.children}</div>
    </section>
  );
}

export function Row(props: { title: string; description?: React.ReactNode; children?: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        {props.htmlFor ? <label className="set-row-title" htmlFor={props.htmlFor}>{props.title}</label> : <span className="set-row-title">{props.title}</span>}
        {props.description && <span className="set-row-desc">{props.description}</span>}
      </div>
      {props.children && <div className="set-row-control">{props.children}</div>}
    </div>
  );
}

function Switch(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button role="switch" aria-checked={props.checked} aria-label={props.label} className="set-switch" onClick={() => props.onChange(!props.checked)}>
      <span className="set-switch-knob" />
    </button>
  );
}

function Segmented<T extends string | number>(props: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label={props.label}>
      {props.options.map((o) => (
        <button key={String(o.value)} role="radio" aria-checked={o.value === props.value} onClick={() => props.onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

/** A boolean setting as a row with a switch. */
function Toggle({ k, title, description }: { k: { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings]; title: string; description: string }) {
  const [s, update] = useSettings();
  return <Row title={title} description={description}><Switch label={title} checked={s[k]} onChange={(v) => update({ [k]: v })} /></Row>;
}

// ---- tabs ----

function General() {
  const [s, update] = useSettings();
  return (
    <>
      <Section title="Conversations" description="When an agent waits for you or finishes a turn.">
        <Row title="Sounds" description="A two-note chime when a conversation needs you, a soft one when a turn is done.">
          <button className="btn-ghost with-icon set-small-btn" onClick={() => beep("needs-you")}><Play size={14} aria-hidden /> Play</button>
          <Switch label="Sounds" checked={s.sounds} onChange={(sounds) => update({ sounds })} />
        </Row>
        <Toggle k="systemNotifications" title="System notifications" description="Also tell you when you are in another app." />
        <Row title="Latest in the sidebar" description="How many recent conversations the sidebar shows.">
          <Segmented label="Latest in the sidebar" value={s.sidebarLatest} onChange={(sidebarLatest) => update({ sidebarLatest })}
            options={[0, 3, 5, 10].map((n) => ({ value: n, label: n ? String(n) : "Off" }))} />
        </Row>
      </Section>
      <Section title="Pull requests and deployments" description="From every connected code host, checked once a minute.">
        <Toggle k="ciFailures" title="Failures" description="A check turns red, or a deployment fails." />
        <Toggle k="ciPasses" title="Passes and deployments" description="A pull request's checks all turn green, or a deployment lands." />
        <Toggle k="prComments" title="Pull request comments" description="Someone, or a review bot, comments on an open pull request. Your own comments never alert." />
      </Section>
    </>
  );
}

const THEMES = [
  { value: "dark", label: "Dark", icon: Moon },
  { value: "light", label: "Light", icon: Sun },
  { value: "system", label: "System", icon: Monitor },
] as const;

const CLASSIC_NAMES: Record<(typeof CLASSICS)[number], string> = {
  graphite: "tandem classic", classic: "Modern", solarized: "Solarized", contrast: "High contrast", monokai: "Monokai", abyss: "Abyss", quiet: "Quiet light",
};

/** A theme's own colours on a tiny app: the tile carries data-style + data-theme, so its real tokens apply inside. */
const Preview = (p: { style: Style; half: "dark" | "light"; children?: React.ReactNode }) => (
  <span className="set-theme-preview" data-style={p.style} data-theme={p.half} aria-hidden>
    <span className="tp-rail" /><span className="tp-card"><i /><i /><i /></span><span className="tp-card tp-card-2"><i /><i /></span><span className="tp-btn" />
    {p.children}
  </span>
);

function StyleTile(p: { style: Style; half: "dark" | "light"; label: string; other?: string }) {
  const [s, update] = useSettings();
  const on = s.style === p.style && resolvedTheme(s) === p.half;
  // "System" stays on when it already lands on this half
  const pick = () => update({ style: p.style, ...(resolvedTheme({ ...s, style: p.style }) !== p.half && { theme: p.half }) });
  return (
    <button role="radio" aria-checked={on} className="set-theme" onClick={pick}>
      <Preview style={p.style} half={p.half} />
      <span className="set-theme-label"><span>{p.label}{p.other && <small>{p.other}</small>}</span>{on && <Check size={16} aria-hidden className="set-theme-check" />}</span>
    </button>
  );
}

function Appearance() {
  const [s, update] = useSettings();
  const half = ONE_HALF[s.style];
  const family = FAMILIES.find((f) => f.id === s.style);
  const now = resolvedTheme(s);
  return (
    <>
      <Section title="Light or dark" description={half ? `${CLASSIC_NAMES[s.style as (typeof CLASSICS)[number]]} only comes in ${half}; pick another theme to use this.` : family && `${family.dark} by night, ${family.light} by day. System follows your computer.`}>
        <div className="set-themes" role="radiogroup" aria-label="Light or dark">
          {THEMES.map((t) => (
            <button key={t.value} role="radio" aria-checked={s.theme === t.value} className="set-theme" onClick={() => update({ theme: t.value })}>
              <Preview style={s.style} half={t.value === "light" ? "light" : "dark"}>
                {t.value === "system" && <span className="tp-light-half"><Preview style={s.style} half="light" /></span>}
              </Preview>
              <span className="set-theme-label"><t.icon size={16} aria-hidden /> {t.label}{s.theme === t.value && <Check size={16} aria-hidden className="set-theme-check" />}</span>
            </button>
          ))}
        </div>
      </Section>
      <Section title="Size and motion">
        <Row title="Interface size" description="Makes text and controls bigger everywhere.">
          <Segmented label="Interface size" value={s.scale} onChange={(scale) => update({ scale })}
            options={[0.9, 1, 1.1, 1.2, 1.3].map((v) => ({ value: v, label: `${Math.round(v * 100)}%` }))} />
        </Row>
        <Toggle k="reduceMotion" title="Reduce motion" description="No growing cards, fades or pulses. Turns on by itself when your system asks for less motion." />
      </Section>
      <Section title="Themes" description="Each has a dark and a light side. Light or dark, above, picks which one you see.">
        <div className="set-themes set-styles" role="radiogroup" aria-label="Themes">
          {FAMILIES.map((f) => <StyleTile key={f.id} style={f.id} half={now} label={f[now]} other={f[now === "dark" ? "light" : "dark"]} />)}
        </div>
      </Section>
      <details className="set-more" open={!family || undefined}>
        <summary>Classics <span className="dim">older styles, editor themes and High contrast</span></summary>
        <div className="set-card"><div className="set-themes set-styles" role="radiogroup" aria-label="Classics">
          {CLASSICS.map((c) => <StyleTile key={c} style={c} half={resolvedTheme({ ...s, style: c })} label={CLASSIC_NAMES[c]} />)}
        </div></div>
      </details>
    </>
  );
}

function Agents() {
  const [s, update] = useSettings();
  const agent = agentOf(s.defaultAgent);
  const [helper, setHelper] = useState<AgentKind | null>(null);
  const [helperError, setHelperError] = useState<string | null>(null);
  useEffect(() => { api("GET /api/helper").then((h) => setHelper(h.agent), (err: Error) => setHelperError(err.message)); }, []);
  const pickHelper = (a: AgentKind) => api("POST /api/helper", { body: { agent: a } }).then((h) => { setHelper(h.agent); setHelperError(null); }, (err: Error) => setHelperError(err.message));
  return (
    <>
      <Section title="What tandem uses an agent for" description="Titles, summaries, group suggestions, the timeline and finding apps. Each is one short request on this agent's account.">
        <Row title="Helper agent" description="Any agent you are signed in to." htmlFor="set-helper">
          <select id="set-helper" className="set-select" value={helper ?? ""} disabled={!helper} onChange={(e) => void pickHelper(e.target.value as AgentKind)}>
            {AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </Row>
        {helperError && <p className="form-error" role="alert">{helperError}</p>}
      </Section>
      <Section title="New conversations">
        <Row title="Agent" description="New conversations start with this agent." htmlFor="set-agent">
          <select id="set-agent" className="set-select" value={s.defaultAgent} onChange={(e) => update({ defaultAgent: e.target.value as AgentKind, defaultModel: AGENTS.find((a) => a.id === e.target.value)!.models[0]!.id })}>
            {AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
          </select>
        </Row>
        <Row title="Model" description={agent.models.length < 2 ? `${agent.label} picks its own model.` : `Default uses the model set in ${agent.label}.`} htmlFor="set-model">
          <select id="set-model" className="set-select" value={s.defaultModel ?? ""} disabled={agent.models.length < 2} onChange={(e) => update({ defaultModel: e.target.value || null })}>
            {agent.models.map((m) => <option key={m.id ?? ""} value={m.id ?? ""}>{m.label}</option>)}
          </select>
        </Row>
      </Section>
      <Section title="Permissions" description="How much a new conversation may do before it asks you.">
        <div className="set-choices" role="radiogroup" aria-label="Permission mode">
          {modesOf(s.defaultAgent).map((m) => (
            <button key={m.id} role="radio" aria-checked={s.defaultMode === m.id} className="set-choice" data-risky={m.id === "bypassPermissions" || undefined}
              onClick={() => update({ defaultMode: m.id as PermissionMode })}>
              <span className="set-radio" aria-hidden />
              <span className="set-choice-text"><b>{m.label}</b><span>{m.hint}</span></span>
            </button>
          ))}
        </div>
      </Section>
    </>
  );
}

const SHORTCUTS: [string, [string, string][]][] = [
  ["Anywhere", [["⌘ K", "Search everything, jump anywhere"], ["⌘ ,", "Settings"], ["⌃ 1 … ⌃ 9", "Switch section"], [`${PANEL_KEY} 1 … ${PANEL_KEY} 4`.replaceAll("+", ""), "Switch panel"]]],
  ["Arrows", [["← → ↑ ↓", "Move to the nearest thing that way: sidebar, bar, page, panes, cards"], ["→", "On a sidebar item, open that section"],
    ["Enter", "Go into a pane, card or group; in an open one, arrows walk its buttons and scroll the conversation"], ["Esc", "Step back out"]]],
  ["Canvas", [["⌘ N", "New conversation"], ["⌘ F", "Find a card"], ["Double-click", "New conversation at that spot"], ["Esc", "Shrink the open conversation"], ["⌘ W", "Close the open conversation"]]],
  ["Focus", [["N", "New conversation"], ["F", "Enlarge the pane, or put it back"], ["Space", "Start or stop dictating"]]],
  ["Conversation", [["Enter", "Send"], ["⇧ Enter", "New line"], ["⌘ Enter", "Start a new conversation"], ["@", "Mention a file"], ["⌘ V or drop", "Attach images"]]],
  ["Diff", [["⌘ ⇧ L", "Show or hide the conversation"]]],
];

function Shortcuts() {
  return (
    <div className="set-short">
      {SHORTCUTS.map(([group, rows]) => (
        <Section key={group} title={group}>
          {rows.map(([combo, what]) => (
            <Row key={what} title={what}><span className="set-keys">{combo.split(" ").map((k, i) => (k === "…" ? <span key={i} className="dim">…</span> : <kbd key={i}>{keys(k)}</kbd>))}</span></Row>
          ))}
        </Section>
      ))}
    </div>
  );
}

function About() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => { api("GET /api/health").then((h) => setVersion(h.version), () => setVersion(null)); }, []);
  return (
    <>
      <Section title="tandem">
        <Row title="Version" description={version ? "The app and its local server." : "tandem's background process is not answering. Restart the app."}><code className="set-mono">{version ?? "unknown"}</code></Row>
        <Row title="Data" description="Everything is in one file on this computer."><code className="set-mono">~/.tandem/tandem.db</code></Row>
        <Row title="Secrets" description="Code host tokens and model provider keys live in the macOS Keychain (service “aide-forge”), never in the database or logs."><code className="set-mono">Keychain</code></Row>
      </Section>
    </>
  );
}
