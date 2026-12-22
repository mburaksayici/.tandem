import type { Task, TrackerAccount, TrackerKind } from "@shared/types";
import { CircleAlert, ExternalLink as LinkIcon, ListTodo, Plus, RefreshCw, Search, Sparkles, X } from "lucide-react";
import { useEffect, useState } from "react";
import { ago } from "../canvas/time";
import { api } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { ExternalLink } from "../repos/ExternalLink";
import "../repos/repos.css";
import { useAllFolders } from "../repos/useAllFolders";
import { accountKey, dueLabel, filterTasks, groupTasks, taskPrompt, type Filter } from "./model";
import "./tasks.css";
import { TrackerLogo } from "./trackerIcons";
import { TRACKERS, trackerInfo, type TrackerInfo } from "./trackers";
import { useTasks } from "./useTasks";

const GROUP: Record<string, string> = { doing: "Doing", todo: "To do", done: "Done" };
const FILTERS: { id: Filter["category"]; label: string }[] = [{ id: "open", label: "Open" }, { id: "doing", label: "Doing" }, { id: "todo", label: "To do" }, { id: "done", label: "Done" }];

const Mark = ({ kind, size = 22 }: { kind: TrackerKind; size?: number }) => <TrackerLogo kind={kind} size={size} />;

export default function TasksPage() {
  const { accounts, tasks, error, loading, refresh } = useTasks();
  const [filter, setFilter] = useState<Filter>({ query: "", tracker: "all", account: "all", category: "open" });
  const [selected, setSelected] = useState<string | null>(null);
  const [connect, setConnect] = useState<TrackerInfo | null>(null);
  const [picking, setPicking] = useState<TrackerAccount | null>(null);
  const [creating, setCreating] = useState(false);

  const shown = filterTasks(tasks, filter);
  const task = tasks.find((t) => t.id === selected) ?? null;
  const newest = Math.max(0, ...(accounts ?? []).map((a) => a.fetchedAt));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !connect && !picking && !creating) setSelected(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [connect, picking, creating]);

  return (
    <div className="tk">
      <header className="page-head">
        <div className="page-head-in">
          <div>
            <h1>Tasks</h1>
            <p className="page-sub">{!accounts ? "Loading…" : accounts.length === 0 ? "Tasks assigned to you in Jira, Trello, Asana and others" : `${shown.length} of ${tasks.length} assigned to you`}{newest > 0 && ` · checked ${ago(newest)} ago`}</p>
          </div>
          <span className="fill" />
          <label className="tk-search"><Search size={16} aria-hidden /><input value={filter.query} onChange={(e) => setFilter({ ...filter, query: e.target.value })} placeholder="Search tasks" aria-label="Search tasks" /></label>
          <div className="tk-seg" role="group" aria-label="Status">
            {FILTERS.map((f) => <button key={f.id} aria-pressed={filter.category === f.id} onClick={() => setFilter({ ...filter, category: f.id })}>{f.label}</button>)}
          </div>
          <button className="btn-primary with-icon" onClick={() => setCreating(true)} disabled={!accounts?.length}><Plus size={18} aria-hidden /> New task</button>
          <button className="btn-ghost with-icon" onClick={refresh} disabled={loading}><RefreshCw size={18} aria-hidden className={loading ? "spin" : undefined} /> Refresh</button>
        </div>
      </header>
      <div className="tk-main">
        <nav className="tk-rail" aria-label="Trackers">
          <button className="tk-acct" aria-current={filter.account === "all"} onClick={() => setFilter({ ...filter, account: "all" })}><ListTodo size={20} aria-hidden /><span>All tasks</span><b>{tasks.length}</b></button>
          {(accounts ?? []).map((a) => (
            <div key={accountKey(a)} className="tk-acct-wrap">
              <button className="tk-acct" aria-current={filter.account === accountKey(a)} onClick={() => setFilter({ ...filter, account: accountKey(a) })} title={a.error ?? undefined}>
                <Mark kind={a.kind} />
                <span>{trackerInfo(a.kind).label}<small>{a.login ?? a.host}</small></span>
                {a.error ? <CircleAlert size={16} className="tk-err" aria-label="Couldn't refresh" /> : <b>{a.taskCount}</b>}
              </button>
              {trackerInfo(a.kind).picks && <button className="link-btn" onClick={() => setPicking(a)}>Choose {trackerInfo(a.kind).picks}</button>}
            </div>
          ))}
          <p className="tk-rail-head">Connect</p>
          {TRACKERS.map((t) => <button key={t.kind} className="tk-acct tk-add" onClick={() => setConnect(t)}><Mark kind={t.kind} size={20} /><span>{t.label}</span><Plus size={15} aria-hidden /></button>)}
        </nav>
        <div className="tk-list" role="list">
          {error && <p className="form-error" role="alert">{error}</p>}
          {(accounts ?? []).filter((a) => a.error && (filter.account === "all" || filter.account === accountKey(a))).map((a) => (
            <p key={accountKey(a)} className="tk-banner" role="status"><CircleAlert size={16} aria-hidden /> {trackerInfo(a.kind).label}: {a.error === "token rejected" ? "the saved token was rejected. Connect it again." : `couldn't refresh (${a.error}).`}{a.taskCount > 0 && " Showing the last list."}</p>
          ))}
          {shown.length === 0 && accounts && <p className="tk-none">{accounts.length === 0 ? "Pick a tracker on the left to bring in the tasks assigned to you." : tasks.length === 0 ? "Nothing assigned to you." : "No task matches."}</p>}
          {groupTasks(shown).map((g) => (
            <section key={g.category}>
              <h2 className="tk-group">{GROUP[g.category]} <span>{g.tasks.length}</span></h2>
              {g.tasks.map((t) => <Row key={t.id} task={t} selected={t.id === selected} onSelect={() => setSelected(t.id === selected ? null : t.id)} />)}
            </section>
          ))}
        </div>
        {task && <Detail task={task} onClose={() => setSelected(null)} />}
      </div>
      {connect && <Connect info={connect} onClose={() => setConnect(null)} onSaved={(a) => { setConnect(null); if (trackerInfo(a.kind).picksRequired) setPicking(a); }} />}
      {creating && accounts && <NewTask accounts={accounts} onClose={() => setCreating(false)} />}
      {picking && <Picker account={picking} onClose={() => setPicking(null)} />}
    </div>
  );
}

