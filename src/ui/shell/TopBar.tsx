import type { Folder } from "@shared/types";
import { keys } from "../lib/keys";
import { Bell, CircleAlert, CircleCheck, Hash, MessageSquareText, MessagesSquare, Mic, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { stopDictation, useDictation } from "../chat/Dictation";
import { AgentIcon } from "../chat/AgentIcon";
import { agentOf } from "../chat/agents";
import { PermissionCard } from "../chat/PermissionCard";
import { answerPermission } from "../chat/useChat";
import { ciOverview, since } from "../repos/model";
import { useRepos } from "../repos/useRepos";
import { openPalette } from "../palette/Palette";
import { PanelTabs, type PanelScope } from "../panels/PanelTabs";
import type { PanelsState } from "../panels/usePanels";
import { SidebarToggle } from "./Sidebar";
import { byRepo, useGitFeed, type FeedItem } from "./useGitFeed";
import type { Waiting } from "./useNeedsYou";

/** Doubles as the window's title bar in Tauri (drag region; the traffic lights sit in `.brand`). Left: panels; centre: search; right: the Channels switch and the bell (Needs you, Git). */
export function TopBar(props: { waiting: Waiting[]; panels: PanelsState; folders: Record<string, Folder[]>; focus?: PanelScope; channels: boolean; onChannels: () => void; sidebarOpen: boolean; onSidebar: () => void }) {
  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="topbar-side" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region><img src="/logo.svg" alt="tandem" width="20" height="20" draggable={false} /></div>
        <SidebarToggle open={props.sidebarOpen} onToggle={props.onSidebar} />
      </div>
      {!props.channels && <PanelTabs state={props.panels} focus={props.focus} />}
      <div className="topbar-fill" data-tauri-drag-region>
        <button className="search topbar-search" onClick={openPalette} aria-keyshortcuts="Meta+K">
          <Search size={16} aria-hidden /><span>Search conversations or go to…</span><kbd>{keys("⌘K")}</kbd>
        </button>
      </div>
      <DictationChip />
      <button className="head-btn channels-switch" role="switch" aria-checked={props.channels} title={props.channels ? "Back to the canvas and panel tabs" : "See everything as channels: panels in a rail, groups as channels, conversations as messages"} onClick={props.onChannels}>
        <Hash size={16} aria-hidden /><span>Channels</span><i aria-hidden />
      </button>
      <Bellbox waiting={props.waiting} panels={props.panels} folders={props.folders} />
    </header>
  );
}

type Tab = "needs" | "git";

