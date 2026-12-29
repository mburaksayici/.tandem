import { Loading } from "../shell/Loading";
import type { ForgeAccount, ForgeKind, RepoStatus } from "@shared/types";
import { CircleAlert, ExternalLink as LinkIcon, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api, subscribe } from "../lib/api";
import { ExternalLink } from "../repos/ExternalLink";
import { RemoveButton } from "./RemoveButton";
import { ForgeIcon } from "../repos/ForgeIcon";
import { FORGES, type ForgeInfo } from "../repos/forges";

const SOURCE: Record<NonNullable<ForgeAccount["source"]>, string> = { saved: "Keychain", env: "Environment variable", cli: "CLI login" };
const sourceLabel = (a: ForgeAccount) => (a.source === "cli" ? (a.forge === "aws" ? "~/.aws/credentials" : "GitHub CLI") : a.source ? SOURCE[a.source] : "");

function useAccounts() {
  const [accounts, setAccounts] = useState<ForgeAccount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api("GET /api/forges/accounts").then(setAccounts, (err: Error) => setError(err.message));
    return subscribe((e) => { if (e.type === "accounts.updated") setAccounts(e.accounts); });
  }, []);
  return { accounts, error, setAccounts };
}

/** Repos behind connected folders whose host has no sign-in yet, per host. */
function useWaiting() {
  const [waiting, setWaiting] = useState<{ forge: ForgeKind; host: string; repos: string[] }[]>([]);
  useEffect(() => {
    const load = () => api("GET /api/repos").then((list: RepoStatus[]) => {
      const byHost = new Map<string, { forge: ForgeKind; host: string; repos: string[] }>();
      for (const s of list.filter((s) => s.error === "no token")) {
        const g = byHost.get(`${s.forge}:${s.host}`) ?? { forge: s.forge, host: s.host, repos: [] };
        if (!g.repos.includes(s.repo)) g.repos.push(s.repo);
        byHost.set(`${s.forge}:${s.host}`, g);
      }
      setWaiting([...byHost.values()]);
    }, () => undefined);
    load();
    return subscribe((e) => { if (e.type === "accounts.updated") load(); });
  }, []);
  return waiting;
}

