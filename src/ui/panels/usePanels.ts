import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Folder, Panel } from "@shared/types";
import { api, subscribe } from "../lib/api";

const ACTIVE_KEY = "tandem.panel";
export const MAX_PANELS = 4; // mirrors the server's limit

/** All panels, the active one (kept in localStorage) and the active panel's folders. Lives in App. */
export function usePanels() {
  const [panels, setPanels] = useState<Panel[]>([]);
  const [activeId, setActiveId] = useState(() => localStorage.getItem(ACTIVE_KEY));
  const [folders, setFolders] = useState<Folder[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const active = panels.find((p) => p.id === activeId) ?? panels[0] ?? null;
  const activeIdRef = useRef<string | null>(null); // read by the long-lived subscription below
  activeIdRef.current = active?.id ?? null;

  useEffect(() => {
    api("GET /api/panels").then(setPanels, (err: Error) => setLoadError(err.message));
    return subscribe((e) => {
      if (e.type === "panel.updated") {
        setPanels((prev) => [...prev.filter((p) => p.id !== e.panel.id), e.panel].sort((a, b) => a.order - b.order));
      }
      if (e.type === "folders.updated" && e.panelId === activeIdRef.current) setFolders(e.folders);
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    localStorage.setItem(ACTIVE_KEY, active.id);
    setFolders([]);
    let stale = false;
    api("GET /api/panels/:id/folders", { params: { id: active.id } }).then((f) => stale || setFolders(f), (err: Error) => setLoadError(err.message));
    return () => { stale = true; };
  }, [active?.id]);

  const add = useCallback(async () => {
    const used = new Set(panels.map((p) => p.name));
    let n = panels.length + 1;
    while (used.has(`Panel ${n}`)) n++;
    const panel = await api("POST /api/panels", { body: { name: `Panel ${n}` } });
    setPanels((prev) => (prev.some((p) => p.id === panel.id) ? prev : [...prev, panel]));
    setActiveId(panel.id);
  }, [panels]);

  const rename = (id: string, name: string) => api("PATCH /api/panels/:id", { params: { id }, body: { name } });

  /** Soft delete: its open conversations are closed into History first, so none keeps running unseen. */
  const remove = async (id: string) => {
    const open = await api("GET /api/panels/:id/conversations", { params: { id } });
    await Promise.all(open.map((c) => api("POST /api/conversations/:id/close", { params: { id: c.id } })));
    await api("DELETE /api/panels/:id", { params: { id } });
    setPanels((prev) => prev.filter((p) => p.id !== id));
  };

  const addFolders = (paths: string[]) => api("POST /api/panels/:id/folders", { params: { id: active!.id }, body: { paths } });
  const removeFolder = (id: string) => api("DELETE /api/folders/:id", { params: { id } });

  return { panels, active, select: setActiveId, add, rename, remove, folders, addFolders, removeFolder, loadError };
}

export type PanelsState = ReturnType<typeof usePanels>;

export const PanelsContext = createContext<PanelsState | null>(null);

/** The active panel and its folders, for any page (canvas, chat, history, timeline...). */
export function usePanelsContext(): PanelsState {
  const ctx = useContext(PanelsContext);
  if (!ctx) throw new Error("usePanelsContext outside <PanelsContext.Provider>");
  return ctx;
}
