import { Bell, CircleAlert, CircleCheck, CircleDot, Mic, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { stopDictation, useDictation } from "../chat/Dictation";
import { PermissionCard } from "../chat/PermissionCard";
import { ciOverview } from "../repos/model";
import { useRepos } from "../repos/useRepos";
import { openPalette } from "../palette/Palette";
import { PanelTabs } from "../panels/PanelTabs";
import type { PanelsState } from "../panels/usePanels";
import type { useFocusData } from "../focus/Page";
import { SidebarToggle } from "./Sidebar";
import type { Waiting } from "./useNeedsYou";

/** Doubles as the window's title bar in Tauri (drag region; the traffic lights sit in `.brand`). Left: panels; centre: search; right: what needs you. */
export function TopBar(props: { waiting: Waiting[]; panels: PanelsState; focus?: ReturnType<typeof useFocusData>; sidebarOpen: boolean; onSidebar: () => void }) {
  const count = props.waiting.length;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  useEffect(() => { if (!count) setOpen(false); }, [count]);

  const goTo = (w: Waiting) => {
    props.panels.select(w.conv.panelId);
    location.hash = `#/canvas/${w.conv.id}`;
    setOpen(false);
  };

  return (
    <header className="topbar" data-tauri-drag-region>
      <div className="topbar-side" data-tauri-drag-region>
        <div className="brand" data-tauri-drag-region><img src="/logo.svg" alt="tandem" width="20" height="20" draggable={false} /></div>
        <SidebarToggle open={props.sidebarOpen} onToggle={props.onSidebar} />
      </div>
      <PanelTabs state={props.panels} focus={props.focus && { all: props.focus.scope === "all", pick: (id) => props.focus!.setScope(id ? `panel:${id}` : "all") }} />
      <div className="topbar-fill" data-tauri-drag-region>
        <button className="search topbar-search" onClick={openPalette} aria-keyshortcuts="Meta+K">
          <Search size={15} strokeWidth={1.75} aria-hidden /><span>Search conversations or go to…</span><kbd>⌘K</kbd>
        </button>
      </div>
      <DictationChip />
      <CiChip />
      <div className="needs-you-wrap" ref={box}>
        <button className="needs-you" data-waiting={count > 0 || undefined} disabled={!count} aria-expanded={open} aria-haspopup="dialog"
          onClick={() => setOpen((o) => !o)}>
          <Bell size={16} strokeWidth={1.75} aria-hidden />
          <span>{count ? "Needs you" : "All clear"}</span>
          {count > 0 && <span className="count">{count}</span>}
        </button>
        {open && (
          <div className="pop needs-pop" role="dialog" aria-label="Needs you">
            {props.waiting.map((w) => (
              <section key={w.conv.id} className="needs-item">
                <header>
                  <b>{w.conv.title}</b>
                  <button className="btn-ghost" onClick={() => goTo(w)}>Open conversation</button>
                </header>
                {w.requests.map((r) => (
                  <PermissionCard key={r.id} request={r} folders={[]}
                    onAnswer={(allow, message) => api("POST /api/permissions/:id", { params: { id: r.id }, body: { allow, ...(message ? { message } : {}) } }).then(() => undefined)} />
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </header>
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

/** CI/CD at a glance across connected repos: red when something fails, amber while checks run. Click lists what failed. */
function CiChip() {
  const { statuses } = useRepos();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey); };
  }, [open]);
  const live = (statuses ?? []).filter((s) => s.fetchedAt > 0);
  if (!live.length) return null;
  const { failing, running } = ciOverview(live);
  const kind = failing.length ? "err" : running ? "warn" : "ok";
  const Icon = failing.length ? CircleAlert : running ? CircleDot : CircleCheck;
  const label = failing.length ? `CI ${failing.length} failing` : running ? `CI ${running} running` : "CI passing";
  const go = (link: string) => { location.hash = link; setOpen(false); };
  return (
    <div className="needs-you-wrap" ref={box}>
      <button className="ci-chip" data-kind={kind} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        <Icon size={16} aria-hidden /><span>{label}</span>
      </button>
      {open && (
        <div className="pop needs-pop" role="dialog" aria-label="CI/CD">
          {failing.length === 0 && <p className="dim">{running ? `${running} check${running === 1 ? "" : "s"} running. You get a notification when they finish.` : "Every check and the latest deploys are green."}</p>}
          {failing.map((f, i) => (
            <button key={i} className="ci-item" onClick={() => go(f.link)}>
              <CircleAlert size={16} aria-hidden /><span><b>{f.repo}</b> {f.label}</span>
            </button>
          ))}
          <button className="btn-ghost" onClick={() => go("#/repos")}>Open Repos</button>
        </div>
      )}
    </div>
  );
}