function Row({ task: t, selected, onSelect }: { task: Task; selected: boolean; onSelect: () => void }) {
  const due = t.due ? dueLabel(t.due) : null;
  return (
    <button className="tk-row" role="listitem" aria-current={selected} onClick={onSelect}>
      <Mark kind={t.kind} size={20} />
      <code className="tk-key">{t.key}</code>
      <span className="tk-title">{t.title}</span>
      {t.project && <span className="tk-project">{t.project}</span>}
      <span className="badge" data-kind={t.category === "doing" ? "accent" : undefined}>{t.status}</span>
      {due && <span className="tk-due" data-overdue={due.overdue}>{due.text}</span>}
    </button>
  );
}

function Detail({ task: t, onClose }: { task: Task; onClose: () => void }) {
  const { active } = usePanelsContext();
  const folders = useAllFolders().filter((f) => f.panelId === active?.id);
  const [error, setError] = useState<string | null>(null);
  const ask = async () => {
    try {
      await api("POST /api/conversations", { body: { panelId: active!.id, folderIds: [folders[0]!.id], prompt: taskPrompt(t), x: Math.round(Math.random() * 400), y: Math.round(Math.random() * 300) } });
      location.hash = "#/canvas";
    } catch (err) { setError((err as Error).message); }
  };
  const fields: [string, string | null][] = [["Status", t.status], ["Project", t.project], ["Assignee", t.assignee], ["Priority", t.priority], ["Due", t.due ? dueLabel(t.due).text : null], ["Updated", t.updatedAt ? `${ago(t.updatedAt)} ago` : null]];
  return (
    <aside className="tk-detail" aria-label="Task">
      <button className="tk-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
      <p className="tk-detail-key"><Mark kind={t.kind} size={20} /> {trackerInfo(t.kind).label} · <code>{t.key}</code></p>
      <h2>{t.title}</h2>
      <dl>{fields.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="tk-actions">
        <ExternalLink href={t.url} className="btn-primary with-icon"><LinkIcon size={16} aria-hidden /> Open in {trackerInfo(t.kind).label}</ExternalLink>
        <button className="btn-ghost with-icon" onClick={ask} disabled={!active || folders.length === 0} title={folders.length ? undefined : "Add a folder to this panel first"}><Sparkles size={16} aria-hidden /> Work on this with Claude</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </aside>
  );
}

function Connect({ info, onClose, onSaved }: { info: TrackerInfo; onClose: () => void; onSaved: (a: TrackerAccount) => void }) {
  const [host, setHost] = useState("");
  const [extra, setExtra] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { kind: info.kind, host: info.host ? host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "") : info.fixedHost, token: token.trim(), ...(extra.trim() && { username: extra.trim() }) };
      onSaved(await api("POST /api/trackers/accounts", { body }));
    } catch (err) { setError((err as Error).message); setBusy(false); }
  };
  return (
    <div className="tk-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="tk-dialog" onSubmit={submit} role="dialog" aria-label={`Connect ${info.label}`}>
        <h2><Mark kind={info.kind} size={28} /> Connect {info.label}</h2>
        <p className="dim">{info.blurb}</p>
        {info.host && <label>{info.host.label}<input value={host} onChange={(e) => setHost(e.target.value)} placeholder={info.host.placeholder} required autoFocus spellCheck={false} /></label>}
        {info.extra && <label>{info.extra.label}<input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder={info.extra.placeholder} required={info.kind === "trello"} spellCheck={false} /></label>}
        <label>{info.secretLabel}<input type="password" value={token} onChange={(e) => setToken(e.target.value)} required minLength={8} autoComplete="off" autoFocus={!info.host} /></label>
        {info.help && <ExternalLink href={info.help} className="link-btn">Where do I find this? ↗</ExternalLink>}
        <p className="dim tk-note">Stored in your macOS keychain. tandem reads the tasks assigned to you, and creates one only when you ask.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="tk-dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={busy}>{busy ? "Checking…" : "Connect"}</button>
        </div>
      </form>
    </div>
  );
}

