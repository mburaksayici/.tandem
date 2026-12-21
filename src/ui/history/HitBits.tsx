import type { Conversation } from "@shared/types";
import { ageLabel, snippetParts } from "./format";

/** Snippet with its matches highlighted; rendered as text, never as HTML. */
export const Snippet = ({ snippet }: { snippet: string }) => (
  <>{snippetParts(snippet).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</>
);

/** Marks the exception only: most of History is closed work, so "Closed" on every row would be noise. */
export const Status = ({ conv }: { conv: Conversation }) =>
  conv.status === "open" ? <span className="hstatus" data-status="open">On canvas</span> : null;

/** "5 months ago", exact date and time on hover. */
export const Age = ({ ts }: { ts: number }) => (
  <time className="hage" dateTime={new Date(ts).toISOString()} title={new Date(ts).toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}>
    {ageLabel(ts)}
  </time>
);
