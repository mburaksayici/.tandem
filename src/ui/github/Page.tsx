import type { Deployment, Folder, GitHubRepoStatus, PullRequest, ReviewComment } from "@shared/types";
import { Bot, ChevronDown, ChevronRight, CircleAlert, CircleCheck, CircleDot, ExternalLink as LinkIcon, GitPullRequest, KeyRound, RefreshCw, Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import { Streamdown } from "streamdown";
import "../chat/chat.css";
import { api, subscribe } from "../lib/api";
import "../panels/panels.css";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { ExternalLink } from "./ExternalLink";
import "./github.css";
import { checkSummary, groupRepos, since, tokenProblem, type RepoGroup } from "./model";

// dev only: `?ghfake=1` serves fixture data (a failing check, bot reviews, deployments); `?ghfake=token` the no-token state
if (import.meta.env.DEV && new URLSearchParams(location.search).has("ghfake")) await import("./fake");

/** Folders of every panel: repos come from all panels, the panels context only loads the active one's. */
export function useAllFolders() {
  const { panels } = usePanelsContext();
  const [folders, setFolders] = useState<Folder[]>([]);
  const ids = panels.map((p) => p.id).join();
  useEffect(() => {
    let stale = false;
    Promise.all(panels.map((p) => api("GET /api/panels/:id/folders", { params: { id: p.id } }))).then(
      (lists) => stale || setFolders(lists.flat()),
      (err: Error) => console.error("[github] folders failed:", err),
    );
    return () => { stale = true; };
  }, [ids]);
  return folders;
}

function useGitHub() {
  const [statuses, setStatuses] = useState<GitHubRepoStatus[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    api("GET /api/github").then((s) => { setStatuses(s); setError(null); }, (err: Error) => setError(err.message)).finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    return subscribe((e) => {
      if (e.type === "github.updated") setStatuses((prev) => [...(prev ?? []).filter((s) => s.folderId !== e.status.folderId), e.status]);
    });
  }, []);
  return { statuses, error, loading, load };
}

