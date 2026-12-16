import { Database } from "bun:sqlite";
import schema from "./schema.sql" with { type: "text" };

/** Open (or create) the AIDE database and apply the schema. Use ":memory:" in tests. */
export function openDb(path: string): Database {
  const db = new Database(path, { create: true, strict: true });
  db.exec(schema);
  return db;
}
