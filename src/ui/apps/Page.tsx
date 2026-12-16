import type { InternalApp } from "@shared/types";
import { AppWindow, Camera, ExternalLink as LinkIcon, Pencil, Play, Plus, ScrollText, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ExternalLink, openExternal } from "../github/ExternalLink";
import "../github/github.css";
import { useAllFolders } from "../github/useAllFolders";
import { api, serverUrl, subscribe } from "../lib/api";
import "../panels/panels.css";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { AppForm, type FormSeed } from "./AppForm";
import "./apps.css";
import { extraApi } from "./client";

const appLink = (a: InternalApp) => a.url ?? (a.port ? `http://localhost:${a.port}` : null);

function useApps() {
  const [apps, setApps] = useState<InternalApp[] | null>(null);
  const [shotVersion, setShotVersion] = useState<Record<string, number>>({}); // busts the <img> cache on updates
  const [error, setError] = useState<string | null>(null);
  const load = () => api("GET /api/apps").then(setApps, (err: Error) => setError(err.message));
  useEffect(() => {
    void load();
    return subscribe((e) => {
      if (e.type !== "app.updated") return;
      setApps((prev) => prev && (prev.some((a) => a.id === e.app.id) ? prev.map((a) => (a.id === e.app.id ? e.app : a)) : [e.app, ...prev]));
      setShotVersion((v) => ({ ...v, [e.app.id]: (v[e.app.id] ?? 0) + 1 }));
    });
  }, []);
  return { apps, shotVersion, error, setError, load };
}

