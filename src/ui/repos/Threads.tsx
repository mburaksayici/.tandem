// A PR's review threads and the hand-off to an agent: pick threads (or a red check), fix them in a conversation on the PR branch,
// then push and reply "Fixed in <sha>" on each. Every agent, every code host; the push is always the user's click.
import type { AgentKind, CheckRun, ForgeKind, PullDetail, ReviewThread } from "@shared/types";
import { Bot, Check, CheckCheck, ChevronDown, ChevronRight, EyeOff, MessageSquare, Send, Sparkles, UploadCloud, Wrench } from "lucide-react";
import { useState } from "react";
import { AGENTS, agentOf } from "../chat/agents";
import { api } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";
import { getSettings } from "../settings/store";
import { checkPrompt, fixKey, getFix, setFix, threadsPrompt, type Fix } from "./fix";
import { forgeInfo } from "./forges";
import { checkSummary } from "./model";
import { Comment } from "./PullView";

export type Pull = PullDetail & { forge: ForgeKind; host: string; convId: string | null };
type Params = { folderId: string; number: string };

const DISMISSED = "tandem.dismissedThreads";
const dismissed = (): Set<string> => { try { return new Set(JSON.parse(localStorage.getItem(DISMISSED) ?? "[]")); } catch { return new Set(); } };
const isNit = (t: ReviewThread) => /nitpick|\bnit\b|🧹/i.test(t.comments[0]?.body.slice(0, 300) ?? "");

