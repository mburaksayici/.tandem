import type { AgentSetup } from "@shared/api";
import type { AgentKind, AgentSession } from "@shared/types";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { tidyLayout } from "../canvas/Features";
import { AgentIcon } from "../chat/AgentIcon";
import { AGENTS, agentOf } from "../chat/agents";
import { Select } from "../chat/Select";
import { FocusContext } from "../focus/Page";
import { api } from "../lib/api";
import { tildePath } from "../lib/paths";
import { MAX_PANELS, usePanelsContext } from "../panels/usePanels";
import { getSettings, updateSettings } from "../settings/store";
import "./onboarding.css";
import { panelName, planPanels, projectsOf, type Project } from "./projects";

const DONE_KEY = "tandem.onboarded";
export const onboarded = () => localStorage.getItem(DONE_KEY) === "1";
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

type Step = "agents" | "panels" | "group" | "working" | "focus" | "repos" | "tasks";
const TOUR: Partial<Record<Step, { hash: string; title: string; text: string; next?: Step }>> = {
  focus: { hash: "#/focus", title: "Your latest conversations in one place", text: "Focus shows your newest conversations side by side. Pick a panel at the top to see only that one.", next: "repos" },
  repos: { hash: "#/repos", title: "Pull requests, checks and deployments", text: "Repos shows them for every repo you connected. To fill it, sign in to GitHub, GitLab or another code host in Settings.", next: "tasks" },
  tasks: { hash: "#/tasks", title: "Tasks from your tracker", text: "Connect Jira, Trello or another tracker. Then start a conversation from any task." },
};

/** Panels with no folder yet (the starter "Panel 1"): the import fills them before it makes new ones. */
const freePanels = async (ids: string[]) =>
  (await Promise.all(ids.map(async (id) => ((await api("GET /api/panels/:id/folders", { params: { id } })).length ? null : id)))).filter((id): id is string => !!id);

