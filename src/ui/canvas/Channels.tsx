import { keys } from "../lib/keys";
import type { Conversation } from "@shared/types";
import { Archive, Download, FolderGit2, Hash, Inbox, Maximize2, Minimize2, Plus, SquarePen, User, X } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { ConvTitle } from "../chat/ConvTitle";
import { AgentIcon } from "../chat/AgentIcon";
import { agentOf } from "../chat/agents";
import { ChatView } from "../chat/ChatView";
import { PermissionCard } from "../chat/PermissionCard";
import { answerPermission } from "../chat/useChat";
import { FocusContext, useSeen } from "../focus/Page";
import { api } from "../lib/api";
import { channelDraft, getDraft, NEW, setDraft } from "../lib/drafts";
import { FolderDrawer } from "../panels/Folders";
import { usePanelsContext } from "../panels/usePanels";
import { EmptyState } from "../shell/EmptyState";
import { WaitingContext } from "../shell/useNeedsYou";
import { ImportSessions } from "./ImportSessions";
import "./canvas.css"; // the .expanded overlay
import "./channels.css";
import { channelName, channelsOf, dayLabel, GENERAL, isPing, nextPing, pingsOf, waits } from "./pings";
import { NewConversation, startIn, type Started } from "./NewConversation";
import { StateBadge } from "./StateBadge";
import { since } from "./time";

const CHANNEL_KEY = "tandem.channel."; // + panel id: the channel last read there
let kept = { panelId: "", catchUp: false, thread: null as string | null }; // what a remount (another section, a ping in another panel) comes back to; a panel picked by hand starts at its channel

