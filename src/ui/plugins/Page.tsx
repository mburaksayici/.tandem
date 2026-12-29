import { Loading } from "../shell/Loading";
import type { MarketplaceInfo, PluginInfo } from "@shared/types";
import { Download, Puzzle, RefreshCw, Search } from "lucide-react";
import { useEffect, useState } from "react";
import "../repos/repos.css";
import { api } from "../lib/api";
import { tildePath } from "../lib/paths";
import "../panels/panels.css";
import { EmptyState } from "../shell/EmptyState";
import { filterPlugins, KINDS, suggestions } from "./model";
import "./plugins.css";

export default function PluginsPage() {
  const [data, setData] = useState<{ plugins: PluginInfo[]; marketplaces: MarketplaceInfo[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const load = () => {
    setLoading(true);
    api("GET /api/plugins").then((d) => { setData(d); setError(null); }, (err: Error) => setError(err.message)).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const shown = filterPlugins(data?.plugins ?? [], q);
  const count = (kind: PluginInfo["kind"]) => data?.plugins.filter((p) => p.kind === kind).length ?? 0;

  return (
    <div className="plg">
      <header className="page-head">
        <div className="page-head-in">
          <div>
            <h1>Plugins</h1>
            <p className="page-sub">What Claude Code loads: {count("plugin")} plugins, {count("skill")} skills, {count("mcp")} MCP servers</p>
          </div>
          <span className="fill" />
          <label className="search plg-search">
            <Search size={18} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name or description" aria-label="Filter plugins"
              onKeyDown={(e) => e.key === "Escape" && setQ("")} spellCheck={false} />
          </label>
          <button className="btn-ghost with-icon" onClick={load} disabled={loading}>
            <RefreshCw size={18} aria-hidden className={loading ? "spin" : undefined} /> Refresh
          </button>
        </div>
      </header>
      <div className="page-body">
        <AddPlugin marketplaces={data?.marketplaces ?? []} onInstalled={load} />
        {error && <p className="form-error" role="alert">{error}</p>}
        {!data && !error && <Loading label="Reading the plugins" />}
        {data && data.plugins.length === 0 && (
          <EmptyState icon={Puzzle} title="Nothing installed yet" text="Claude Code has no plugins, skills or MCP servers configured. Add a plugin above." action="Refresh" onAction={load} />
        )}
        {data && data.plugins.length > 0 && shown.length === 0 && <p className="plg-none">Nothing matches “{q}”.</p>}
        {KINDS.map(({ kind, title }) => {
          const ofKind = shown.filter((p) => p.kind === kind);
          if (!ofKind.length) return null;
          return (
            <section key={kind} className="plg-kind" aria-label={title}>
              <h2>{title} <span className="dim">{ofKind.length}</span></h2>
              {(["user", "project"] as const).map((scope) => {
                const list = ofKind.filter((p) => p.scope === scope);
                if (!list.length) return null;
                return (
                  <div key={scope}>
                    <h3 className="plg-scope">{scope === "user" ? "User" : "Project"}</h3>
                    <ul className="plg-grid">{list.map((p) => <Item key={p.id + (p.path ?? "")} p={p} />)}</ul>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Item({ p }: { p: PluginInfo }) {
  return (
    <li className="plg-item" data-off={!p.enabled || undefined}>
      <div className="plg-item-top">
        <span className="plg-name">{p.name}</span>
        {p.marketplace && <span className="plg-market">@{p.marketplace}</span>}
        <span className="fill" />
        {p.version && <code className="plg-version">{p.version}</code>}
        {!p.enabled && <span className="badge">Disabled</span>}
      </div>
      {p.description && <p className="plg-desc" title={p.description}>{p.description}</p>}
      {p.path && <code className="plg-path" title={p.path}>{tildePath(p.path)}</code>}
    </li>
  );
}

function AddPlugin({ marketplaces, onInstalled }: { marketplaces: MarketplaceInfo[]; onInstalled: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState<{ ok: boolean; output: string } | null>(null);
  const valid = /^[\w.-]+@[\w.-]+$/.test(name.trim());

  useEffect(() => {
    if (!busy) return;
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const install = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setElapsed(0);
    setResult(null);
    try {
      const res = await api("POST /api/plugins/install", { body: { name: name.trim() } });
      setResult({ ok: true, output: res.output || `Installed ${name.trim()}.` });
      setName("");
      onInstalled();
    } catch (err) {
      setResult({ ok: false, output: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="plg-add" onSubmit={install}>
      <div className="plg-add-row">
        <label htmlFor="plg-add-input" className="plg-add-label">Add a plugin</label>
        <input id="plg-add-input" value={name} onChange={(e) => setName(e.target.value)} list="plg-markets" placeholder="name@marketplace"
          spellCheck={false} autoComplete="off" disabled={busy} />
        <datalist id="plg-markets">{suggestions(name, marketplaces).map((s) => <option key={s} value={s} />)}</datalist>
        <button className="btn-primary" disabled={busy || !valid}><Download size={18} aria-hidden /> {busy ? "Installing…" : "Install"}</button>
      </div>
      <p className="plg-note">
        Installs with <code>claude plugin install</code> for your user. Changes apply to new conversations.
        {marketplaces.length > 0 && <> Marketplaces: {marketplaces.map((m) => m.name).join(", ")}.</>}
      </p>
      <div aria-live="polite">
        {busy && <p className="plg-progress"><RefreshCw size={16} aria-hidden className="spin" /> Installing {name.trim()}… {elapsed}s</p>}
        {result && <pre className="plg-output" data-ok={result.ok}>{result.output}</pre>}
      </div>
    </form>
  );
}
