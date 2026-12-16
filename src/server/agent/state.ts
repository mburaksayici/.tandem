// Session state machine. Pure: returns the next state and the beep to play, never performs it.
import type { SessionState } from "@shared/types";

export type AgentEvent =
  | "send" // the user sent a prompt
  | "permission" // canUseTool asked the user
  | "permissions-cleared" // the last pending permission was answered
  | "result-ok" // turn ended with a success result
  | "interrupted" // turn ended because the user stopped it
  | "failed" // turn ended with an error, or the CLI died
  | "app-start"; // server restarted: nothing is live any more

export interface Transition {
  state: SessionState;
  notify: "needs-you" | "done" | null;
}

export function transition(from: SessionState, event: AgentEvent): Transition {
  const to = (state: SessionState, notify: Transition["notify"] = null): Transition => ({ state, notify });
  switch (event) {
    case "send": return to(from === "needs-you" ? "needs-you" : "running"); // a send while asking is queued
    case "permission": return from === "needs-you" ? to(from) : to("needs-you", "needs-you");
    case "permissions-cleared": return to(from === "needs-you" ? "running" : from);
    case "result-ok": return to("done", "done");
    case "interrupted": return to("idle");
    case "failed": return to("error");
    case "app-start": return to(from === "running" || from === "needs-you" ? "idle" : from);
  }
}