export default function AppsPage() {
  const { panels, active } = usePanelsContext();
  const folders = useAllFolders();
  const { apps, shotVersion, error, setError, load } = useApps();
  const [form, setForm] = useState<FormSeed | null>(null);
  const [flagging, setFlagging] = useState(false);
  const [logsFor, setLogsFor] = useState<InternalApp | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({}); // app id -> action in flight

  // `#/apps/flag/<convId>` (chat header button, suggestion toast): Haiku reads the conversation; if it can't, the form takes over
  useEffect(() => {
    const onHash = () => {
      const [, section, verb, convId] = location.hash.split("/");
      if (section !== "apps" || verb !== "flag" || !convId) return;
      history.replaceState(null, "", "#/apps");
      setFlagging(true);
      setError(null);
      api("POST /api/conversations/:id/flag-app", { params: { id: convId } })
        .then(() => load(), (err: Error) => setForm({ convId, panelId: active?.id ?? "", note: err.message }))
        .finally(() => setFlagging(false));
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [active?.id]);

  const act = async (a: InternalApp, action: "run" | "stop" | "screenshot") => {
    setBusy((b) => ({ ...b, [a.id]: action }));
    setError(null);
    try {
      await api(`POST /api/apps/:id/${action}`, { params: { id: a.id } });
    } catch (err) {
      setError(`${a.name}: ${(err as Error).message}`);
    } finally {
      setBusy(({ [a.id]: _, ...rest }) => rest);
    }
  };

  const panelName = (id: string) => panels.find((p) => p.id === id)?.name ?? "";
  const formFolders = folders.filter((f) => f.panelId === (form && ("app" in form ? form.app.panelId : form.panelId || active?.id)));
  const newApp = () => setForm({ convId: null, panelId: active?.id ?? "" });

  return (
    <div className="apps">
      <header className="page-head">
        <div className="page-head-in">
          <div>
            <h1>Apps</h1>
            <p className="page-sub">Internal tools your conversations built or ran: how to start them and what they look like.</p>
          </div>
          <span className="fill" />
          <button className="btn-ghost with-icon" onClick={newApp} disabled={!active}><Plus size={18} aria-hidden /> Add app</button>
        </div>
      </header>
      <div className="page-body">
        {flagging && <p className="app-flagging" role="status"><span className="spin-dot" /> Reading the conversation to find how to run its app…</p>}
        {error && <p className="form-error" role="alert">{error}</p>}
        {apps?.length === 0 && !flagging && (
          <EmptyState icon={AppWindow} title="No internal apps yet"
            text="Open a conversation that built or ran an app and press “Save as app” in its header. When a conversation starts a dev server, AIDE offers to save it for you."
            action="Add an app by hand" onAction={newApp} />
        )}
        <div className="app-grid">
          {apps?.map((a) => (
            <article key={a.id} className="app-tile" aria-label={a.name}>
              <button className="app-shot" onClick={() => appLink(a) && openExternal(appLink(a)!)} disabled={!a.running || !appLink(a)}
                title={a.running && appLink(a) ? `Open ${appLink(a)}` : undefined}>
                {a.screenshotPath
                  ? <img src={serverUrl(`/api/apps/${a.id}/screenshot.png?v=${shotVersion[a.id] ?? 0}`)} alt={`Screenshot of ${a.name}`} />
                  : <span className="app-shot-none"><Camera size={28} strokeWidth={1.5} aria-hidden />{a.running ? "Capturing once it answers…" : "Run it to capture a screenshot"}</span>}
              </button>
              <div className="app-info">
                <div className="app-top">
                  <h2>{a.name}</h2>
                  <span className="badge" data-kind={a.running ? "ok" : undefined}>{a.running ? "Running" : "Stopped"}</span>
                  <span className="fill" />
                  <span className="dim">{panelName(a.panelId)}</span>
                </div>
                <code className="app-run" title={a.cwd}><span className="dim">$</span> {a.run}</code>
                <div className="app-meta">
                  <code title={a.cwd}>{a.cwd}</code>
                  {appLink(a) && <ExternalLink href={appLink(a)} className="app-url">{appLink(a)}</ExternalLink>}
                </div>
                <div className="app-actions">
                  {a.running
                    ? <button className="btn-ghost with-icon" onClick={() => act(a, "stop")} disabled={!!busy[a.id]}><Square size={16} aria-hidden /> Stop</button>
                    : <button className="btn-primary" onClick={() => act(a, "run")} disabled={!!busy[a.id]}><Play size={16} aria-hidden /> Run</button>}
                  <button className="btn-ghost with-icon" onClick={() => openExternal(appLink(a)!)} disabled={!a.running || !appLink(a)}><LinkIcon size={16} aria-hidden /> Open</button>
                  <button className="btn-ghost with-icon" onClick={() => act(a, "screenshot")} disabled={!a.running || !!busy[a.id]}>
                    <Camera size={16} aria-hidden className={busy[a.id] === "screenshot" ? "spin" : undefined} /> {busy[a.id] === "screenshot" ? "Capturing…" : "Screenshot"}
                  </button>
                  <span className="fill" />
                  <button className="icon-btn" aria-label="Logs" title="Logs" onClick={() => setLogsFor(a)}><ScrollText size={18} aria-hidden /></button>
                  <button className="icon-btn" aria-label="Edit" title="Edit" onClick={() => setForm({ app: a })}><Pencil size={18} aria-hidden /></button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
      {logsFor && <Logs app={apps?.find((a) => a.id === logsFor.id) ?? logsFor} onClose={() => setLogsFor(null)} />}
      {form && <AppForm seed={form} folders={formFolders} onCancel={() => setForm(null)} onDone={() => { setForm(null); void load(); }} />}
    </div>
  );
}

/** Last ~200 output lines of the app's process, polled while open. */
function Logs({ app, onClose }: { app: InternalApp; onClose: () => void }) {
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const pre = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const tick = () => extraApi<{ lines: string[] }>("GET /api/apps/:id/logs", { params: { id: app.id } })
      .then((r) => { setLines(r.lines); setError(null); }, (err: Error) => setError(err.message));
    void tick();
    const timer = setInterval(tick, 1000);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => { clearInterval(timer); window.removeEventListener("keydown", onKey); };
  }, [app.id]);
  useEffect(() => { pre.current?.scrollTo({ top: pre.current.scrollHeight }); }, [lines]);
  return (
    <aside className="app-logs" aria-label={`Logs of ${app.name}`}>
      <header>
        <h2>{app.name}</h2>
        <span className="badge" data-kind={app.running ? "ok" : undefined}>{app.running ? "Running" : "Stopped"}</span>
        <span className="fill" />
        <button className="icon-btn" aria-label="Close logs" title="Close (Esc)" onClick={onClose}><X size={20} aria-hidden /></button>
      </header>
      {error && <p className="form-error" role="alert">{error}</p>}
      <pre ref={pre}>{lines.length ? lines.join("\n") : "No output yet. Press Run to start the app."}</pre>
    </aside>
  );
}