/** One bell, two tabs: conversations waiting on you, and code-host news (CI, deploys, PR comments) by repo. Opens on whichever fired last. */
function Bellbox({ waiting, panels, folders }: { waiting: Waiting[]; panels: PanelsState; folders: Record<string, Folder[]> }) {
  const feed = useGitFeed();
  const { statuses } = useRepos();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("needs");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  useEffect(() => { if (open && tab === "git") feed.markRead(); }, [open, tab, feed.unread]);

  const live = (statuses ?? []).filter((s) => s.fetchedAt > 0);
  const ci = ciOverview(live);
  const newestNeed = Math.max(0, ...waiting.flatMap((w) => w.requests.map((r) => r.ts)));
  const failingUnread = feed.items.some((i) => !i.read && i.kind === "ci-failed");
  const toggle = () => {
    if (!open) setTab(waiting.length && (newestNeed >= feed.newest || !feed.unread) ? "needs" : "git");
    setOpen(!open);
  };
  const goConv = async (id: string) => {
    const conv = await api("GET /api/conversations/:id", { params: { id } });
    panels.select(conv.panelId);
    location.hash = `#/canvas/${id}`;
    setOpen(false);
  };
  const go = (link: string) => { location.hash = link; setOpen(false); };

  const label = waiting.length ? "Needs you" : ci.failing.length ? `CI ${ci.failing.length} failing` : feed.unread ? "Git news" : ci.running ? `CI ${ci.running} running` : "All clear";
  const count = waiting.length || feed.unread; // amber counts only what waits for you; git news has its own tab
  return (
    <div className="needs-you-wrap" ref={box}>
      <button className="needs-you" data-waiting={waiting.length > 0 || undefined} data-kind={!waiting.length && (ci.failing.length || failingUnread) ? "err" : undefined}
        aria-expanded={open} aria-haspopup="dialog" onClick={toggle}>
        <Bell size={16} aria-hidden />
        <span>{label}</span>
        {count > 0 && <span className="count">{count}</span>}
      </button>
      {open && (
        <div className="pop needs-pop" role="dialog" aria-label="Notifications">
          <div className="seg bell-tabs" role="tablist">
            <button role="tab" aria-selected={tab === "needs"} onClick={() => setTab("needs")}>Needs you{waiting.length > 0 && <span className="count"> {waiting.length}</span>}</button>
            <button role="tab" aria-selected={tab === "git"} onClick={() => setTab("git")}>Git{feed.unread > 0 && <span className="count"> {feed.unread}</span>}</button>
          </div>
          {tab === "needs" && (waiting.length === 0 ? <p className="dim">No conversation is waiting on you.</p> : waiting.map((w) => (
            <section key={w.conv.id} className="needs-item">
              <header>
                <AgentIcon agent={w.conv.agent} size={16} />
                <div>
                  <b>{w.conv.title || "New conversation"}</b>
                  <small>{[agentOf(w.conv.agent).label, ...w.conv.folderIds.flatMap((id) => folders[w.conv.panelId]?.find((f) => f.id === id)?.name ?? [])].join(" · ")}</small>
                </div>
                <button className="btn-ghost" onClick={() => void goConv(w.conv.id)}>Open conversation</button>
              </header>
              {w.requests.map((r) => (
                <PermissionCard key={r.id} request={r} agent={w.conv.agent} folders={folders[w.conv.panelId] ?? []} onAnswer={(...a) => answerPermission(r, ...a)} />
              ))}
            </section>
          )))}
          {tab === "git" && (
            <>
              {ci.failing.length > 0 && (
                <section className="bell-group" aria-label="Failing now">
                  <h3>Failing now</h3>
                  {ci.failing.map((f, i) => (
                    <button key={i} className="ci-item" onClick={() => go(f.link)}>
                      <CircleAlert size={16} aria-hidden /><span><b>{f.repo}</b> {f.label}</span>
                    </button>
                  ))}
                </section>
              )}
              {ci.failing.length === 0 && live.length > 0 && <p className="dim">{ci.running ? `${ci.running} check${ci.running === 1 ? "" : "s"} running.` : "Every check and the latest deploys are green."}</p>}
              {byRepo(feed.items).map((g) => (
                <section key={g.repo} className="bell-group" aria-label={g.repo}>
                  <h3>{g.repo}</h3>
                  {g.items.slice(0, 8).map((i) => <FeedRow key={i.id} item={i} onGo={go} onConv={(id) => void goConv(id)} />)}
                </section>
              ))}
              {feed.items.length === 0 && <p className="dim">CI results, deploys and PR comments show up here as they happen.</p>}
              <div className="pr-row">
                <button className="btn-ghost" onClick={() => go("#/repos")}>Open Repos</button>
                <span className="fill" />
                {feed.items.length > 0 && <button className="link-btn" onClick={feed.clear}>Clear</button>}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

const FEED_ICON = { "ci-failed": CircleAlert, "ci-passed": CircleCheck, comment: MessagesSquare } as const;

function FeedRow({ item, onGo, onConv }: { item: FeedItem; onGo: (link: string) => void; onConv: (id: string) => void }) {
  const Icon = FEED_ICON[item.kind];
  return (
    <div className="bell-row" data-kind={item.kind} data-unread={!item.read || undefined}>
      <button className="ci-item" onClick={() => item.link && onGo(item.link)} disabled={!item.link}>
        <Icon size={16} aria-hidden />
        <span><b>{item.title.split(": ")[0]}</b> {item.body} <span className="dim">· {since(item.at)}</span></span>
      </button>
      {item.convId && <button className="icon-btn" title="Open the conversation behind it" aria-label="Open the conversation behind it" onClick={() => onConv(item.convId!)}><MessageSquareText size={16} aria-hidden /></button>}
    </div>
  );
}

/** A dictation keeps going while you look elsewhere (CI, a repo, VS Code): a fixed-size sign that it listens; a click stops it. */
function DictationChip() {
  const d = useDictation();
  if (!d) return null;
  const label = d.state === "failed" ? "Dictation failed" : d.state === "finishing" ? "Finishing…" : "Listening";
  return (
    <button className="ci-chip dictation-chip" data-kind={d.state === "failed" ? "err" : undefined} data-state={d.state} disabled={d.state === "finishing"}
      title={d.state === "failed" ? `${d.live}. Click to dismiss` : "Stop dictation: the words stay in their text box"} onClick={stopDictation}>
      <Mic size={16} aria-hidden /><span>{label}</span>
    </button>
  );
}
