import type { Database } from "bun:sqlite";
import type { ServerEvent } from "@shared/api";

/** Dependencies every server area gets. Pass it in; never import globals. */
export interface ServerCtx {
  db: Database;
  dataDir: string; // ~/.tandem (or TANDEM_DATA_DIR)
  emit(event: ServerEvent): void; // broadcast to all connected UIs
}
