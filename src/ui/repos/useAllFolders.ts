import type { Folder } from "@shared/types";
import { useEffect, useState } from "react";
import { api, subscribe } from "../lib/api";
import { usePanelsContext } from "../panels/usePanels";

/** Folders of every panel: repos come from all panels, the panels context only loads the active one's. */
export function useAllFolders() {
  const { panels } = usePanelsContext();
  const [folders, setFolders] = useState<Folder[]>([]);
  const ids = panels.map((p) => p.id).join();
  useEffect(() => {
    let stale = false;
    Promise.all(panels.map((p) => api("GET /api/panels/:id/folders", { params: { id: p.id } }))).then(
      (lists) => stale || setFolders(lists.flat()),
      (err: Error) => console.error("[folders] load failed:", err),
    );
    const unsubscribe = subscribe((e) => { if (e.type === "folders.updated") setFolders((prev) => [...prev.filter((f) => f.panelId !== e.panelId), ...e.folders]); });
    return () => { stale = true; unsubscribe(); };
  }, [ids]);
  return folders;
}
