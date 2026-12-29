import { mod } from "./lib/keys";
import { LightboxHost } from "./chat/Lightbox";
import { useEffect, useRef, useState } from "react";
import { AppSuggestions } from "./apps/Suggestion";
import Workbench from "./diff/Page";
import { FocusContext, useFocusData } from "./focus/Page";
import { subscribe } from "./lib/api";
import { beep, notify } from "./lib/beep";
import { pingsOf, waits } from "./canvas/pings";
import { getSettings, useSettings } from "./settings/store";
import { Palette } from "./palette/Palette";
import { Onboarding, onboarded } from "./onboarding/Onboarding";
import { PanelTabs } from "./panels/PanelTabs";
import { PanelsContext, usePanels } from "./panels/usePanels";
import { useArrowNav } from "./shell/arrows";
import { useAutoFix } from "./repos/autofix";
import { Sidebar, useSidebar } from "./shell/Sidebar";
import { sections, type SectionId } from "./shell/sections";
import { TopBar } from "./shell/TopBar";
import { useNeedsYou, WaitingContext } from "./shell/useNeedsYou";

// dev only: `?fake=1` (or `?fake=empty`) fakes the conversation routes until the agent runtime lands
if (import.meta.env.DEV && new URLSearchParams(location.search).has("fake")) await import("./chat/fake");

export function App() {
  const [section, setSection] = useState<SectionId>("canvas");
  const panels = usePanels();
  const needsYou = useNeedsYou();
  const focus = useFocusData(panels.panels.map((p) => p.id));
  const [{ channels }, updateSettings] = useSettings();
  const sidebar = useSidebar(section, channels);
  const [guide, setGuide] = useState(() => !onboarded());
  useArrowNav();
  useAutoFix();
  const panelsRef = useRef(panels.panels); // read by the long-lived notify subscription
  panelsRef.current = panels.panels;

  // Ctrl+1..9 switch sections (Cmd+1..3 are kept for panel tabs); e.code keeps it layout-independent
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !e.code.startsWith("Digit")) return;
      const target = sections[Number(e.code.slice(5)) - 1];
      if (!target) return;
      e.preventDefault();
      setSection(target.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // `#/<section>/...` navigates between sections (e.g. a turn diff opens `#/diff/<convId>/<turn>`); the page reads the rest
  useEffect(() => {
    const onHash = () => {
      const target = sections.find((s) => s.id === location.hash.split("/")[1]);
      if (target) setSection(target.id);
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // ⌘, opens Settings, as in every Mac app
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!mod(e) || e.key !== ",") return;
      e.preventDefault();
      location.hash = "#/settings";
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => subscribe((event) => {
    if (event.type !== "notify") return;
    const s = getSettings();
    if (event.kind === "ci-failed" && !s.ciFailures) return;
    if (event.kind === "ci-passed" && !s.ciPasses) return;
    if (event.kind === "comment" && !s.prComments) return;
    const voice = panelsRef.current.find((p) => p.id === event.panelId)?.order; // each panel's own "done" sound
    if (s.sounds) beep(event.kind === "done" || event.kind === "ci-passed" || event.kind === "comment" ? "done" : "needs-you", voice);
    if (s.systemNotifications) notify(event.title, event.body).catch((err) => console.error("[notify] failed:", err));
  }), []);

  const { Page } = sections.find((s) => s.id === section)!;
  // Diff and VS Code modes stay mounted (hidden elsewhere): a VS Code window, once opened, takes seconds to boot again
  const workbench = section === "diff" || section === "code";
  const scope = section === "focus" ? { all: focus.scope === "all", pick: (id: string | null) => focus.setScope(id ? `panel:${id}` : "all") } : undefined;
  const pings = pingsOf(focus.convs, focus.alerts);
  const news = (panelId: string) => { const mine = pings.filter((c) => c.panelId === panelId); return { waiting: mine.filter(waits).length, unread: mine.length > 0 }; };
  return (
    <div className="shell" data-channels={channels || undefined} data-working={focus.convs.some((c) => c.state === "running") || undefined} data-sidebar={sidebar.open ? "open" : "closed"}>
      <TopBar waiting={needsYou} panels={panels} folders={focus.folders} focus={scope} channels={channels}
        onChannels={() => { updateSettings({ channels: !channels }); if (!channels) setSection("canvas"); }} sidebarOpen={sidebar.open} onSidebar={sidebar.toggle} />
      <Sidebar active={section} onSelect={setSection} open={sidebar.open} waiting={needsYou} panels={panels} rail={channels && <PanelTabs state={panels} focus={scope} news={news} />} />
      <main className="content">
        <PanelsContext.Provider value={panels}>
          <FocusContext.Provider value={focus}><WaitingContext.Provider value={needsYou}>
            {!workbench && <Page key={panels.active?.id} />}
            <div className="keep-mounted" hidden={!workbench}><Workbench section={section === "code" ? "code" : "diff"} /></div>
            <Palette />
            <LightboxHost />
            <AppSuggestions />
            {guide && <Onboarding onDone={() => setGuide(false)} />}
          </WaitingContext.Provider></FocusContext.Provider>
        </PanelsContext.Provider>
      </main>
    </div>
  );
}
