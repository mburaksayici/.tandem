PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS panels (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, "order" INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, is_git INTEGER NOT NULL, github_repo TEXT,
  UNIQUE(panel_id, path)
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  agent TEXT NOT NULL DEFAULT 'claude', agent_session_id TEXT,
  title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'idle', status TEXT NOT NULL DEFAULT 'open',
  x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, is_app INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, closed_at INTEGER
);
CREATE TABLE IF NOT EXISTS conversation_folders (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, PRIMARY KEY (conv_id, folder_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  turn INTEGER NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, raw TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conv_id, ts);
CREATE TABLE IF NOT EXISTS turn_diffs (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  turn INTEGER NOT NULL, json TEXT NOT NULL, PRIMARY KEY (conv_id, turn)
);
CREATE TABLE IF NOT EXISTS timeline_entries (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  conv_id TEXT REFERENCES conversations(id) ON DELETE SET NULL, ts INTEGER NOT NULL,
  title TEXT NOT NULL, paragraph TEXT NOT NULL, folder_ids TEXT NOT NULL, commits TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apps (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  conv_id TEXT REFERENCES conversations(id) ON DELETE SET NULL, name TEXT NOT NULL, cwd TEXT NOT NULL,
  run TEXT NOT NULL, url TEXT, port INTEGER, screenshot_path TEXT, created_at INTEGER NOT NULL
);

-- Full-text search over conversations (title + summary) and message text.
CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  conv_id UNINDEXED, kind UNINDEXED, text, tokenize = 'porter unicode61'
);