/**
 * The first-run guide: check the agents and pick the main one, import every agent's sessions as a panel per folder, let an agent group each panel
 * by topic, then a short tour of Focus, Repos and Tasks. Skippable at every step; it shows once.
 */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const panels = usePanelsContext();
  const focus = useContext(FocusContext);
  const [step, setStep] = useState<Step>("agents");
  const [agents, setAgents] = useState<AgentSetup[] | null>(null);
  const [sessions, setSessions] = useState<AgentSession[] | null>(null);
  const [free, setFree] = useState<string[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [made, setMade] = useState<{ id: string; name: string }[]>([]); // panels the import filled
  const [main, setMain] = useState<AgentKind | null>(null); // picked on the first step; null = not yet
  const [grouper, setGrouper] = useState<AgentKind>(() => getSettings().defaultAgent);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const projects = useMemo(() => projectsOf(sessions ?? []), [sessions]);
  const slots = MAX_PANELS - panels.panels.length + free.length;
  const fail = (err: Error) => setError(err.message);

  const check = () => {
    setError(null); setAgents(null);
    api("GET /api/agents/setup").then(setAgents, fail);
    if (!sessions) api("GET /api/sessions").then((all) => setSessions(all.filter((s) => !s.imported)), fail);
  };
  useEffect(check, []);
  const ready = agents?.filter((a) => a.installed && a.signedIn !== false).map((a) => a.agent) ?? []; // can run: installed, and not known to be signed out
  const chosen = main ?? (ready.includes(getSettings().defaultAgent) ? getSettings().defaultAgent : ready[0] ?? null);
  const countOf = (a: AgentKind) => sessions?.filter((s) => s.agent === a).length ?? 0;
  const panelIds = panels.panels.map((p) => p.id).join();
  useEffect(() => { if (panelIds) freePanels(panelIds.split(",")).then(setFree, fail); }, [panelIds]);
  const modal = step === "agents" || step === "panels" || step === "group" || step === "working";
  // the browser would focus the first button, Skip: Enter must never end the guide by accident
  const title = useRef<HTMLHeadingElement>(null), go = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (modal && !dialog.current?.open) { dialog.current?.showModal(); title.current?.focus(); } }, [modal]);
  useEffect(() => { if (document.activeElement === title.current) go.current?.focus(); }, [agents, sessions]);

  const finish = () => { localStorage.setItem(DONE_KEY, "1"); delete document.documentElement.dataset.tour; onDone(); };
  const tour = (s: Step) => {
    setStep(s);
    document.documentElement.dataset.tour = s; // lets CSS point at what the card talks about
    if (s === "focus") focus?.setScope("all");
    location.hash = TOUR[s]!.hash;
  };

  /** The main agent: new conversations start on it, and tandem's own jobs (titles, groups, work log, apps) run on it. */
  const register = async () => {
    if (!chosen) return;
    updateSettings({ defaultAgent: chosen, defaultModel: agentOf(chosen).models[0]!.id });
    setGrouper(chosen);
    await api("POST /api/helper", { body: { agent: chosen } });
  };
  const next = async (s: Step) => {
    try { await register(); } catch (err) { return fail(err as Error); }
    if (s !== "panels") return tour(s);
    setPicked(new Set(projects.slice(0, slots).map((p) => p.cwd)));
    setStep("panels");
  };

  const importInto = async (panelId: string, ps: Project[]) => {
    const have = new Set((await api("GET /api/panels/:id/folders", { params: { id: panelId } })).map((f) => f.path));
    const paths = ps.map((p) => p.cwd).filter((c) => !have.has(c));
    if (paths.length) await api("POST /api/panels/:id/folders", { params: { id: panelId }, body: { paths } });
    const all = ps.flatMap((p) => p.sessions);
    for (let i = 0; i < all.length; i += 200) await api("POST /api/panels/:id/import", { params: { id: panelId }, body: { sessions: all.slice(i, i + 200) } }); // the route takes 200 at a time
  };

  /** `each`: a panel per picked folder while there is room (the last takes the rest); else every folder into the active panel. Already-imported sessions are skipped, so a retry is safe. */
  const runImport = async (each: boolean) => {
    setStep("working");
    setError(null);
    try {
      const out: { id: string; name: string }[] = [];
      if (!each) {
        setProgress(`Importing ${plural(sessions!.length, "conversation")} into ${panels.active!.name}…`);
        await importInto(panels.active!.id, projects);
        out.push({ id: panels.active!.id, name: panels.active!.name });
      } else {
        const spare = await freePanels(panels.panels.map((p) => p.id));
        const room = MAX_PANELS - panels.panels.length + spare.length; // fresh: the import may have filled panels since
        for (const group of planPanels(projects.filter((p) => picked.has(p.cwd)), room)) {
          const name = room ? panelName(group) : panels.active!.name;
          setProgress(`Filling ${name}: ${plural(group.reduce((n, p) => n + p.sessions.length, 0), "conversation")}…`);
          const reuse = room ? spare.shift() : panels.active!.id; // no room: everything goes into the panel on screen
          const id = reuse ?? (await api("POST /api/panels", { body: { name } })).id;
          if (reuse && room) await api("PATCH /api/panels/:id", { params: { id }, body: { name } });
          await importInto(id, group);
          out.push({ id, name });
        }
      }
      setMade(out);
      panels.select(out[0]!.id);
      setStep("group");
    } catch (err) { fail(err as Error); setStep("panels"); }
  };

  /** One suggest call per panel; every proposal is applied and the canvas tidied round the new groups. */
  const runGroup = async () => {
    setStep("working");
    setError(null);
    try {
      for (const [i, p] of made.entries()) {
        setProgress(`${agentOf(grouper).label} is grouping ${p.name} by topic (${i + 1} of ${made.length})…`);
        const n = (await api("GET /api/panels/:id/conversations", { params: { id: p.id } })).length;
        const count = Math.min(12, Math.max(2, Math.round(n / 5))); // first run sorts every imported session: about five to a group
        const keep = (await api("GET /api/panels/:id/features", { params: { id: p.id } })).map((f) => f.id); // applied without a review, so the user's own groups stay
        const proposals = await api("POST /api/panels/:id/features/suggest", { params: { id: p.id }, body: { agent: grouper, count, keep } });
        const into = new Map<string, string>();
        for (const g of proposals) {
          const fid = g.featureId ?? (await api("POST /api/features", { body: { panelId: p.id, name: g.name } })).id;
          g.convIds.forEach((c) => into.set(c, fid));
        }
        const convs = await api("GET /api/panels/:id/conversations", { params: { id: p.id } });
        const laid = tidyLayout(convs.map((c) => (into.has(c.id) ? { ...c, featureId: into.get(c.id)! } : c)), 200, innerWidth / innerHeight);
        await Promise.all(laid.map((c) => api("PATCH /api/conversations/:id", { params: { id: c.id }, body: { x: c.x, y: c.y, featureId: c.featureId } })));
      }
      tour("focus");
    } catch (err) { fail(err as Error); setStep("group"); }
  };

  const stop = TOUR[step];
  if (stop) {
    return (
      <aside className="pop tour-card" data-at={step === "focus" ? "top" : undefined} aria-label="Guide" onKeyDown={(e) => e.key === "Escape" && finish()}>
        <span className="onboard-step">{Object.keys(TOUR).indexOf(step) + 1} of {Object.keys(TOUR).length}</span>
        <strong>{stop.title}</strong>
        <p>{stop.text}</p>
        <footer className="modal-foot">
          <button className="btn-ghost" onClick={finish}>{stop.next ? "Skip the tour" : "Close"}</button>
          <button className="btn-primary" autoFocus onClick={() => (stop.next ? tour(stop.next) : finish())}>{stop.next ? "Next" : "Done"}</button>
        </footer>
      </aside>
    );
  }

    // installed agents (and any with history to import) first; the rest fold away with their install command
  const shownAgents = agents?.filter((a) => a.installed || countOf(a.agent) > 0 || a.agent === "claude") ?? [];
  const missing = agents?.filter((a) => !shownAgents.includes(a)) ?? [];
  const stateOf = (a: AgentSetup) =>
    !a.installed ? <>Not installed: {a.install.startsWith("http") ? <a href={a.install} target="_blank" rel="noreferrer">install it</a> : <code>{a.install}</code>}</>
      : a.signedIn ? <b>Signed in</b>
        : a.signedIn === null ? <>Installed. You sign in the first time you use it</>
          : <>Sign in: run <code>{a.login}</code> in a terminal</>;
  const agentRow = (a: AgentSetup) => (
    <label key={a.agent} className="onboard-agent-row" data-off={(agents && !ready.includes(a.agent)) || undefined}>
      <input type="radio" name="main-agent" checked={chosen === a.agent} disabled={!ready.includes(a.agent)} onChange={() => setMain(a.agent)} />
      <AgentIcon agent={a.agent} />
      <span className="onboard-agent">{agentOf(a.agent).label}</span>
      <span className="onboard-state">
        {!agents ? (error ? "Could not check" : "Checking…") : stateOf(a)}
        {agents && (sessions ? (countOf(a.agent) ? `. ${plural(countOf(a.agent), "conversation")} to import` : a.installed ? ". Nothing to import" : "") : ". Looking for conversations…")}
      </span>
    </label>
  );

  return (
    <dialog ref={dialog} className="onboard" aria-label="Welcome to tandem" onCancel={(e) => { e.preventDefault(); if (step !== "working") finish(); }}>
      <div className="modal-body">
        <header className="onboard-top"><img src="/logo.svg" alt="tandem" width="36" height="36" draggable={false} />{!!sessions?.length && step !== "working" && <span className="onboard-step">Step {{ agents: 1, panels: 2, group: 3 }[step as "agents"]} of 3</span>}</header>
        {step === "agents" && <>
          <h2 ref={title} tabIndex={-1}>Which agent do you use most?</h2>
          <p className="onboard-lead">
            New conversations start with it, and it writes titles, groups and your timeline. You can change it at any time.
          </p>
          <div className="onboard-agents" role="radiogroup" aria-label="Main agent" aria-busy={!agents}>
            {(agents ? shownAgents : AGENTS.slice(0, 4).map((a) => ({ agent: a.id, installed: false, signedIn: false, install: "", login: "" }))).map(agentRow)}
          </div>
          {agents && missing.length > 0 && (
            <details className="onboard-more">
              <summary>{plural(missing.length, "more agent")} you can install</summary>
              <div className="onboard-agents">{missing.map(agentRow)}</div>
            </details>
          )}
          {agents && !ready.length && <p className="dim">Install or sign in to one agent in a terminal, then press Check again.</p>}
          {error && <p className="form-error" role="alert">{error}</p>}
          <footer className="modal-foot">
            <button className="btn-ghost" onClick={finish}>Skip</button>
            <button className="btn-ghost" onClick={check} disabled={!agents && !error}>Check again</button>
            {sessions?.length
              ? <button ref={go} className="btn-primary" disabled={!agents} onClick={() => void next("panels")}>Continue</button>
              : <button ref={go} className="btn-primary" disabled={!sessions || !agents} onClick={() => void next("focus")}>Continue</button>}
          </footer>
        </>}

        {step === "panels" && <>
          <h2>Choose your projects</h2>
          <p className="onboard-lead">You have {plural(sessions?.length ?? 0, "past conversation")} in {plural(projects.length, "folder")}. Each folder you choose becomes a panel, up to {MAX_PANELS}, and its conversations continue where they left off.</p>
          <div className="import-list" role="group" aria-label="Folders">
            {projects.map((p) => {
              const on = picked.has(p.cwd);
              const shares = on && slots > 0 && projects.filter((x) => picked.has(x.cwd)).indexOf(p) >= slots;
              return (
                <button key={p.cwd} type="button" className="pick-folder import-row" aria-pressed={on}
                  onClick={() => setPicked((s) => { const n = new Set(s); if (!n.delete(p.cwd)) n.add(p.cwd); return n; })}>
                  <span className="pick-mark" aria-hidden>{on ? "✓" : ""}</span>
                  <span className="pick-name">{p.name}</span>
                  <span className="import-cwd mono">{shares ? "goes into the last panel" : tildePath(p.cwd)}</span>
                  <span className="onboard-n">{p.sessions.length}</span>
                </button>
              );
            })}
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <footer className="modal-foot">
            <span className="dim">{slots ? "" : `No room for another panel: all go into ${panels.active?.name}.`}</span>
            <button className="btn-ghost" onClick={() => setStep("agents")}>Back</button>
            <button className="btn-ghost" title="You can import later from the canvas" onClick={() => tour("focus")}>Not now</button>
            <button className="btn-ghost" onClick={() => void runImport(false)} title={`Every folder and conversation on ${panels.active?.name}`}>Use one panel</button>
            <button className="btn-primary" autoFocus disabled={!picked.size} onClick={() => void runImport(true)}>{slots ? `Make ${plural(planPanels(projects.filter((p) => picked.has(p.cwd)), slots).length, "panel")}` : `Import into ${panels.active?.name}`}</button>
          </footer>
        </>}

        {step === "group" && <>
          <h2>Group them by topic?</h2>
          <p className="onboard-lead">
            {agentOf(grouper).label} reads your conversation titles and sorts them into groups. This uses one request per panel. You can change groups later.
          </p>
          <div className="onboard-row">
            <span>Agent that suggests groups</span>
            <Select label="Agent that suggests groups" value={grouper} options={AGENTS.map((a) => ({ value: a.id, label: a.label }))} onChange={(v) => setGrouper(v as AgentKind)} />
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          <footer className="modal-foot">
            <button className="btn-ghost" onClick={() => tour("focus")}>Not now</button>
            <button className="btn-primary" autoFocus onClick={() => void runGroup()}>Group them</button>
          </footer>
        </>}

        {step === "working" && <>
          <h2>Setting up your panels</h2>
          <p className="onboard-lead" role="status">{progress}</p>
        </>}
      </div>
    </dialog>
  );
}
