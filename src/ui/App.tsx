import { useEffect, useState } from "react";
import { subscribe } from "./lib/api";
import { beep, notify } from "./lib/beep";
import { Rail } from "./shell/Rail";
import { sections, type SectionId } from "./shell/sections";
import { TopBar } from "./shell/TopBar";

export function App() {
  const [section, setSection] = useState<SectionId>("canvas");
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
  return (
    <div className="shell">
      <TopBar needsYouCount={needsYou.size} />
      <Rail active={section} onSelect={setSection} />
      <main className="content">
        <Page />
      </main>
    </div>
  );
}
