import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";

/** One-time move of the pre-rename data folder (~/.aide, aide.db) to ~/.tandem. Never touches an existing ~/.tandem.
 *  shortcut: delete this once every install has launched the renamed app once. */
export function migrateLegacyDataDir(home: string): void {
  const old = join(home, ".aide"), dir = join(home, ".tandem");
  if (existsSync(dir) || !existsSync(old)) return;
  renameSync(old, dir);
  for (const s of ["", "-wal", "-shm"]) {
    if (existsSync(join(dir, `aide.db${s}`))) renameSync(join(dir, `aide.db${s}`), join(dir, `tandem.db${s}`));
  }
}
