import type { SessionState } from "@shared/types";

const labels: Record<SessionState, string> = { idle: "Idle", running: "Working", "needs-you": "Needs you", done: "Done", error: "Error" };

/** Dot + word for a conversation's state; colour only ever means status. */
export const StateBadge = ({ state }: { state: SessionState }) => (
  <span className="state" data-state={state}><span className="state-dot" aria-hidden />{labels[state]}</span>
);