/** Monday boards / Smartsheet sheets and reports: which ones count as "mine". */
function Picker({ account, onClose }: { account: TrackerAccount; onClose: () => void }) {
  const info = trackerInfo(account.kind);
  const [choices, setChoices] = useState<{ id: string; name: string }[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set(account.scope ?? []));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api("GET /api/trackers/choices/:kind/:host", { params: { kind: account.kind, host: account.host } }).then(setChoices, (err: Error) => setError(err.message));
  }, []);
  const save = () => api("POST /api/trackers/scope", { body: { kind: account.kind, host: account.host, scope: chosen.size ? [...chosen] : null } }).then(onClose, (err: Error) => setError(err.message));
  const toggle = (id: string) => setChosen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  return (
    <div className="tk-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="tk-dialog" role="dialog" aria-label={`Choose ${info.picks}`}>
        <h2><Mark kind={account.kind} size={28} /> Choose {info.picks}</h2>
        <p className="dim">{info.picksRequired ? "Only what you tick is read." : "Tick none to read every board you can see (uses more of your API quota)."}</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        {!choices && !error && <p className="dim">Loading…</p>}
        <ul className="tk-choices">
          {choices?.map((c) => <li key={c.id}><label><input type="checkbox" checked={chosen.has(c.id)} onChange={() => toggle(c.id)} /> {c.name}</label></li>)}
        </ul>
        <div className="tk-dialog-actions">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={save} disabled={info.picksRequired && chosen.size === 0}>Save</button>
        </div>
      </div>
    </div>
  );
}

/** Creates a task in any connected tracker; the list refreshes itself when the tracker has it. */
function NewTask({ accounts, onClose }: { accounts: TrackerAccount[]; onClose: () => void }) {
  const [acct, setAcct] = useState(accountKey(accounts[0]!));
  const [places, setPlaces] = useState<{ id: string; name: string }[] | null>(null);
  const [place, setPlace] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const account = accounts.find((a) => accountKey(a) === acct)!;
  useEffect(() => {
    setPlaces(null); setPlace(""); setError(null);
    api("GET /api/trackers/destinations/:kind/:host", { params: { kind: account.kind, host: account.host } }).then((p) => { setPlaces(p); setPlace(p[0]?.id ?? ""); }, (err: Error) => setError(err.message));
  }, [acct]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const res = await api("POST /api/trackers/tasks", { body: { kind: account.kind, host: account.host, title, destination: place, ...(notes.trim() && { notes }) } });
      setMade(res.url || "created");
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  };
  return (
    <div className="tk-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="tk-dialog" onSubmit={submit} role="dialog" aria-label="New task">
        <h2><Mark kind={account.kind} size={28} /> New task</h2>
        <label>Tracker<select value={acct} onChange={(e) => setAcct(e.target.value)}>{accounts.map((a) => <option key={accountKey(a)} value={accountKey(a)}>{trackerInfo(a.kind).label} · {a.login ?? a.host}</option>)}</select></label>
        <label>Where<select value={place} onChange={(e) => setPlace(e.target.value)} required disabled={!places?.length}>
          {!places ? <option>Loading…</option> : places.length === 0 ? <option>Nothing to add to</option> : places.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select></label>
        <label>Title<input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={500} autoFocus /></label>
        <label>Notes<textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} maxLength={20000} /></label>
        <p className="dim tk-note">It is assigned to you, so it shows up in this list.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        {made && <p role="status">Created. {made.startsWith("http") && <ExternalLink href={made} className="link-btn">Open ↗</ExternalLink>}</p>}
        <div className="tk-dialog-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>{made ? "Close" : "Cancel"}</button>
          {!made && <button className="btn-primary" disabled={busy || !place || !title.trim()}>{busy ? "Creating…" : "Create"}</button>}
        </div>
      </form>
    </div>
  );
}
