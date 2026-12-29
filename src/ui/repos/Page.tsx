import type { Api } from "@shared/api";
import type { Deployment, PullRequest, RepoStatus } from "@shared/types";
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, ExternalLink as LinkIcon, FolderGit2, GitCommit, GitMerge, GitPullRequest, KeyRound, MessagesSquare, MessageSquareText, Plus, RefreshCw, Rocket } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import "../chat/chat.css";
import "../panels/panels.css";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { ExternalLink } from "./ExternalLink";
import { ForgeIcon } from "./ForgeIcon";
import { autoFixOn, setAutoFix } from "./autofix";
import { commitUrl, forgeInfo, repoUrl } from "./forges";
import { groupRepos, inbox, lanes, parsePrHash, pullState, signInNeeded, since, type InboxItem, type RepoGroup } from "./model";
import { Comment, PullView } from "./PullView";
import "./repos.css";
import { useAllFolders } from "./useAllFolders";
import { useRepos } from "./useRepos";

// dev only: `?ghfake=1` serves fixture data (a failing check, bot reviews, deployments); `?ghfake=token` the no-token state
if (import.meta.env.DEV && new URLSearchParams(location.search).has("ghfake")) await import("./fake");

/** `#/repos/<folderId>/pull/<n>` opens one PR; anything else is the repo list. */
export default function ReposPage() {
  const [pr, setPr] = useState(() => parsePrHash(location.hash));
  useEffect(() => {
    const onHash = () => setPr(parsePrHash(location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  return pr ? <PullView key={`${pr.folderId}#${pr.number}`} {...pr} /> : <Repos />;
}

type Nested = Api["GET /api/panels/:id/nested-repos"]["res"];

/** Git repos found inside the panel's plain folders, re-read when its folders change; adding one connects it to the panel. */
function useNested(onAdded: () => void) {
  const { active, folders, addFolders } = usePanelsContext();
  const [found, setFound] = useState<Nested>([]);
  const [error, setError] = useState<string | null>(null);
  const key = folders.map((f) => f.id).join();
  useEffect(() => {
    if (!active) return;
    let stale = false;
    api("GET /api/panels/:id/nested-repos", { params: { id: active.id } }).then((r) => stale || setFound(r), (err: Error) => stale || setError(err.message));
    return () => { stale = true; };
  }, [active?.id, key]);
  const add = async (paths: string[]) => {
    if (!paths.length) return;
    setError(null);
    try { await addFolders(paths); onAdded(); } catch (err) { setError((err as Error).message); }
  };
  const pick = async () => {
    let paths: string[];
    try {
      const { open } = await import("@tauri-apps/plugin-dialog");
      paths = (await open({ directory: true, multiple: true, title: `Connect repos to ${active?.name ?? "this panel"}` })) ?? [];
    } catch { // not in Tauri
      const typed = window.prompt("Full path of the repo folder")?.trim();
      paths = typed ? [typed] : [];
    }
    await add(paths);
  };
  return { found, error, add, pick };
}

function Repos() {
  const { active } = usePanelsContext();
  const folders = useAllFolders();
  const { statuses, error, loading, load } = useRepos();
  const nested = useNested(load);
  const groups = groupRepos(statuses ?? [], folders, active?.id).filter((g) => g.inActivePanel);
  const mine = groups.map((g) => g.status);
  const signIn = signInNeeded(mine);
  const newest = Math.max(0, ...mine.map((s) => s.fetchedAt));

  if (statuses && groups.length === 0 && nested.found.length === 0) {
    return <EmptyState icon={GitPullRequest} title="No repos connected yet"
      text={nested.error ?? "Connect a repo to see its pull requests, checks and deployments here. Works with GitHub, GitLab, Bitbucket, Azure DevOps, Gitea and AWS CodeCommit."}
      action="Connect repo…" onAction={nested.pick} />;
  }

  // repos that can't be read yet are listed in the sign-in banner, not as empty cards
  const shown = groups.filter((g) => g.status.fetchedAt > 0 || !["no token", "token rejected"].includes(g.status.error ?? ""));
  return (
    <div className="gh">
      <header className="page-head">
        <div className="page-head-in">
          <div>
            <h1>Repos</h1>
            <p className="page-sub">
              {groups.length} repo{groups.length === 1 ? "" : "s"}{newest > 0 && `, updated ${since(newest)}`}
            </p>
          </div>
          <span className="fill" />
          <button className="btn-ghost with-icon" onClick={load} disabled={loading}>
            <RefreshCw size={18} aria-hidden className={loading ? "spin" : undefined} /> Refresh
          </button>
          <button className="btn-ghost with-icon" onClick={nested.pick} title={`Connect another repo folder to ${active?.name ?? "this panel"}`}>
            <Plus size={18} aria-hidden /> Connect repo…
          </button>
        </div>
      </header>
      <div className="page-body">
        {(error ?? nested.error) && <p className="form-error" role="alert">{error ?? nested.error}</p>}
        {nested.found.length > 0 && (
          <section className="gh-found" aria-label="Repos found in your folders">
            <h2>Found in this panel's folders</h2>
            <p className="dim">Connect one to follow its pull requests, checks and deployments. You may need to sign in after that.</p>
            <ul>
              {nested.found.map((r) => (
                <li key={r.path}>
                  <ForgeIcon forge={r.remote.forge} size={18} />
                  <b>{r.remote.repo}</b>
                  <span className="dim" title={r.path}><FolderGit2 size={14} aria-hidden /> {r.name}</span>
                  <span className="fill" />
                  <button className="btn-ghost with-icon" onClick={() => void nested.add([r.path])}><Plus size={16} aria-hidden /> Connect</button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {signIn.length > 0 && (
          <div className="gh-token" role="status">
            <KeyRound size={18} aria-hidden className="gh-token-icon" />
            <div className="gh-token-body">
              <h2>Sign in to {signIn.length === 1 ? forgeInfo(signIn[0]!.forge).label : "your code hosts"} to see your pull requests</h2>
              <ul className="gh-signin">
                {signIn.map((h) => (
                  <li key={`${h.forge}:${h.host}`}>
                    <ForgeIcon forge={h.forge} size={18} /> <b>{forgeInfo(h.forge).label}</b> <code>{h.host}</code>
                    {h.rejected && <span className="badge" data-kind="err">Sign-in expired or refused</span>}
                    <span className="dim">{groups.filter((g) => g.status.forge === h.forge && g.status.host === h.host).map((g) => g.repo).join(", ")}</span>
                  </li>
                ))}
              </ul>
              <a className="btn-primary" href="#/settings/hosts">Sign in</a>
            </div>
          </div>
        )}
        <Inbox items={inbox(shown.map((g) => g.status))} />
        {shown.map((g) => (
          <Repo key={g.key} group={g} />
        ))}
      </div>
    </div>
  );
}

function Repo({ group }: { group: RepoGroup }) {
  const s = group.status;
  return (
    <section className="gh-repo" aria-label={group.repo}>
      <header className="gh-repo-head">
        <span className="gh-forge" title={`${forgeInfo(s.forge).label}, ${s.host}`}><ForgeIcon forge={s.forge} size={22} /></span>
        <h2><ExternalLink href={repoUrl(s)}>{group.repo}</ExternalLink></h2>
        {s.fetchedAt > 0 && !s.failingRunsOnDefault.length && <CircleCheck size={16} className="gh-green" role="img" aria-label="No failing checks on the default branch"><title>No failing checks on the default branch</title></CircleCheck>}
        <span className="gh-folders">{group.folders.map((f) => f.name).join(", ")}</span>
        <span className="fill" />
        <AutoFix repo={s.repo} />
      </header>
      {s.error && <RepoError error={s.error} fetchedAt={s.fetchedAt} label={forgeInfo(s.forge).label} />}

      {s.failingRunsOnDefault.length > 0 && (
        <div className="gh-failing" role="alert">
          <h3><CircleAlert size={18} aria-hidden /> {s.failingRunsOnDefault.length} failing check{s.failingRunsOnDefault.length === 1 ? "" : "s"} on the default branch</h3>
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
      )}

      {s.pulls.length > 0 && <>
        <h3 className="gh-sub">Open {forgeInfo(s.forge).change.toLowerCase()}s <span className="dim">{s.pulls.length}</span></h3>
        <ul className="gh-prs">{s.pulls.map((pr) => <PullRow key={pr.number} folderId={s.folderId} prefix={forgeInfo(s.forge).prefix} label={forgeInfo(s.forge).label} pr={pr} />)}</ul>
      </>}
      {s.deployments.length > 0 && <><h3 className="gh-sub">Deployments <span className="dim">{s.deployments.length}</span></h3><Deployments status={s} /></>}
      {s.fetchedAt > 0 && (!s.pulls.length || !s.deployments.length) && (
        <p className="dim gh-none">No {[!s.pulls.length && `open ${forgeInfo(s.forge).change.toLowerCase()}s`, !s.deployments.length && "deployments"].filter(Boolean).join(" or ")}.</p>
      )}
    </section>
  );
}

function RepoError({ error, fetchedAt, label }: { error: string; fetchedAt: number; label: string }) {
  if (error === "no token") return null; // the sign-in banner explains it
  const stale = fetchedAt > 0 ? ` Showing data from ${since(fetchedAt)}.` : "";
  const text = error === "rate limited" ? `${label} is limiting requests. tandem will try again soon.${stale}`
    : error === "token rejected" ? `${label} refused your sign-in. Sign in again.${stale}` : `Couldn't refresh: ${error}.${stale}`;
  return <p className="gh-error" data-kind={error === "rate limited" ? "warn" : "err"} role="status">{text}</p>;
}

function PullRow({ folderId, prefix, label, pr }: { folderId: string; prefix: string; label: string; pr: PullRequest }) {
  const [open, setOpen] = useState(false);
  const state = pullState(pr);
  const bots = pr.comments.filter((c) => c.isBot).length;
  return (
    <li className="gh-pr">
      <div className="gh-pr-top">
        <a href={`#/repos/${folderId}/pull/${pr.number}`} className="gh-pr-title">{pr.title}</a>
        <span className="fill" />
        {state && <span className="badge" data-kind={state.kind}>{state.label}</span>}
      </div>
      <div className="gh-pr-meta">
        <span>{prefix}{pr.number}</span>
        <span>{pr.author}</span>
        <code>{pr.branch}</code>
        <span>updated {since(pr.updatedAt)}</span>
        {pr.comments.length > 0 && (
          <button className="link-btn gh-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
            {pr.comments.length} comment{pr.comments.length === 1 ? "" : "s"}{bots > 0 && `, ${bots} from bots`}
          </button>
        )}
        {pr.convId && <ConvLink id={pr.convId} />}
        <ExternalLink href={pr.url} className="link-btn">Open on {label}</ExternalLink>
      </div>
      {open && <ul className="gh-comments">{pr.comments.map((c) => <Comment key={c.id} c={c} />)}</ul>}
    </li>
  );
}

const DEPLOY_KIND = (s: Deployment["state"]) => (s === "success" ? "ok" : s === "failure" || s === "error" ? "err" : s === "inactive" ? undefined : "warn");

/** One lane per environment: what is live now (commit, branch or tag, message, author, how far behind) and the deploys before it. */
function Deployments({ status }: { status: RepoStatus }) {
  return (
    <div className="gh-lanes">
      {lanes(status.deployments).map((lane) => <Lane key={lane.environment} status={status} environment={lane.environment} list={lane.list} />)}
    </div>
  );
}

function Lane({ status, environment, list }: { status: RepoStatus; environment: string; list: Deployment[] }) {
  const [open, setOpen] = useState(false);
  const [top, ...rest] = list;
  return (
    <section className="gh-lane" aria-label={environment}>
      <header className="gh-lane-head">
        <Rocket size={18} aria-hidden className="dim" />
        <h4>{environment}</h4>
        <span className="badge" data-kind={DEPLOY_KIND(top!.state)}>{top!.state.replace("_", " ")}</span>
        <span className="fill" />
        {top!.url && <ExternalLink href={top!.url} className="link-btn">Open</ExternalLink>}
      </header>
      <DeployRow status={status} d={top!} current />
      {rest.length > 0 && (
        <>
          <button className="link-btn gh-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />} {rest.length} earlier
          </button>
          {open && rest.map((d) => <DeployRow key={d.id} status={status} d={d} />)}
        </>
      )}
    </section>
  );
}

function DeployRow({ status, d, current }: { status: RepoStatus; d: Deployment; current?: boolean }) {
  const short = d.sha.slice(0, 7);
  // a branch when one was deployed; else the tag, or "commit" when the host only knows the commit
  const what = d.branch ?? (d.ref && !d.sha.startsWith(d.ref) && d.ref !== short ? d.ref : null);
  return (
    <div className="gh-deploy" data-current={current || undefined}>
      <div className="gh-deploy-main">
        {d.sha ? <ExternalLink href={commitUrl(status, d.sha)} className="gh-sha" title="Open the commit"><GitCommit size={14} aria-hidden /> {short}</ExternalLink> : null}
        <code className="gh-ref" title={d.branch ? "branch" : what ? "tag" : "no branch"}>{what ?? "No branch"}</code>
        <span className="gh-deploy-msg">{d.message ?? <span className="dim">No commit message</span>}</span>
      </div>
      <div className="gh-deploy-meta dim">
        {d.author && <span>{d.author}</span>}
        <span>{since(d.createdAt)}</span>
        {current && d.behind != null && <span>{d.behind === 0 ? "up to date with the default branch" : `${d.behind} commit${d.behind === 1 ? "" : "s"} behind the default branch`}</span>}
        {d.pull != null && <a href={`#/repos/${status.folderId}/pull/${d.pull}`}>{forgeInfo(status.forge).prefix}{d.pull}</a>}
        {d.convId && <ConvLink id={d.convId} />}
        {!current && <span className="badge" data-kind={DEPLOY_KIND(d.state)}>{d.state.replace("_", " ")}</span>}
      </div>
    </div>
  );
}

/** The conversation that made a commit or pushed a branch. */
function ConvLink({ id }: { id: string }) {
  const panels = usePanelsContext();
  const open = async () => {
    const conv = await api("GET /api/conversations/:id", { params: { id } });
    panels.select(conv.panelId);
    location.hash = `#/canvas/${id}`;
  };
  return <button className="link-btn with-icon gh-conv" onClick={() => void open()} title="Open its conversation"><MessageSquareText size={14} aria-hidden /> Conversation</button>;
}

function AutoFix({ repo }: { repo: string }) {
  const [on, setOn] = useState(() => autoFixOn(repo));
  return (
    <label className="gh-autofix" title="New bot comments go to the conversation that pushed the code. You still check and push.">
      <input type="checkbox" checked={on} onChange={(e) => { setAutoFix(repo, e.target.checked); setOn(e.target.checked); }} /> Fix bot reviews automatically
    </label>
  );
}

const INBOX_ICON = { check: CircleAlert, threads: MessagesSquare, deploy: Rocket, merge: GitMerge } as const;
const INBOX_ACTION = { check: "Review failure", threads: "Review threads", deploy: "Open commit", merge: "Review and merge" } as const;

/** What needs a decision across this panel's repos, each with the one action that settles it. */
function Inbox({ items }: { items: InboxItem[] }) {
  if (!items.length) return null;
  return (
    <section className="gh-inbox" aria-label="Needs you">
      <h2>Needs you <span className="dim">{items.length}</span></h2>
      <ul>
        {items.map((i) => {
          const Icon = INBOX_ICON[i.kind];
          return (
            <li key={i.key} data-kind={i.kind}>
              <Icon size={18} aria-hidden />
              <span className="gh-inbox-text"><b>{i.repo}</b> {i.title} <span className="dim">{i.detail}</span></span>
              <span className="fill" />
              {i.convId && <ConvLink id={i.convId} />}
              {i.link.startsWith("#") ? <a className="btn-ghost with-icon" href={i.link}>{INBOX_ACTION[i.kind]}</a>
                : <ExternalLink className="btn-ghost with-icon" href={i.link}>{INBOX_ACTION[i.kind]}</ExternalLink>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
