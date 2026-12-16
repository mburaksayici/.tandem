// SQL for the apps table. `running` is not stored: the runner knows.
import type { Database } from "bun:sqlite";
import type { Id, InternalApp } from "@shared/types";
import type { AppManifest } from "./manifest";

export type StoredApp = Omit<InternalApp, "running">;

interface AppRow {
  id: string; panel_id: string; conv_id: string | null; name: string; cwd: string; run: string;
  url: string | null; port: number | null; screenshot_path: string | null; created_at: number;
}

const toApp = (r: AppRow): StoredApp => ({
  id: r.id, panelId: r.panel_id, convId: r.conv_id, name: r.name, cwd: r.cwd, run: r.run, url: r.url, port: r.port,
  screenshotPath: r.screenshot_path, createdAt: r.created_at,
});

export const listApps = (db: Database): StoredApp[] =>
  db.query<AppRow, []>("SELECT * FROM apps ORDER BY created_at DESC").all().map(toApp);

export function getApp(db: Database, id: Id): StoredApp | null {
  const r = db.query<AppRow, [string]>("SELECT * FROM apps WHERE id = ?").get(id);
  return r ? toApp(r) : null;
}

export const appForConversation = (db: Database, convId: Id): StoredApp | null => {
  const r = db.query<AppRow, [string]>("SELECT * FROM apps WHERE conv_id = ? ORDER BY created_at LIMIT 1").get(convId);
  return r ? toApp(r) : null;
};

export function insertApp(db: Database, panelId: Id, convId: Id | null, m: AppManifest, now = Date.now()): StoredApp {
  const id = crypto.randomUUID();
  db.run("INSERT INTO apps (id, panel_id, conv_id, name, cwd, run, url, port, screenshot_path, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)",
    [id, panelId, convId, m.name, m.cwd, m.run, m.url, m.port, now]);
  return getApp(db, id)!;
}

export function updateApp(db: Database, id: Id, m: AppManifest): StoredApp {
  db.run("UPDATE apps SET name = ?, cwd = ?, run = ?, url = ?, port = ? WHERE id = ?", [m.name, m.cwd, m.run, m.url, m.port, id]);
  return getApp(db, id)!;
}

export function setScreenshot(db: Database, id: Id, path: string): StoredApp {
  db.run("UPDATE apps SET screenshot_path = ? WHERE id = ?", [path, id]);
  return getApp(db, id)!;
}

export const panelFolderPaths = (db: Database, panelId: Id): string[] =>
  db.query<{ path: string }, [string]>("SELECT path FROM folders WHERE panel_id = ?").all(panelId).map((r) => r.path);

export const folderPaths = (db: Database, folderIds: Id[]): string[] =>
  folderIds.flatMap((id) => db.query<{ path: string }, [string]>("SELECT path FROM folders WHERE id = ?").all(id).map((r) => r.path));