/** Where a fix runs: a new conversation in a checkout of the PR branch, or the conversation that pushed it. */
export function useFixer(pr: Pull, params: Params, onChanged: () => void) {
  const key = fixKey(params.folderId, pr.number);
  const [agent, setAgent] = useState<AgentKind>(() => getSettings().defaultAgent);
  const [target, setTarget] = useState<"new" | "linked">(pr.convId ? "linked" : "new");
  const [fix, setFixState] = useState<Fix | null>(() => getFix(key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = (f: Fix | null) => { setFix(key, f); setFixState(f); };
  const head = { repo: pr.repo, number: pr.number, title: pr.title, head: pr.head };

  async function start(prompt: string, threadIds: string[]) {
    setBusy(true);
    setError(null);
    try {
      let convId: string, folderId: string;
      if (target === "linked" && pr.convId) {
        const conv = await api("GET /api/conversations/:id", { params: { id: pr.convId } });
        if (conv.status === "closed") await api("POST /api/conversations/:id/reopen", { params: { id: conv.id } });
        await api("POST /api/conversations/:id/messages", { params: { id: conv.id }, body: { prompt } });
        convId = conv.id;
        folderId = conv.folderIds[0]!;
      } else {
        const { folder } = await api("POST /api/repos/:folderId/pulls/:number/workspace", { params });
        const s = getSettings();
        const model = agent === s.defaultAgent ? s.defaultModel : agentOf(agent).models[0]!.id;
        const conv = await api("POST /api/conversations", { body: { panelId: folder.panelId, folderIds: [folder.id], prompt, agent, model, permissionMode: s.defaultMode, x: 0, y: 0 } });
        convId = conv.id;
        folderId = folder.id;
      }
      const prev = getFix(key);
      save({ convId, folderId, threadIds: [...new Set([...(prev?.convId === convId ? prev.threadIds : []), ...threadIds])], at: Date.now() });
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return {
    agent, setAgent, target, setTarget, fix, busy, error,
    fixThreads: (threads: ReviewThread[]) => start(threadsPrompt(head, threads), threads.map((t) => t.id)),
    async fixCheck(check: CheckRun) {
      const log = await api("GET /api/repos/:folderId/checks/:checkId/log", { params: { folderId: params.folderId, checkId: String(check.id) } }).then((r) => r.log, () => null);
      await start(checkPrompt(head, check, log), []);
    },
    async pushReply(resolve: boolean) {
      if (!fix) return;
      setBusy(true);
      setError(null);
      try {
        const r = await api("POST /api/repos/:folderId/pulls/:number/push-reply", { params, body: { folderId: fix.folderId, threadIds: fix.threadIds, resolve } });
        if (r.errors.length) setError(`Pushed ${r.sha}. ${r.errors.length} repl${r.errors.length === 1 ? "y" : "ies"} failed: ${r.errors[0]}`);
        save(null);
        onChanged();
      } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
    },
    forget: () => save(null),
  };
}
export type Fixer = ReturnType<typeof useFixer>;

/** Agent and target for every "Fix with agent" on this PR, and the fix in flight with its Push & reply. */
export function FixBar({ pr, fixer }: { pr: Pull; fixer: Fixer }) {
  const panels = usePanelsContext();
  const [resolve, setResolve] = useState(true);
  const open = async (id: string) => {
    const conv = await api("GET /api/conversations/:id", { params: { id } });
    panels.select(conv.panelId);
    location.hash = `#/canvas/${id}`;
  };
  return (
    <section className="pr-box fix-bar" aria-label="Fix with an agent">
      <div className="pr-row">
        <Sparkles size={18} aria-hidden />
        <b>Fix with</b>
        <select aria-label="Agent" value={fixer.agent} disabled={fixer.target === "linked"} onChange={(e) => fixer.setAgent(e.target.value as AgentKind)}>
          {AGENTS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
        <select aria-label="Where the fix runs" value={fixer.target} onChange={(e) => fixer.setTarget(e.target.value as "new" | "linked")}>
          <option value="new">In a new conversation on {pr.head}</option>
          {pr.convId && <option value="linked">In the conversation that pushed it</option>}
        </select>
        <span className="fill" />
        {pr.convId && <button className="link-btn" onClick={() => void open(pr.convId!)}>Open that conversation</button>}
      </div>
      {fixer.fix && (
        <div className="pr-row fix-live" role="status">
          <Wrench size={16} aria-hidden />
          <span>An agent is working on {fixer.fix.threadIds.length ? `${fixer.fix.threadIds.length} review thread${fixer.fix.threadIds.length === 1 ? "" : "s"}` : "a fix"}. Check its changes, then push.</span>
          <span className="fill" />
          <button className="link-btn" onClick={() => void open(fixer.fix!.convId)}>Open conversation</button>
          {fixer.fix.threadIds.length > 0 && <label className="fix-resolve"><input type="checkbox" checked={resolve} onChange={(e) => setResolve(e.target.checked)} /> Also resolve the threads</label>}
          <button className="btn-primary with-icon" disabled={fixer.busy} onClick={() => void fixer.pushReply(resolve)}>
            <UploadCloud size={16} aria-hidden /> {fixer.busy ? "Pushing…" : fixer.fix.threadIds.length ? "Push and reply" : "Push"}
          </button>
          <button className="link-btn" title="The conversation stays" onClick={fixer.forget}>Stop tracking</button>
        </div>
      )}
      {fixer.error && <p className="form-error" role="alert">{fixer.error}</p>}
    </section>
  );
}

/** Open threads first; each can be replied to, resolved (where the host can), dismissed here, or picked for the agent. */
export function Threads({ pr, params, fixer, onChanged }: { pr: Pull; params: Params; fixer: Fixer; onChanged: () => void }) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [hidden, setHidden] = useState(dismissed);
  const [who, setWho] = useState<"all" | "bots" | "people">("all");
  const [showDone, setShowDone] = useState(false);
  const shown = pr.threads.filter((t) => !hidden.has(t.id) && (who === "all" || (who === "bots") === t.comments.some((c) => c.isBot)));
  const open = shown.filter((t) => !t.resolved);
  const done = shown.filter((t) => t.resolved);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const dismiss = (id: string) => { const n = new Set(hidden).add(id); localStorage.setItem(DISMISSED, JSON.stringify([...n].slice(-500))); setHidden(n); };
  const chosen = open.filter((t) => picked.has(t.id));

  return (
    <>
      <div className="pr-row threads-head">
        <h3 className="gh-sub">Review threads <span className="dim">{open.length} open</span></h3>
        <span className="fill" />
        <div className="seg" role="tablist" aria-label="Whose threads">
          {(["all", "bots", "people"] as const).map((w) => <button key={w} role="tab" aria-selected={who === w} onClick={() => setWho(w)}>{w[0]!.toUpperCase() + w.slice(1)}</button>)}
        </div>
      </div>
      {open.length > 0 && (
        <div className="pr-row threads-actions">
          <button className="link-btn" onClick={() => setPicked(new Set(chosen.length === open.length ? [] : open.map((t) => t.id)))}>{chosen.length === open.length ? "Select none" : "Select all open"}</button>
          <span className="fill" />
          <button className={chosen.length && !fixer.fix && !checkSummary(pr.checks).fail ? "btn-primary" : "btn-ghost"} disabled={!chosen.length || fixer.busy} onClick={() => void fixer.fixThreads(chosen).then(() => setPicked(new Set()))}>
            <Sparkles size={16} aria-hidden /> {fixer.busy ? "Starting…" : `Fix ${chosen.length || ""} with ${fixer.target === "linked" ? "that conversation" : agentOf(fixer.agent).label}`}
          </button>
        </div>
      )}
      {shown.length === 0 && <p className="dim">No review threads.</p>}
      <ul className="gh-threads">
        {open.map((t) => <Thread key={t.id} t={t} pr={pr} params={params} picked={picked.has(t.id)} handed={!!fixer.fix?.threadIds.includes(t.id)} onPick={() => toggle(t.id)} onDismiss={() => dismiss(t.id)} onChanged={onChanged} />)}
      </ul>
      {done.length > 0 && (
        <>
          <button className="link-btn gh-toggle" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            {showDone ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />} {done.length} resolved
          </button>
          {showDone && <ul className="gh-threads">{done.map((t) => <Thread key={t.id} t={t} pr={pr} params={params} picked={false} handed={false} onChanged={onChanged} />)}</ul>}
        </>
      )}
      {hidden.size > 0 && pr.threads.some((t) => hidden.has(t.id)) && (
        <button className="link-btn" onClick={() => { localStorage.removeItem(DISMISSED); setHidden(new Set()); }}>Show {pr.threads.filter((t) => hidden.has(t.id)).length} hidden</button>
      )}
    </>
  );
}

function Thread(props: { t: ReviewThread; pr: Pull; params: Params; picked: boolean; handed: boolean; onPick?: () => void; onDismiss?: () => void; onChanged: () => void }) {
  const { t } = props;
  const [replying, setReplying] = useState(false);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [folded, setFolded] = useState(() => isNit(t) || t.resolved);
  const bot = t.comments.some((c) => c.isBot);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await work(); props.onChanged(); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  const reply = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => { await api("POST /api/repos/:folderId/pulls/:number/reply", { params: props.params, body: { threadId: t.id, body } }); setBody(""); setReplying(false); });
  };
  return (
    <li className="gh-thread" data-resolved={t.resolved || undefined} data-picked={props.picked || undefined}>
      <div className="gh-thread-head">
        {props.onPick && <input type="checkbox" checked={props.picked} onChange={props.onPick} aria-label="Select this thread" />}
        <button className="link-btn gh-toggle" aria-expanded={!folded} onClick={() => setFolded(!folded)}>
          {folded ? <ChevronRight size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}
          {t.path ? <code>{t.path}{t.line ? `:${t.line}` : ""}</code> : <span>Comment</span>}
        </button>
        {bot && <span className="badge" data-kind="bot"><Bot size={14} aria-hidden /> Bot</span>}
        {isNit(t) && <span className="badge">Nitpick</span>}
        {t.resolved && <span className="badge" data-kind="ok"><Check size={14} aria-hidden /> Resolved</span>}
        {props.handed && <span className="badge" data-kind="accent"><Wrench size={14} aria-hidden /> With the agent</span>}
        <span className="fill" />
        <span className="dim">{t.comments[0]?.author}{t.comments.length > 1 && ` +${t.comments.length - 1}`}</span>
      </div>
      {!folded && <ul className="gh-comments">{t.comments.map((c) => <Comment key={c.id} c={c} />)}</ul>}
      {!t.resolved && (
        <div className="pr-row gh-thread-actions">
          <button className="btn-ghost with-icon" onClick={() => setReplying(!replying)}><MessageSquare size={16} aria-hidden /> Reply</button>
          {t.resolvable && <button className="btn-ghost with-icon" disabled={busy} onClick={() => void run(() => api("POST /api/repos/:folderId/pulls/:number/resolve", { params: props.params, body: { threadId: t.id } }))}><CheckCheck size={16} aria-hidden /> Resolve</button>}
          {props.onDismiss && <button className="btn-ghost with-icon" title={`Hide it in tandem; nothing changes on ${forgeInfo(props.pr.forge).label}`} onClick={props.onDismiss}><EyeOff size={16} aria-hidden /> Hide</button>}
        </div>
      )}
      {replying && (
        <form className="pr-box" onSubmit={reply}>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Reply…" aria-label="Reply" rows={2} autoFocus />
          <div className="pr-row"><span className="fill" /><button className="btn-ghost with-icon" disabled={busy || !body.trim()}><Send size={16} aria-hidden /> {busy ? "Sending…" : "Reply"}</button></div>
        </form>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </li>
  );
}
