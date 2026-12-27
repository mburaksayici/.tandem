import { Database } from "bun:sqlite";
import schema from "./schema.sql" with { type: "text" };

/** Open (or create) the tandem database and apply the schema. Use ":memory:" in tests. */
export function openDb(path: string): Database {
  const db = new Database(path, { create: true, strict: true });
  // two servers (app + dev) may share this file: wait for the lock instead of failing "database is locked"
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;"); // NORMAL is crash-safe in WAL and skips an fsync per message
  db.exec(schema);
  // databases made before conversations had a model
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "model")) db.exec("ALTER TABLE conversations ADD COLUMN model TEXT");
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "permission_mode")) db.exec("ALTER TABLE conversations ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'default'");
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "effort")) {
    db.exec("ALTER TABLE conversations ADD COLUMN effort TEXT");
    db.exec("ALTER TABLE conversations ADD COLUMN thinking INTEGER NOT NULL DEFAULT 1");
  }
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "cost_usd")) {
    db.exec("ALTER TABLE conversations ADD COLUMN cost_usd REAL NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE conversations ADD COLUMN tokens INTEGER NOT NULL DEFAULT 0");
  }
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "feature_id")) db.exec("ALTER TABLE conversations ADD COLUMN feature_id TEXT REFERENCES features(id) ON DELETE SET NULL");
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "remote")) {
    db.exec("ALTER TABLE conversations ADD COLUMN remote INTEGER NOT NULL DEFAULT 0");
    db.exec("ALTER TABLE conversations ADD COLUMN remote_session_url TEXT");
  }
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "forked_from")) db.exec("ALTER TABLE conversations ADD COLUMN forked_from TEXT REFERENCES conversations(id) ON DELETE SET NULL");
  if (!db.query<{ name: string }, []>("PRAGMA table_info(conversations)").all().some((c) => c.name === "steps")) db.exec("ALTER TABLE conversations ADD COLUMN steps TEXT NOT NULL DEFAULT '[]'");
  // folders made before tandem knew forges other than GitHub
  if (!db.query<{ name: string }, []>("PRAGMA table_info(folders)").all().some((c) => c.name === "remote_url")) db.exec("ALTER TABLE folders ADD COLUMN remote_url TEXT");
  // panels are soft deleted: removed ones keep their conversations in History and can be restored
  if (!db.query<{ name: string }, []>("PRAGMA table_info(panels)").all().some((c) => c.name === "deleted_at")) db.exec("ALTER TABLE panels ADD COLUMN deleted_at INTEGER");
  return db;
}
