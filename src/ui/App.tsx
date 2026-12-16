import { useEffect, useState } from "react";
import { AppSuggestions } from "./apps/Suggestion";
import DiffPage from "./diff/Page";
import { subscribe } from "./lib/api";
import { beep, notify } from "./lib/beep";
import { Palette } from "./palette/Palette";
import { PanelsContext, usePanels } from "./panels/usePanels";
import { Rail } from "./shell/Rail";
import { sections, type SectionId } from "./shell/sections";
import { TopBar } from "./shell/TopBar";

// dev only: `?fake=1` (or `?fake=empty`) fakes the conversation routes until the agent runtime lands
if (import.meta.env.DEV && new URLSearchParams(location.search).has("fake")) await import("./chat/fake");

export function App() {
  const [section, setSection] = useState<SectionId>("canvas");
  const panels = usePanels();
  // shortcut: counts only conversations that entered needs-you since launch; seed from the server once conversations exist
  const [needsYou, setNeedsYou] = useState<ReadonlySet<string>>(new Set());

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

  useEffect(() => subscribe((event) => {
    if (event.type === "notify") {
      beep(event.kind === "done" ? "done" : "needs-you");
      notify(event.title, event.body).catch((err) => console.error("[notify] failed:", err));
    }
    if (event.type === "state.changed") {
      setNeedsYou((prev) => {
        const next = new Set(prev);
        if (event.to === "needs-you") next.add(event.convId);
        else next.delete(event.convId);
        return next;
      });
    }
  }), []);

  const { Page } = sections.find((s) => s.id === section)!;
  // Diff mode stays mounted once opened (hidden elsewhere): its VS Code iframe takes seconds to boot
  const [diffOpened, setDiffOpened] = useState(false);
  if (section === "diff" && !diffOpened) setDiffOpened(true);
  return (
    <div className="shell">
      <TopBar needsYouCount={needsYou.size} panels={panels} />
      <Rail active={section} onSelect={setSection} />
      <main className="content">
        <PanelsContext.Provider value={panels}>
          {section !== "diff" && <Page key={panels.active?.id} />}
          {diffOpened && <div className="keep-mounted" hidden={section !== "diff"}><DiffPage key={panels.active?.id} /></div>}
          <Palette />
          <AppSuggestions />
        </PanelsContext.Provider>
      </main>
    </div>
  );
}