export default function GitHubPage() {
  const { active } = usePanelsContext();
  const folders = useAllFolders();
  const { statuses, error, loading, load } = useGitHub();
  const groups = groupRepos(statuses ?? [], folders, active?.id);
  const problem = tokenProblem(statuses ?? []);
  const newest = Math.max(0, ...(statuses ?? []).map((s) => s.fetchedAt));

  if (statuses && statuses.length === 0) {
    return <EmptyState icon={GitPullRequest} title="No GitHub repos yet"
      text="Connect a folder whose git remote is on GitHub. Its pull requests, CI failures, review comments and deployments show up here."
      action="Refresh" onAction={load} />;
  }

  const firstOther = groups.findIndex((g) => !g.inActivePanel);
  return (
    <div className="gh">
      <header className="page-head">
        <div className="page-head-in">
          <div>
            <h1>GitHub</h1>
            <p className="page-sub">
              {groups.length} repo{groups.length === 1 ? "" : "s"}{newest > 0 && <> · checked {since(newest)}</>}
            </p>
          </div>
          <span className="fill" />
          <button className="btn-ghost with-icon" onClick={load} disabled={loading}>
            <RefreshCw size={18} aria-hidden className={loading ? "spin" : undefined} /> Refresh
          </button>
        </div>
      </header>
      <div className="page-body">
        {error && <p className="form-error" role="alert">{error}</p>}
        {problem !== null && <TokenForm message={problem} repos={groups.map((g) => g.repo)} />}
        {groups.map((g, i) => (
          <div key={g.repo}>
            {i === firstOther && firstOther > 0 && <h2 className="gh-divider">Other panels</h2>}
            {(problem === null || g.status.fetchedAt > 0) && <Repo group={g} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function TokenForm({ message, repos }: { message: string; repos: string[] }) {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("POST /api/github/token", { body: { token: token.trim() } });
      setToken("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="gh-token" onSubmit={save}>
      <KeyRound size={22} aria-hidden className="gh-token-icon" />
      <div className="gh-token-body">
        <h2>Connect GitHub</h2>
        <p>
          {message || "AIDE reads pull requests, checks and deployments with a GitHub token."} It is checked with GitHub, kept in the macOS keychain, and never shown again.
          {repos.length > 0 && <> Repos waiting: <strong>{repos.join(", ")}</strong>.</>}
        </p>
        <div className="gh-token-row">
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder="ghp_… or github_pat_…"
            aria-label="GitHub token" autoComplete="off" spellCheck={false} />
          <button className="btn-primary" disabled={busy || token.trim().length < 10}>{busy ? "Checking…" : "Save token"}</button>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
    </form>
  );
}

function Repo({ group }: { group: RepoGroup }) {
  const s = group.status;
  return (
    <section className="gh-repo" aria-label={group.repo}>
      <header className="gh-repo-head">
        <h2><ExternalLink href={`https://github.com/${group.repo}`}>{group.repo}</ExternalLink></h2>
        <span className="gh-folders">{group.folders.map((f) => f.name).join(" · ")}</span>
        <span className="fill" />
        {s.fetchedAt > 0 && <span className="dim">checked {since(s.fetchedAt)}</span>}
      </header>
      {s.error && <RepoError error={s.error} fetchedAt={s.fetchedAt} />}

      {s.failingRunsOnDefault.length > 0 ? (
        <div className="gh-failing" role="alert">
          <h3><CircleAlert size={20} aria-hidden /> {s.failingRunsOnDefault.length} failing check{s.failingRunsOnDefault.length === 1 ? "" : "s"} on the default branch</h3>
          <ul>
            {s.failingRunsOnDefault.map((c) => (
              <li key={c.id}>
                <ExternalLink href={c.url} className="gh-check">{c.name}</ExternalLink>
                <span className="dim">{c.conclusion?.replace("_", " ")}</span>
                <code className="dim">{c.headSha.slice(0, 7)}</code>
              </li>
            ))}
          </ul>
        </div>
      ) : s.fetchedAt > 0 && (
        <p className="gh-green"><CircleCheck size={18} aria-hidden /> No failing checks on the default branch</p>
      )}

      <h3 className="gh-sub">Open pull requests <span className="dim">{s.pulls.length}</span></h3>
      {s.pulls.length === 0 ? <p className="dim gh-none">None open.</p> : (
        <ul className="gh-prs">{s.pulls.map((pr) => <PullRow key={pr.number} pr={pr} />)}</ul>
      )}

      <h3 className="gh-sub">Deployments <span className="dim">{s.deployments.length}</span></h3>
      {s.deployments.length === 0 ? <p className="dim gh-none">No deployments.</p> : <Deployments list={s.deployments} />}
    </section>
  );
}

function RepoError({ error, fetchedAt }: { error: string; fetchedAt: number }) {
  if (error === "no token") return null; // the token form explains it
  const stale = fetchedAt > 0 ? ` Showing data from ${since(fetchedAt)}.` : "";
  const text = error === "rate limited" ? `GitHub rate limit reached. AIDE retries on its own.${stale}`
    : error === "token rejected" ? "GitHub rejected the token." : `Couldn't refresh: ${error}.${stale}`;
  return <p className="gh-error" data-kind={error === "rate limited" ? "warn" : "err"} role="status">{text}</p>;
}

const DECISION = {
  approved: { label: "Approved", kind: "ok" },
  changes_requested: { label: "Changes requested", kind: "err" },
  review_required: { label: "Review required", kind: "warn" },
} as const;

function PullRow({ pr }: { pr: PullRequest }) {
  const [open, setOpen] = useState(false);
  const sum = checkSummary(pr.checks);
  const bots = pr.comments.filter((c) => c.isBot).length;
  const decision = pr.reviewDecision ? DECISION[pr.reviewDecision] : null;
  return (
    <li className="gh-pr">
      <div className="gh-pr-top">
        <span className="gh-pr-num">#{pr.number}</span>
        <ExternalLink href={pr.url} className="gh-pr-title">{pr.title}</ExternalLink>
        {pr.draft && <span className="badge">Draft</span>}
        {decision && <span className="badge" data-kind={decision.kind}>{decision.label}</span>}
        <span className="fill" />
        {pr.checks.length > 0 && (
          <span className="gh-sum" aria-label={`${sum.pass} passing, ${sum.fail} failing, ${sum.pending} pending checks`}>
            {sum.fail > 0 && <span data-kind="err"><CircleAlert size={16} aria-hidden />{sum.fail}</span>}
            {sum.pending > 0 && <span data-kind="warn"><CircleDot size={16} aria-hidden />{sum.pending}</span>}
            {sum.pass > 0 && <span data-kind="ok"><CircleCheck size={16} aria-hidden />{sum.pass}</span>}
          </span>
        )}
      </div>
      <div className="gh-pr-meta">
        <span>{pr.author}</span>
        <code>{pr.branch}</code>
        <span>updated {since(pr.updatedAt)}</span>
        {pr.comments.length > 0 && (
          <button className="link-btn gh-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
            {pr.comments.length} comment{pr.comments.length === 1 ? "" : "s"}{bots > 0 && ` · ${bots} from bots`}
          </button>
        )}
      </div>
      {open && <ul className="gh-comments">{pr.comments.map((c) => <Comment key={c.id} c={c} />)}</ul>}
    </li>
  );
}

function Comment({ c }: { c: ReviewComment }) {
  return (
    <li className="gh-comment" data-bot={c.isBot || undefined}>
      <div className="gh-comment-head">
        {c.isBot && <span className="badge" data-kind="bot"><Bot size={14} aria-hidden /> Bot</span>}
        <strong>{c.author}</strong>
        {c.path && <code className="dim">{c.path}</code>}
        <span className="fill" />
        <span className="dim">{since(c.createdAt)}</span>
        <ExternalLink href={c.url} className="icon-btn" title="Open on GitHub"><LinkIcon size={16} aria-label="Open on GitHub" /></ExternalLink>
      </div>
      {c.body.trim() ? (
        <div className="prose gh-body">
          <Streamdown mode="static" controls={false} components={{ a: ({ href, children }) => <ExternalLink href={href}>{children}</ExternalLink> }}>{c.body}</Streamdown>
        </div>
      ) : <p className="dim gh-body">Reviewed without a comment.</p>}
    </li>
  );
}

function Deployments({ list }: { list: Deployment[] }) {
  const kind = (s: Deployment["state"]) => (s === "success" ? "ok" : s === "failure" || s === "error" ? "err" : s === "inactive" ? undefined : "warn");
  return (
    <table className="gh-deploys">
      <thead><tr><th>Environment</th><th>State</th><th>Ref</th><th>When</th><th /></tr></thead>
      <tbody>
        {list.map((d) => (
          <tr key={d.id}>
            <td><Rocket size={16} aria-hidden className="dim" /> {d.environment}</td>
            <td><span className="badge" data-kind={kind(d.state)}>{d.state.replace("_", " ")}</span></td>
            <td><code>{d.ref}</code></td>
            <td className="dim">{since(d.createdAt)}</td>
            <td>{d.url && <ExternalLink href={d.url} className="link-btn">Open</ExternalLink>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
