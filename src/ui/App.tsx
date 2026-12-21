import { useEffect, useState } from "react";
import { AppSuggestions } from "./apps/Suggestion";
import DiffPage from "./diff/Page";
import { FocusContext, useFocusData } from "./focus/Page";
import { subscribe } from "./lib/api";
import { beep, notify } from "./lib/beep";
import { getSettings } from "./settings/store";
import { Palette } from "./palette/Palette";
import { PanelsContext, usePanels } from "./panels/usePanels";
import { LiveDock } from "./shell/LiveDock";
import { Rail } from "./shell/Rail";
import { sections, type SectionId } from "./shell/sections";
import { TopBar } from "./shell/TopBar";
import { useNeedsYou } from "./shell/useNeedsYou";

// dev only: `?fake=1` (or `?fake=empty`) fakes the conversation routes until the agent runtime lands
if (import.meta.env.DEV && new URLSearchParams(location.search).has("fake")) await import("./chat/fake");

export function App() {
  const [section, setSection] = useState<SectionId>("canvas");
  const panels = usePanels();
  const needsYou = useNeedsYou();
  const focus = useFocusData(panels.panels.map((p) => p.id));
  const [dock, setDock] = useState(false);

  // Ctrl+1..7 switch sections (Cmd+1..3 are kept for panel tabs); e.code keeps it layout-independent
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
      if (!e.metaKey || e.key !== ",") return;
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
    if (s.sounds) beep(event.kind === "done" || event.kind === "ci-passed" ? "done" : "needs-you");
    if (s.systemNotifications) notify(event.title, event.body).catch((err) => console.error("[notify] failed:", err));
  }), []);

  const { Page } = sections.find((s) => s.id === section)!;
  // Diff mode stays mounted once opened (hidden elsewhere): its VS Code iframe takes seconds to boot
  const [diffOpened, setDiffOpened] = useState(false);
  if (section === "diff" && !diffOpened) setDiffOpened(true);
  return (
    <div className="shell" data-dock={dock ? "open" : "closed"}>
      <TopBar waiting={needsYou} panels={panels} dockOpen={dock} onDock={() => setDock(true)} />
      <Rail active={section} onSelect={setSection} />
      <main className="content">
        <PanelsContext.Provider value={panels}>
          <FocusContext.Provider value={focus}>
            {section !== "diff" && <Page key={panels.active?.id} />}
            {diffOpened && <div className="keep-mounted" hidden={section !== "diff"}><DiffPage key={panels.active?.id} /></div>}
            <Palette />
            <AppSuggestions />
          </FocusContext.Provider>
        </PanelsContext.Provider>
      </main>
      <LiveDock panels={panels} open={dock} onToggle={() => setDock((d) => !d)} />
    </div>
  );
}
