import { Loading } from "../shell/Loading";
import type { ReviewComment } from "@shared/types";
import { ArrowLeft, Bot, Check, CircleAlert, CircleCheck, CircleDot, Copy, ExternalLink as LinkIcon, FileDiff, GitCommit, GitMerge, GitPullRequest, MessageSquare, RefreshCw, Sparkles, Tag, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { Streamdown } from "streamdown";
import { api, subscribe } from "../lib/api";
import { ExternalLink } from "./ExternalLink";
import { ForgeIcon } from "./ForgeIcon";
import { forgeInfo } from "./forges";
import { checkSummary, since } from "./model";
import { FixBar, Threads, useFixer, type Pull } from "./Threads";

const Markdown = ({ text }: { text: string }) => (
  <div className="prose gh-body">
    <Streamdown mode="static" controls={false} tableMaxHeight={0} components={{ a: ({ href, children }) => <ExternalLink href={href}>{children}</ExternalLink> }}>{text}</Streamdown>
  </div>
);

export function Comment({ c }: { c: ReviewComment }) {
  return (
    <li className="gh-comment" data-bot={c.isBot || undefined}>
      <div className="gh-comment-head">
        {c.isBot && <span className="badge" data-kind="bot"><Bot size={14} aria-hidden /> Bot</span>}
        <strong>{c.author}</strong>
        {c.path && <code className="dim">{c.path}</code>}
        <span className="fill" />
        <span className="dim">{since(c.createdAt)}</span>
        <ExternalLink href={c.url} className="icon-btn" title="Open on the code host"><LinkIcon size={16} aria-label="Open on the code host" /></ExternalLink>
      </div>
      {c.body.trim() ? <Markdown text={c.body} /> : <p className="dim gh-body">Reviewed without a comment.</p>}
    </li>
  );
}

const STATE = {
  open: { label: "Open", kind: "ok", icon: GitPullRequest },
  draft: { label: "Draft", kind: undefined, icon: GitPullRequest },
  merged: { label: "Merged", kind: "accent", icon: GitMerge },
  closed: { label: "Closed", kind: "err", icon: GitPullRequest },
} as const;

type Tab = "summary" | "timeline" | "code";

/** One PR: header with branch and size, then Summary / Timeline / Code; merge, comment, and hand threads or red checks to an agent from here. */

export function PullView({ folderId, number }: { folderId: string; number: number }) {
  const [pr, setPr] = useState<Pull | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("summary");
  const params = { folderId, number: String(number) };
  const load = () => {
    setLoading(true);
    api("GET /api/repos/:folderId/pulls/:number", { params }).then((p) => { setPr(p); setError(null); }, (err: Error) => setError(err.message)).finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    // the poller saw this repo change (new check result, push, comment): refetch the open PR
    return subscribe((e) => { if (e.type === "repo.updated" && e.status.folderId === folderId) load(); });
  }, [folderId, number]);

  const back = <a className="link-btn gh-back" href="#/repos"><ArrowLeft size={16} aria-hidden /> Repos</a>;
  if (!pr) return (
    <div className="gh"><div className="page-body pr-body">{back}{error ? <p className="form-error" role="alert">{error}</p> : <Loading label={`Loading #${number}`} />}</div></div>
  );

  const info = forgeInfo(pr.forge);
  const state = STATE[pr.state];
  const sum = checkSummary(pr.checks);
  return (
    <div className="gh">
      <header className="page-head pr-head">
        <div className="pr-head-in">
          <div className="pr-row">
            {back}
            <span className="dim">/</span>
            <ForgeIcon forge={pr.forge} size={18} />
            <ExternalLink href={pr.url} className="pr-ref">{pr.repo} {info.prefix}{pr.number}</ExternalLink>
            <span className="fill" />
            <span className="badge" data-kind={state.kind}><state.icon size={14} aria-hidden /> {state.label}</span>
            <button className="icon-btn" onClick={load} disabled={loading} aria-label="Refresh" title="Refresh"><RefreshCw size={18} aria-hidden className={loading ? "spin" : undefined} /></button>
          </div>
          <h1 className="pr-title">{pr.title}</h1>
          <div className="pr-row dim">
            <span><b className="pr-author">{pr.author}</b> · updated {since(pr.updatedAt)}</span>
            <span className="fill" />
            <CopyCode text={info.checkout(pr.number, pr.head)} />
          </div>
          <div className="pr-row">
            <code className="pr-branch">{pr.base} ← {pr.head}</code>
            <span className="fill" />
            <span className="pr-size"><FileDiff size={16} aria-hidden /> {pr.changedFiles} files <span className="add">+{pr.additions}</span> <span className="del">−{pr.deletions}</span></span>
          </div>
          <div className="pr-row">
            <div className="seg" role="tablist">
              {(["summary", "timeline", "code"] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t[0]!.toUpperCase() + t.slice(1)}</button>
              ))}
            </div>
            <span className="fill" />
            <span className="gh-sum dim">
              {pr.checks.length === 0 ? "No checks reported" : <>
                {sum.fail > 0 && <span data-kind="err"><CircleAlert size={16} aria-hidden />{sum.fail}</span>}
                {sum.pending > 0 && <span data-kind="warn"><CircleDot size={16} aria-hidden />{sum.pending}</span>}
                {sum.pass > 0 && <span data-kind="ok"><CircleCheck size={16} aria-hidden />{sum.pass}</span>}
              </>}
            </span>
          </div>
        </div>
      </header>
      <div className="page-body pr-body">
        {error && <p className="form-error" role="alert">{error}</p>}
        {tab === "summary" && <Summary pr={pr} params={params} onChanged={load} />}
        {tab === "timeline" && <Timeline pr={pr} />}
        {tab === "code" && <Code pr={pr} />}
      </div>
    </div>
  );
}