/** The active panel as a workspace: its groups as channels, conversations as dated messages, turns as the thread. Catch up lists what every panel's agents ping about. */
export function Channels() {
  const { panels, active, select, folders } = usePanelsContext();
  const data = useContext(FocusContext);
  if (!data) throw new Error("Channels outside <FocusContext.Provider>");
  const waiting = useContext(WaitingContext);
  const { convs, alerts } = data;
  const [catchUp, setCatchUp] = useState(kept.panelId === active?.id && kept.catchUp);
  const [thread, setThread] = useState(kept.panelId === active?.id ? kept.thread : null);
  useEffect(() => { kept = { panelId: active?.id ?? "", catchUp, thread }; }, [active?.id, catchUp, thread]);
  const [picked, setPicked] = useState(() => localStorage.getItem(CHANNEL_KEY + active?.id) ?? GENERAL);
  const [wide, setWide] = useState(false); // the thread over the whole page
  const [write, setWrite] = useState(0); // counts up to put the cursor in the message box
  const [brought, setBrought] = useState(0); // counts up when another page hands over text: the box reads its draft again
  const [naming, setNaming] = useState(false); // the "add a channel" field
  const [added, setAdded] = useState<string | null>(null); // a channel named but still empty: its group is made with the first message
  const [drawer, setDrawer] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  const channels = active ? channelsOf(active.id, convs, data.features) : [];
  if (added !== null) channels.push({ id: NEW, name: added, convs: [] });
  const channel = channels.find((c) => c.id === picked) ?? channels[0]; // its last conversation closed: back to general
  const conv = convs.find((c) => c.id === thread);
  const pings = pingsOf(convs, alerts);
  const channelOf = (c: Conversation) => { const group = data.features.find((f) => f.id === c.featureId); return group ? channelName(group.name) : "general"; };
  const panelName = (id: string) => panels.find((p) => p.id === id)?.name ?? "";
  useSeen(conv?.id);

  const pick = (id: string) => {
    setPicked(id);
    localStorage.setItem(CHANNEL_KEY + active!.id, id);
    setCatchUp(false);
    setThread(null);
    setWide(false);
    setWrite((n) => n + 1);
  };
  /** Opens a conversation's thread, in whichever panel and channel it is. The hash is how the rest of the app does it too (the bell, History, the sidebar). */
  const go = (c: Conversation) => { kept = { panelId: c.panelId, catchUp, thread }; select(c.panelId); location.hash = `#/canvas/${c.id}`; };

  // `#/canvas/<convId>` opens that thread, `#/canvas/new` the message box, with the text another page wrote for it
  const [target, setTarget] = useState(() => location.hash.split("/")[2]);
  useEffect(() => {
    const onHash = () => setTarget(location.hash.split("/")[2]);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    const hit = convs.find((c) => c.id === target);
    if (target === NEW ? !active : !hit) return; // not loaded yet
    history.replaceState(null, "", "#/canvas");
    setTarget(undefined);
    if (!hit) {
      const text = getDraft(NEW), box = channelDraft(active!.id, channel!.id);
      if (text) { setDraft(box, [getDraft(box), text].filter(Boolean).join("\n")); setDraft(NEW, ""); setBrought((n) => n + 1); }
      compose();
      return;
    }
    if (hit.panelId === active?.id) { setPicked(hit.featureId ?? GENERAL); localStorage.setItem(CHANNEL_KEY + active.id, hit.featureId ?? GENERAL); }
    setThread(hit.id);
  }, [target, convs, active?.id]);

  useEffect(() => { if (write) root.current?.querySelector<HTMLElement>(".channel-box textarea")?.focus(); }, [write]);

  useEffect(() => { root.current?.querySelector(".msg[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [conv?.id, picked, catchUp]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || importing) return;
      if (e.altKey && e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        const next = nextPing(pings, thread, e.key === "ArrowDown" ? 1 : -1);
        if (next) { e.preventDefault(); go(next); }
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        compose();
      } else if (e.key === "Escape" && conv && !drawer) {
        e.preventDefault();
        const pane = root.current?.querySelector<HTMLElement>(".thread"), at = e.target as HTMLElement;
        if (at.matches("textarea") && pane?.contains(at)) pane.focus(); // out of the text first; the next Esc closes the thread
        else if (wide) setWide(false);
        else { root.current?.querySelector<HTMLElement>(".msg[aria-current]")?.focus(); setThread(null); }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  /** The message box of the channel you are in, ready to type. */
  const compose = () => { setCatchUp(false); setThread(null); setWide(false); setWrite((n) => n + 1); };
  const create = async (...started: Started) => {
    let featureId = channel!.id;
    if (featureId === NEW) featureId = (await api("POST /api/features", { body: { panelId: active!.id, name: added! } })).id;
    await startIn(active!.id, featureId, ...started);
    if (channel!.id === NEW) { setAdded(null); pick(featureId); }
    root.current?.querySelector(".messages-scroll")?.scrollTo({ top: 0 }); // the list is upside down: 0 is the newest
  };

  const message = (c: Conversation, where?: string) => {
    const step = c.steps.at(-1), asks = waits(c), agent = agentOf(c.agent).label;
    return (
      <button key={c.id} className="msg" data-id={c.id} data-unread={isPing(c, alerts) || undefined} aria-current={c.id === conv?.id || undefined} onClick={() => go(c)}>
        <span className="msg-face"><User size={18} aria-hidden /></span>
        <span className="msg-by">
          <b>You</b>
          <time dateTime={new Date(c.createdAt).toISOString()} title={new Date(c.createdAt).toLocaleString("en", { dateStyle: "full", timeStyle: "short" })}>
            {where && `${dayLabel(c.createdAt)}, `}{new Date(c.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
          </time>
          {where && <span className="msg-where">{where}</span>}
          {c.forkedFrom && <span className="msg-where">Fork</span>}
        </span>
        <span className="msg-text">{c.prompt || c.title || "New conversation"}</span>
        <span className="msg-thread" data-waiting={asks || undefined}>
          <AgentIcon agent={c.agent} size={18} />
          <span>{asks ? `${agent} needs you` : c.state === "running" ? `${agent} is replying…` : `${c.turns} ${c.turns === 1 ? "reply" : "replies"}, ${since(c.updatedAt)}`}</span>
          <StateBadge state={c.state} />
          {step && !asks && <span className="msg-step">{step.text}</span>}
        </span>
      </button>
    );
  };

  // the open thread keeps its row in Catch up after it is read, so the list does not jump under the pointer
  const listed = pingsOf(convs, conv ? { ...alerts, [conv.id]: conv.state } : alerts);
  const sections = [{ name: "Needs you", convs: listed.filter(waits) }, { name: "New since you looked", convs: listed.filter((c) => !waits(c)) }];
  const unread = pings.filter((c) => !waits(c));

  let day = "";
  return (
    <div className="channels" ref={root} data-thread={!!conv || undefined} data-wide={wide || undefined}>
      <div className="channels-body">
        <nav className="channel-list" aria-label="Channels">
          <header>
            <h2>{active?.name}</h2>
            <button className="icon-btn" disabled={!active} aria-label="New conversation" title={`New conversation  ${keys("⌘N")}`} aria-keyshortcuts="Meta+N" onClick={compose}><SquarePen size={16} aria-hidden /></button>
          </header>
          <button className="side-item" aria-current={catchUp ? "page" : undefined} data-unread={pings.length > 0 || undefined} onClick={() => { setCatchUp(true); setThread(null); setWide(false); }}>
            <Inbox size={16} aria-hidden /><span className="side-label">Catch up</span>{pings.length > 0 && <span className="side-badge" data-quiet={!pings.some(waits) || undefined}>{pings.length}</span>}
          </button>
          <div className="channel-group">
            <span>Channels</span>
            <button className="icon-btn" aria-label="Add a channel" title="Add a channel. On the canvas it is a group." onClick={() => setNaming(true)}><Plus size={14} aria-hidden /></button>
          </div>
          {channels.map((c) => {
            const asks = c.convs.filter(waits).length;
            return (
              <button key={c.id} className="side-item" aria-current={!catchUp && c.id === channel?.id ? "page" : undefined} data-unread={c.convs.some((m) => isPing(m, alerts)) || undefined} onClick={() => pick(c.id)}>
                <Hash size={16} aria-hidden /><span className="side-label">{c.name}</span>{asks > 0 && <span className="side-badge" aria-label={`${asks} waiting for you`}>{asks}</span>}
              </button>
            );
          })}
          {naming && (
            <input autoFocus className="channel-name" aria-label="Channel name" placeholder="Channel name" maxLength={80} onBlur={() => setNaming(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape") { e.stopPropagation(); setNaming(false); }
                if (e.key !== "Enter" || e.nativeEvent.isComposing || !e.currentTarget.value.trim()) return;
                const name = channelName(e.currentTarget.value);
                e.preventDefault();
                setNaming(false);
                const same = channels.find((c) => c.name === name);
                if (same) return pick(same.id);
                setAdded(name);
                pick(NEW);
              }} />
          )}
          <div className="channel-group"><span>Panel</span></div>
          <button className="side-item" aria-expanded={drawer} onClick={() => setDrawer(!drawer)}><FolderGit2 size={16} aria-hidden /><span className="side-label">{folders.length ? `${folders.length} folder${folders.length === 1 ? "" : "s"}` : "Connect folders"}</span></button>
          <button className="side-item" disabled={!active} title="Bring in conversations you had with your agents outside tandem" onClick={() => setImporting(true)}><Download size={16} aria-hidden /><span className="side-label">Import</span></button>
        </nav>

        <section className="messages" aria-label={catchUp ? "Catch up" : `Channel ${channel?.name ?? ""}`}>
          <header className="messages-head">
            {catchUp ? <Inbox size={18} aria-hidden /> : <Hash size={18} aria-hidden />}
            <h1>{catchUp ? "Catch up" : channel?.name}</h1>
            <span className="page-head-fill" />
            {(error || data.error) && <span className="form-error" role="alert">{error || data.error}</span>}
            {catchUp && pings.length > 0 && <span className="messages-hint">Next <kbd>{keys("⌥⇧↓")}</kbd></span>}
            {catchUp && unread.length > 0 && <button className="btn-ghost" title="Keeps the ones that need you" onClick={() => unread.forEach((c) => data.clear(c.id))}>Mark all as read</button>}
          </header>
          {catchUp ? (
            listed.length ? (
              <div className="messages-scroll">
                {sections.filter((s) => s.convs.length).map((s) => (
                  <div key={s.name}><h2 className="day">{s.name}</h2>{s.convs.map((c) => (
                    <div key={c.id}>
                      {message(c, `${panels.length > 1 ? `${panelName(c.panelId)} › ` : ""}#${channelOf(c)}`)}
                      {/* answered right here, unless its thread beside the list already asks */}
                      {c.id !== conv?.id && waiting.find((w) => w.conv.id === c.id)?.requests.map((r) => (
                        <div key={r.id} className="msg-ask"><PermissionCard request={r} agent={c.agent} folders={data.folders[c.panelId] ?? []}
                          onAnswer={(...a) => answerPermission(r, ...a).catch((err: Error) => setError(err.message))} /></div>
                      ))}
                    </div>
                  ))}</div>
                ))}
              </div>
            ) : <p className="messages-none">All caught up. Conversations that need you or finish appear here, from every panel.</p>
          ) : channel?.convs.length ? (
            <div className="messages-scroll" data-latest key={channel.id}><div>
              {channel.convs.map((c) => {
                const label = dayLabel(c.createdAt), first = label !== day;
                day = label;
                return <div key={c.id}>{first && <h2 className="day">{label}</h2>}{message(c)}</div>;
              })}
            </div></div>
          ) : folders.length ? <p className="messages-none">No messages yet. Write the first one below: the agent answers in its thread.</p> : (
            <EmptyState icon={Hash} title={`Connect folders to ${active?.name ?? "this panel"}`} text="Conversations work in the folders you connect to a panel."
              action="Connect folders" onAction={() => setDrawer(true)} />
          )}
          {!catchUp && channel && folders.length > 0 && (
            <NewConversation key={`${channel.id} ${brought}`} folders={folders} onCreate={create} channel={{ name: channel.name, draft: channelDraft(active!.id, channel.id) }} />
          )}
        </section>

        {conv && (
          <aside className="thread" tabIndex={-1} aria-label={`Thread: ${conv.title}`}>
            <header className="messages-head">
              <StateBadge state={conv.state} />
              <ConvTitle conv={conv} as="h2" />
              <span className="messages-hint">{panels.length > 1 && `${panelName(conv.panelId)} › `}#{channelOf(conv)}</span>
              <span className="page-head-fill" />
              <button className="icon-btn" aria-label="Close conversation" title={`Close "${conv.title}": moves it to History`}
                onClick={() => api("POST /api/conversations/:id/close", { params: { id: conv.id } }).then(() => setThread(null), (err: Error) => setError(err.message))}><Archive size={16} aria-hidden /></button>
              <button className="icon-btn" aria-label={wide ? "Shrink thread" : "Enlarge thread"} title={wide ? "Shrink thread (Esc)" : "Enlarge thread"} onClick={() => setWide(!wide)}>
                {wide ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
              </button>
              <button className="icon-btn" aria-label="Hide thread" title="Hide thread (Esc)" onClick={() => { setThread(null); setWide(false); }}><X size={16} aria-hidden /></button>
            </header>
            <ChatView key={conv.id} conv={conv} folders={data.folders[conv.panelId] ?? []} compact side={wide} />
          </aside>
        )}
      </div>

      {drawer && <FolderDrawer onClose={() => setDrawer(false)} />}
      {importing && active && <ImportSessions panelId={active.id} folders={folders} onClose={() => setImporting(false)} />}
    </div>
  );
}