export function CodeHosts() {
  const { accounts, error } = useAccounts();
  const waiting = useWaiting();
  const [form, setForm] = useState<{ forge: ForgeKind; host: string } | null>(null);
  if (error) return <p className="form-error" role="alert">{error}</p>;
  if (!accounts) return <Loading label="Checking sign-ins" />;

  return (
    <>
      {waiting.length > 0 && (
        <div className="set-callout" role="status">
          <CircleAlert size={18} aria-hidden />
          <div>
            <b>{waiting.reduce((n, w) => n + w.repos.length, 0)} connected repo{waiting.length === 1 && waiting[0]!.repos.length === 1 ? " needs" : "s need"} you to sign in</b>
            <ul>
              {waiting.map((w) => (
                <li key={`${w.forge}:${w.host}`}>
                  <ForgeIcon forge={w.forge} size={16} /> <span>{w.repos.join(", ")}</span> <span className="dim">on {w.host}</span>
                  <button className="link-btn" onClick={() => setForm({ forge: w.forge, host: w.host })}>Connect</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <div className="hosts">
        {FORGES.map((info) => (
          <Host key={info.kind} info={info} accounts={accounts.filter((a) => a.forge === info.kind)}
            form={form?.forge === info.kind ? form.host : null} onForm={(host) => setForm(host === null ? null : { forge: info.kind, host })} />
        ))}
      </div>
    </>
  );
}

function Host(props: { info: ForgeInfo; accounts: ForgeAccount[]; form: string | null; onForm: (host: string | null) => void }) {
  const { info } = props;
  const connected = props.accounts.filter((a) => a.connected);
  // the public host's empty row is said by the header; other hosts show because a folder or a saved account names them
  const rows = props.accounts.filter((a) => a.connected || a.host !== info.defaultHost);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const remove = async (a: ForgeAccount) => {
    setBusy(a.host);
    setError(null);
    try { await api("DELETE /api/forges/accounts", { body: { forge: a.forge, host: a.host } }); } catch (err) { setError((err as Error).message); } finally { setBusy(null); }
  };
  const addLabel = connected.length && info.selfHosted ? (info.kind === "aws" ? "Add region" : "Add host") : "Connect";

  return (
    <section className="host" aria-label={info.label} data-connected={connected.length > 0 || undefined}>
      <header className="host-head">
        <span className="host-logo"><ForgeIcon forge={info.kind} size={26} /></span>
        <div className="host-text">
          <div className="host-name">
            <b>{info.label}</b>
            <span className="host-pill" data-on={connected.length > 0 || undefined}>{connected.length ? `${connected.length} connected` : "Not connected"}</span>
          </div>
          <span className="host-blurb">{info.blurb}</span>
        </div>
        {props.form === null && (
          <button className="btn-ghost"
            onClick={() => props.onForm(connected.length && info.selfHosted ? "" : info.defaultHost ?? "")}>
            {connected.length > 0 && <Plus size={16} aria-hidden />} {addLabel}
          </button>
        )}
      </header>

      {rows.map((a) => (
        <div key={a.host} className="host-acct" data-ok={a.connected && !a.error ? "" : undefined} data-err={a.error ? "" : undefined}>
          <span className="host-dot" aria-hidden />
          <div className="host-acct-text">
            <span><code>{a.host}</code>{a.connected && a.login && <span className="dim"> signed in as </span>}{a.connected && a.login && <b>{a.login}</b>}{!a.connected && <span className="dim"> not signed in</span>}</span>
            {a.error && <span className="host-err">{a.error}</span>}
          </div>
          {a.connected && <span className="host-chip" title="Where tandem found this sign-in">{sourceLabel(a)}</span>}
          <div className="host-actions">
            {(!a.connected || a.source === "saved") && <button className="btn-ghost set-small-btn" onClick={() => props.onForm(a.host)}>{a.connected ? "Change token" : "Connect"}</button>}
            {a.source === "saved" && <RemoveButton label="Disconnect" ask={`Disconnect ${a.host}?`} disabled={busy === a.host} onRemove={() => void remove(a)} />}
          </div>
        </div>
      ))}
      {error && <p className="form-error host-pad" role="alert">{error}</p>}
      {props.form !== null && <AccountForm info={info} host={props.form} onDone={() => props.onForm(null)} />}
    </section>
  );
}

function AccountForm({ info, host: initialHost, onDone }: { info: ForgeInfo; host: string; onDone: () => void }) {
  const [host, setHost] = useState(initialHost);
  const [extra, setExtra] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editableHost = info.selfHosted || !info.defaultHost;
  const ready = host.trim() && secret.trim().length >= 8 && (!info.extra || extra.trim() || info.kind === "azure");

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("POST /api/forges/accounts", { body: { forge: info.kind, host: host.trim().toLowerCase(), token: secret.trim(), ...(extra.trim() && { username: extra.trim() }) } });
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
        {editableHost && (
          <label className="host-field">
            <span>{info.hostLabel}</span>
            <input value={host} onChange={(e) => setHost(e.target.value)} placeholder={info.kind === "aws" ? "eu-west-1" : info.kind === "gitea" ? "codeberg.org" : `${info.kind}.company.com`}
              autoComplete="off" spellCheck={false} autoFocus={!host} />
          </label>
        )}
        {info.extra && (
          <label className={editableHost ? "host-field" : "host-field host-field-wide"}>
            <span>{info.extra.label}{info.kind === "azure" && <span className="dim"> (recommended)</span>}</span>
            <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={info.extra.placeholder} autoComplete="off" spellCheck={false} autoFocus={!!host} />
            <small>{info.extra.hint}</small>
          </label>
        )}
        <label className="host-field host-field-wide">
          <span>{info.secretLabel}</span>
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={info.secretPlaceholder}
            autoComplete="off" spellCheck={false} autoFocus={!!host && !info.extra} />
          <small>
            Needs {info.scopes}. <ExternalLink href={info.tokenUrl(host.trim(), extra.trim())}>Create one <LinkIcon size={14} aria-hidden /></ExternalLink>
          </small>
        </label>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="host-form-foot">
        <span className="dim">tandem checks it with {info.label}, then keeps it in the macOS Keychain.</span>
        <span className="fill" />
        <button type="button" className="btn-ghost" onClick={onDone}>Cancel</button>
        <button className="btn-primary" disabled={busy || !ready}>{busy ? "Checking…" : "Check and save"}</button>
      </div>
    </form>
  );
}
