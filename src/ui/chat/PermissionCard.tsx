import type { Folder, PermissionRequest } from "@shared/types";
import { useState } from "react";
import { toolSummary } from "./render";
import { ToolInput, toolIcon } from "./ToolRow";

type Question = { question: string; options?: { label: string; description?: string }[] };

/** The agent waits on this: allow or deny one tool call, with an optional note to the agent. */
export function PermissionCard(props: { request: PermissionRequest; folders: Folder[]; onAnswer: (allow: boolean, message?: string) => Promise<unknown> }) {
  const { toolName } = props.request;
  const input = (props.request.input ?? {}) as Record<string, unknown>;
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const Icon = toolIcon(toolName);
  const answer = (allow: boolean, message = note.trim()) => {
    setBusy(true);
    void props.onAnswer(allow, message || undefined).finally(() => setBusy(false));
  };

  // shortcut: an AskUserQuestion answer travels as the allow message (zAnswerPermission has no answers field); agent F maps it
  const questions = toolName === "AskUserQuestion" && Array.isArray(input.questions) ? (input.questions as Question[]) : null;
  if (questions?.[0]) {
    const q = questions[0];
    return (
      <section className="perm" role="alertdialog" aria-label="Claude asks you">
        <header className="perm-head"><Icon size={18} aria-hidden /> Claude asks you</header>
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

  const { arg } = toolSummary(toolName, input, props.folders);
  return (
    <section className="perm" role="alertdialog" aria-label={`Allow ${toolName}?`}>
      <header className="perm-head">
        <Icon size={18} aria-hidden />
        <span>Claude wants to use <b>{toolName}</b></span>
        {toolName !== "Bash" && <code className="perm-arg">{arg}</code>}
      </header>
      <ToolInput name={toolName} input={input} />
      <div className="perm-actions">
        <input className="perm-note" placeholder="Optional note to Claude" value={note} aria-label="Note to Claude"
          onChange={(e) => setNote(e.target.value)} />
        <button className="btn-ghost" disabled={busy} onClick={() => answer(false)}>Deny</button>
        <button className="btn-primary" disabled={busy} onClick={() => answer(true)}>Allow</button>
      </div>
    </section>
  );
}