function CopyCode({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button className="pr-copy" title="Copy" onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })}>
      <code>{text}</code>{done ? <Check size={14} aria-label="Copied" /> : <Copy size={14} aria-hidden />}
    </button>
  );
}

function Summary({ pr, params, onChanged }: { pr: Pull; params: { folderId: string; number: string }; onChanged: () => void }) {
  const fixer = useFixer(pr, params, onChanged);
  return (
    <>
      {pr.state !== "merged" && pr.state !== "closed" && <FixBar pr={pr} fixer={fixer} />}
      <dl className="pr-facts">
        <dt><Users size={16} aria-hidden /> Reviewers</dt><dd>{pr.reviewers.join(", ") || "None"}{pr.reviewDecision && <span className="dim"> · {pr.reviewDecision.replace("_", " ")}</span>}</dd>
        <dt><Tag size={16} aria-hidden /> Labels</dt><dd>{pr.labels.length ? pr.labels.map((l) => <span key={l} className="badge">{l}</span>) : "None"}</dd>
      </dl>
      <h3 className="gh-sub">Description</h3>
      {pr.body.trim() ? <Markdown text={pr.body} /> : <p className="dim">No description.</p>}

      <h3 className="gh-sub">Checks <span className="dim">{pr.checks.length}</span></h3>
      {pr.checks.length === 0 ? <p className="dim">No checks reported.</p> : (
        <ul className="pr-checks">
          {pr.checks.map((c) => {
            const kind = c.status !== "completed" ? "warn" : c.conclusion === "success" || c.conclusion === "skipped" || c.conclusion === "neutral" ? "ok" : "err";
            const Icon = kind === "ok" ? CircleCheck : kind === "warn" ? CircleDot : CircleAlert;
            return (
              <li key={c.id} data-kind={kind}>
                <Icon size={16} aria-hidden />
                <ExternalLink href={c.url}>{c.name}</ExternalLink>
                <span className="dim">{c.status === "completed" ? c.conclusion?.replace("_", " ") : c.status.replace("_", " ")}</span>
                {kind === "err" && pr.state !== "merged" && (
                  <button className="btn-ghost with-icon" disabled={fixer.busy} onClick={() => void fixer.fixCheck(c)} title="Send the end of its log to the agent">
                    <Sparkles size={16} aria-hidden /> Fix with agent
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Threads pr={pr} params={params} fixer={fixer} onChanged={onChanged} />
      {pr.state !== "merged" && <CommentBox params={params} onDone={onChanged} />}
      {(pr.state === "open" || pr.state === "draft") && <MergeBox pr={pr} params={params} onDone={onChanged} />}
    </>
  );
}

function CommentBox({ params, onDone }: { params: Record<string, string>; onDone: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("POST /api/repos/:folderId/pulls/:number/comments", { params, body: { body } });
      setBody("");
      onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="pr-box" onSubmit={send}>
      <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Leave a comment (markdown)" aria-label="Comment" rows={3} />
      <div className="pr-row">
        {error && <p className="form-error" role="alert">{error}</p>}
        <span className="fill" />
        <button className="btn-ghost with-icon" disabled={busy || !body.trim()}><MessageSquare size={16} aria-hidden /> {busy ? "Posting…" : "Comment"}</button>
      </div>
    </form>
  );
}

const METHODS = { squash: "Squash and merge", merge: "Create a merge commit", rebase: "Rebase and merge" } as const;

function MergeBox({ pr, params, onDone }: { pr: Pull; params: Record<string, string>; onDone: () => void }) {
  const [method, setMethod] = useState<keyof typeof METHODS>("squash");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const merge = async () => {
    if (!confirm) return setConfirm(true); // merging is not undoable from here: one extra click
    setBusy(true);
    setError(null);
    try {
      await api("POST /api/repos/:folderId/pulls/:number/merge", { params, body: { method } });
      onDone();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); setConfirm(false); }
  };
  const blocked = pr.state === "draft" ? `Draft: mark it ready for review on ${forgeInfo(pr.forge).label} first.` : pr.mergeable === "conflicting" ? "This branch has conflicts with " + pr.base + "." : null;
  const failing = checkSummary(pr.checks).fail;
  return (
    <section className="pr-box pr-merge" data-kind={blocked ? "err" : failing ? "warn" : "ok"}>
      <GitMerge size={18} aria-hidden />
      <div className="pr-merge-text">
        <b>{blocked ?? (failing ? `${failing} check${failing === 1 ? "" : "s"} failing` : "Ready to merge")}</b>
        <span className="dim">into <code>{pr.base}</code>{pr.mergeable === "unknown" && ` · ${forgeInfo(pr.forge).label} has not reported conflicts yet`}</span>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <select value={method} onChange={(e) => { setMethod(e.target.value as keyof typeof METHODS); setConfirm(false); }} aria-label="Merge method" disabled={!!blocked}>
        {Object.entries(METHODS).filter(([k]) => pr.forge !== "gitlab" || k !== "rebase").map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <button className="btn-primary" disabled={!!blocked || busy} onClick={() => void merge()} onBlur={() => setConfirm(false)}>
        {busy ? "Merging…" : confirm ? "Confirm merge" : "Merge"}
      </button>
    </section>
  );
}

const TL_ICON = { commit: GitCommit, comment: MessageSquare, review: Users, event: GitMerge } as const;

function Timeline({ pr }: { pr: Pull }) {
  if (!pr.timeline.length) return <p className="dim">Nothing yet.</p>;
  return (
    <ol className="pr-timeline">
      {pr.timeline.map((e, i) => {
        const Icon = TL_ICON[e.kind];
        return (
          <li key={i} data-kind={e.kind}>
            <Icon size={16} aria-hidden className="pr-tl-icon" />
            <div className="pr-tl-main">
              <div className="pr-row"><b>{e.author}</b>{e.kind !== "comment" && <span className={e.kind === "commit" ? "pr-tl-commit" : undefined}>{e.kind === "commit" ? e.text : e.text.split(":")[0]}</span>}
                <span className="fill" /><span className="dim">{since(e.at)}</span>
                {e.url && <ExternalLink href={e.url} className="icon-btn" title="Open on the code host"><LinkIcon size={14} aria-label="Open on the code host" /></ExternalLink>}
              </div>
              {e.kind === "comment" && <Markdown text={e.text} />}
              {e.kind === "review" && e.text.includes(": ") && <Markdown text={e.text.slice(e.text.indexOf(": ") + 2)} />}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const lineKind = (l: string) => (l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : undefined);

function Code({ pr }: { pr: Pull }) {
  if (!pr.files.length) return <p className="dim">No changed files.</p>;
  return (
    <>
      {pr.files.length < pr.changedFiles && <p className="dim">Showing the first {pr.files.length} of {pr.changedFiles} files. <ExternalLink href={pr.url}>All on {forgeInfo(pr.forge).label}</ExternalLink></p>}
      {pr.files.map((f, i) => (
        <details key={f.path} className="pr-file" open={i < 20}>
          <summary>
            <code className="pr-file-path">{f.path}</code>
            <span className="dim">{f.status}</span>
            <span className="fill" />
            <span className="add">+{f.additions}</span> <span className="del">−{f.deletions}</span>
          </summary>
          {f.patch === null ? <p className="dim pr-file-none">Binary or too large to show.</p> : (
            <pre className="code-box diff-box">{f.patch.split("\n").map((l, k) => <div key={k} className={lineKind(l)}>{l || " "}</div>)}</pre>
          )}
        </details>
      ))}
    </>
  );
}
