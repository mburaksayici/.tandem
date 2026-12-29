import type { SessionState } from "@shared/types";

export const stateLabels: Record<SessionState, string> = { idle: "Idle", running: "Working", "needs-you": "Needs you", done: "Done", error: "Failed" };

/** A conversation's state as a 16px shape that reads in greyscale (AIDEMarketing/design/DESIGN.md §3.4); the word is its label and tooltip. */
export const StateBadge = ({ state }: { state: SessionState }) => (
  <span className="state" data-state={state} role="img" aria-label={stateLabels[state]} title={stateLabels[state]}>
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
      {state === "idle" && <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />}
      {state === "running" && <>
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" opacity="0.3" />
        <path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
      </>}
      {state === "needs-you" && <><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="8" cy="8" r="2.75" fill="currentColor" /></>}
      {state === "done" && <><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M5 8.2l2 2 4-4.2" fill="none" stroke="var(--bg)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></>}
      {state === "error" && <><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="M8 4.6v4.2" stroke="var(--bg)" strokeWidth="1.7" strokeLinecap="round" /><circle cx="8" cy="11.3" r="1" fill="var(--bg)" /></>}
    </svg>
  </span>
);
