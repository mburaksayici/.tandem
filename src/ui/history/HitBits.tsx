import type { Conversation } from "@shared/types";
import { StateBadge } from "../canvas/StateBadge";
import { ageLabel, snippetParts } from "./format";

/** Snippet with its matches highlighted; rendered as text, never as HTML. */
export const Snippet = ({ snippet }: { snippet: string }) => (
  <>{snippetParts(snippet).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</>
);

/** Marks the exception only: open work that is going on, waits or failed. Open or closed is said by the button that acts on it. */
export const Status = ({ conv }: { conv: Conversation }) =>
  conv.status === "open" && ["running", "needs-you", "error"].includes(conv.state) ? <StateBadge state={conv.state} /> : null;

/** "5 months ago", exact date and time on hover. */
export const Age = ({ ts }: { ts: number }) => (
  <time className="hage" dateTime={new Date(ts).toISOString()} title={new Date(ts).toLocaleString("en", { dateStyle: "full", timeStyle: "short" })}>
    {ageLabel(ts)}
  </time>
);
