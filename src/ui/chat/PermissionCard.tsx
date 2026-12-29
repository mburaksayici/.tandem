import { agentOf } from "./agents";
import type { AgentKind, Folder, PermissionMode, PermissionRequest } from "@shared/types";
import { Check, ChevronDown, ChevronUp, Copy, ListChecks, Save } from "lucide-react";
import { useContext, useState } from "react";
import { api } from "../lib/api";
import { ConvContext, Prose, useCopied } from "./Prose";
import { planFileName } from "./markdown";
import { toolSummary, toolWords } from "./render";
import { ToolInput, toolIcon } from "./ToolRow";

type Question = { question: string; options?: { label: string; description?: string }[] };


/** Collapse, copy, or keep the plan as a Markdown file in the conversation's folder. */
function PlanTools({ plan, open, onToggle }: { plan: string; open: boolean; onToggle: () => void }) {
  const conv = useContext(ConvContext);
  const [done, copy] = useCopied();
  const [name, setName] = useState<string | null>(null);
  const [saved, setSaved] = useState<string>();
  const [error, setError] = useState<string>();
  const save = () => conv && name && api("POST /api/files/save", { body: { convId: conv.id, path: name.trim(), text: plan } })
    .then((r) => { setSaved(r.path); setName(null); setError(undefined); }, (err: Error) => setError(err.message));
  return (
    <>
      <span className="perm-tools">
        <button className="icon-btn" aria-label={done ? "Copied" : "Copy plan"} title={done ? "Copied" : "Copy plan"} onClick={() => copy(plan)}>{done ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}</button>
        {conv && <button className="icon-btn" aria-label="Save plan to the folder" title="Save as a Markdown file in this conversation's folder" onClick={() => setName((n) => (n === null ? planFileName(plan) : null))}><Save size={16} aria-hidden /></button>}
        <button className="icon-btn" aria-expanded={open} aria-label={open ? "Collapse plan" : "Expand plan"} title={open ? "Collapse plan" : "Expand plan"} onClick={onToggle}>{open ? <ChevronUp size={16} aria-hidden /> : <ChevronDown size={16} aria-hidden />}</button>
      </span>
      {name !== null && (
        <form className="perm-save" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <input className="perm-note" value={name} onChange={(e) => setName(e.target.value)} aria-label="File name, inside the folder" autoFocus
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setName(null); } }} />
          <button className="btn-ghost" disabled={!name.trim()}>Save</button>
        </form>
      )}
      {(saved || error) && <p className={error ? "form-error perm-save-note" : "perm-save-note"} role="status">{error ?? `Saved to ${saved}`}</p>}
    </>
  );
}

/** The agent waits on this: allow or deny one tool call, with an optional note to the agent. */
export function PermissionCard(props: { request: PermissionRequest; agent: AgentKind; folders: Folder[]; onAnswer: (allow: boolean, message?: string, mode?: PermissionMode) => Promise<unknown> }) {
  const { toolName } = props.request;
  const name = agentOf(props.agent).label;
  const input = (props.request.input ?? {}) as Record<string, unknown>;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const Icon = toolIcon(toolName);
  const answer = (allow: boolean, message = note.trim(), mode?: PermissionMode) => {
    setBusy(true);
    void props.onAnswer(allow, message || undefined, mode).finally(() => setBusy(false));
  };

  const [planOpen, setPlanOpen] = useState(true);
  if (toolName === "ExitPlanMode" && typeof input.plan === "string") {
    return (
      <section className="perm perm-plan" role="alertdialog" aria-label="Review the plan">
        <header className="perm-head"><ListChecks size={18} aria-hidden /> Proposed plan<PlanTools plan={input.plan} open={planOpen} onToggle={() => setPlanOpen(!planOpen)} /></header>
        {planOpen && <div className="perm-plan-body"><Prose text={input.plan} /></div>}
        <div className="perm-actions">
          <input className="perm-note" placeholder={`What should change? ${name} keeps planning`} aria-label="Changes to the plan" value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && note.trim() && answer(false)} />
          <button className="btn-ghost" disabled={busy} onClick={() => answer(false, note.trim() || "Keep planning; do not start yet.")}>Keep planning</button>
          <button className="btn-primary" disabled={busy} onClick={() => answer(true, "")}>Approve and start</button>
        </div>
        <p className="perm-save-note">Once approved, edits run without asking. Commands still ask.</p>
      </section>
    );
  }

  // shortcut: an AskUserQuestion answer travels as the allow message (zAnswerPermission has no answers field); agent F maps it
  const questions = toolName === "AskUserQuestion" && Array.isArray(input.questions) ? (input.questions as Question[]) : null;
  if (questions?.[0]) {
    const q = questions[0];
    return (
      <section className="perm" role="alertdialog" aria-label={`${name} asks you`}>
        <header className="perm-head"><Icon size={18} aria-hidden /> {name} asks you</header>
        <p className="perm-question">{q.question}</p>
        <div className="perm-options">
          {q.options?.map((o) => (
            <button key={o.label} className="perm-option" disabled={busy} onClick={() => answer(true, o.label)}>
              <b>{o.label}</b>{o.description && <span>{o.description}</span>}
            </button>
          ))}
        </div>
        <div className="perm-actions">
          <input className="perm-note" placeholder="Or type your own answer" value={note} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && note.trim() && answer(true)} />
          <button className="btn-ghost" disabled={busy} onClick={() => answer(false)}>Skip</button>
        </div>
      </section>
    );
  }

  const { arg } = toolSummary(toolName, input, props.folders), { ask } = toolWords(toolName);
  const command = /^(Bash|execute)$/.test(toolName);
  return (
    <section className="perm" role="alertdialog" aria-label={ask}>
      <header className="perm-head">
        <Icon size={18} aria-hidden />
        <b title={toolName}>{ask}</b>
        {!command && <code className="perm-arg">{arg}</code>}
      </header>
      <ToolInput name={toolName} input={input} />
      <div className="perm-actions">
        <input className="perm-note" placeholder={`Optional note to ${name}`} value={note} aria-label={`Note to ${name}`}
          onChange={(e) => setNote(e.target.value)} />
        <button className="btn-ghost" disabled={busy} onClick={() => answer(false)}>Deny</button>
        <button className="btn-primary" disabled={busy} onClick={() => answer(true)}>Allow</button>
        <button className="head-btn perm-always" disabled={busy} title={props.agent === "claude" ? "Allow this, then switch to Auto: safe actions run, risky ones still ask" : `Allow this and everything ${name} asks for next in this conversation`}
          onClick={() => answer(true, undefined, "auto")}>{props.agent === "claude" ? "Allow and switch to Auto" : "Allow everything from now on"}</button>
      </div>
    </section>
  );
}
