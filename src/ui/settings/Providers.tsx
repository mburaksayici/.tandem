import { Loading } from "../shell/Loading";
import type { ModelProvider, ProviderProtocol } from "@shared/types";
import { ExternalLink as LinkIcon, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { AGENTS } from "../chat/agents";
import { api } from "../lib/api";
import { ExternalLink } from "../repos/ExternalLink";
import { Row, Section } from "./Page";
import { RemoveButton } from "./RemoveButton";
import { PRESETS, PROTOCOL, PROTOCOL_LABEL } from "./presets";

const PROTOCOLS = Object.keys(PROTOCOL_LABEL) as ProviderProtocol[];

/** Model vendors and gateways, and which one each agent sends its model calls to. */
export function Providers() {
  const [list, setList] = useState<ModelProvider[] | null>(null);
  const [form, setForm] = useState<ModelProvider | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api("GET /api/providers").then(setList, (err: Error) => setError(err.message));
  useEffect(() => { void load(); }, []);
  const act = async (work: () => Promise<unknown>) => {
    setError(null);
    try { await work(); await load(); } catch (err) { setError((err as Error).message); }
  };
  if (!list) return error ? <p className="form-error" role="alert">{error}</p> : <Loading label="Loading providers" />;

  return (
    <>
      <Section title="Each agent uses" description="Its own sign-in (a subscription or the CLI's login), or one of your providers. Applies from the next session.">
        {AGENTS.map((a) => {
          const protocol = PROTOCOL[a.id];
          if (!protocol) return null; // signs in on its own only; nothing to route
          const fits = list.filter((p) => p.endpoints[protocol]);
          return (
            <Row key={a.id} title={a.label} description={`Works with ${PROTOCOL_LABEL[protocol]} services.`} htmlFor={`prov-${a.id}`}>
              <select id={`prov-${a.id}`} className="set-select" value={list.find((p) => p.agents.includes(a.id))?.id ?? ""}
                onChange={(e) => void act(() => api("POST /api/providers/bind", { body: { agent: a.id, providerId: e.target.value || null } }))}>
                <option value="">Its own sign-in</option>
                {fits.map((p) => <option key={p.id} value={p.id}>{p.name}{p.model ? ` · ${p.model}` : ""}</option>)}
              </select>
            </Row>
          );
        })}
      </Section>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Section title="Providers" description="Any service that works like Anthropic, OpenAI or Gemini. Keys stay in the macOS Keychain."
        action={form === null && <button className="btn-ghost" onClick={() => setForm("new")}><Plus size={16} aria-hidden /> Add provider</button>}>
        {list.length === 0 && form === null && <Row title="No providers yet" description="Agents use their own sign-in until you add one." />}
        {list.map((p) => (
          <div key={p.id} className="host-acct" data-ok="">
            <span className="host-dot" aria-hidden />
            <div className="host-acct-text">
              <span><b>{p.name}</b>{p.model && <span className="dim"> · {p.model}</span>}<span className="dim"> · key {p.keyHint}</span></span>
              <span className="dim">{PROTOCOLS.filter((k) => p.endpoints[k]).map((k) => PROTOCOL_LABEL[k]).join(", ")}{p.agents.length > 0 && ` · used by ${p.agents.map((a) => AGENTS.find((x) => x.id === a)!.label).join(", ")}`}</span>
            </div>
            <div className="host-actions">
              <button className="btn-ghost set-small-btn" onClick={() => setForm(p)}>Edit</button>
              <RemoveButton label="Remove" ask={`Remove ${p.name}?`} title={`Deletes its key.${p.agents.length ? " The agents using it go back to their own sign-in." : ""}`} onRemove={() => void act(() => api("DELETE /api/providers/:id", { params: { id: p.id } }))} />
            </div>
          </div>
        ))}
        {form !== null && <ProviderForm provider={form === "new" ? null : form} onDone={() => { setForm(null); void load(); }} />}
      </Section>
    </>
  );
}

function ProviderForm({ provider, onDone }: { provider: ModelProvider | null; onDone: () => void }) {
  const [presetId, setPresetId] = useState(provider ? provider.presetId ?? "" : PRESETS[0]!.id);
  const preset = PRESETS.find((p) => p.id === presetId);
  const [name, setName] = useState(provider?.name ?? preset?.name ?? "");
  const [endpoints, setEndpoints] = useState(provider?.endpoints ?? preset?.endpoints ?? {});
  const [model, setModel] = useState(provider?.model ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    setPresetId(id);
    setName(p?.name ?? "");
    setEndpoints(p?.endpoints ?? {});
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const urls = Object.fromEntries(Object.entries(endpoints).map(([k, v]) => [k, v?.trim()]).filter(([, v]) => v));
    try {
      await api("POST /api/providers", { body: { ...(provider && { id: provider.id }), name: name.trim(), presetId: presetId || null, endpoints: urls, model: model.trim() || null, ...(key.trim() && { apiKey: key.trim() }) } });
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="host-form" onSubmit={save}>
      <div className="host-fields">
        <label className="host-field">
          <span>Vendor</span>
          <select className="set-select" value={presetId} onChange={(e) => pick(e.target.value)} autoFocus>
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="">Custom (any gateway or local server)</option>
          </select>
        </label>
        <label className="host-field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Company gateway" required maxLength={80} />
        </label>
        {PROTOCOLS.map((k) => (
          <label key={k} className="host-field host-field-wide">
            <span>{PROTOCOL_LABEL[k]} base URL <span className="dim">(for {AGENTS.filter((a) => PROTOCOL[a.id] === k).map((a) => a.label).join(", ")})</span></span>
            <input value={endpoints[k] ?? ""} onChange={(e) => setEndpoints({ ...endpoints, [k]: e.target.value })} placeholder={presetId ? "Not offered" : "https://…"} className="mono" spellCheck={false} type="url" />
          </label>
        ))}
        <label className="host-field">
          <span>Model <span className="dim">(optional)</span></span>
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="deepseek-chat" className="mono" spellCheck={false} />
          <small>Used for every request. Empty = the agent picks; OpenCode needs one.</small>
        </label>
        <label className="host-field">
          <span>API key</span>
          <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder={provider ? `Saved (${provider.keyHint}); paste to replace` : "sk-…"} required={!provider} autoComplete="off" spellCheck={false} />
          {preset && <small><ExternalLink href={preset.keysUrl}>Get a key <LinkIcon size={14} aria-hidden /></ExternalLink></small>}
        </label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="host-form-foot">
        <span className="dim">The key goes to the macOS Keychain and only ever reaches the agent you bind it to.</span>
        <span className="fill" />
        <button type="button" className="btn-ghost" onClick={onDone}>Cancel</button>
        <button className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save provider"}</button>
      </div>
    </form>
  );
}
