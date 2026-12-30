import type { Conversation, Feature, SessionState } from "@shared/types";

/** The channel of conversations in no group. */
export const GENERAL = "";
export type Alerts = Record<string, SessionState>;
export interface Channel { id: string; name: string; convs: Conversation[] }

/** A group's name as a channel: lowercase, "-" for spaces and signs. Letters of any alphabet stay. Display only: the group keeps its name. */
export const channelName = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}_]+/gu, "-").replace(/^-|-$/g, "") || "group";

/** One panel's channels: general, then its groups by name; in each, conversations by the day they began, oldest first. */
export function channelsOf(panelId: string, convs: Conversation[], features: Feature[]): Channel[] {
  const mine = convs.filter((c) => c.panelId === panelId).sort((a, b) => a.createdAt - b.createdAt);
  const groups = features.filter((f) => f.panelId === panelId).sort((a, b) => a.name.localeCompare(b.name));
  const known = new Set(groups.map((f) => f.id));
  return [
    { id: GENERAL, name: "general", convs: mine.filter((c) => !c.featureId || !known.has(c.featureId)) }, // a group not loaded yet hides nothing
    ...groups.map((f) => ({ id: f.id, name: channelName(f.name), convs: mine.filter((c) => c.featureId === f.id) })).filter((c) => c.convs.length),
  ];
}

/** An agent is waiting on an answer: it counts until answered, read or not. */
export const waits = (c: Conversation) => c.state === "needs-you";
/** Waiting, or finished or failed since the user last looked. */
export const isPing = (c: Conversation, alerts: Alerts) => waits(c) || !!alerts[c.id];

/** Every ping, in the order to answer them: whoever waits first, longest wait on top, then the latest news. */
export const pingsOf = (convs: Conversation[], alerts: Alerts) => convs.filter((c) => isPing(c, alerts))
  .sort((a, b) => +waits(b) - +waits(a) || (waits(a) ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt));

/** The ping after (or before) the open one, round the end; the first when none is open. */
export function nextPing(pings: Conversation[], open: string | null, by: 1 | -1): Conversation | undefined {
  const i = pings.findIndex((c) => c.id === open);
  return i < 0 ? pings[0] : pings[(i + by + pings.length) % pings.length];
}

/** The line between two days: "Today", "Yesterday", "Monday, December 21", with the year once it is not this one. */
export function dayLabel(ts: number, now = Date.now()): string {
  const day = new Date(ts), today = new Date(now), yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return "Today";
  if (day.toDateString() === yesterday.toDateString()) return "Yesterday";
  return day.toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric", ...(day.getFullYear() !== today.getFullYear() && { year: "numeric" }) });
}
