PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS panels (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, "order" INTEGER NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  path TEXT NOT NULL, name TEXT NOT NULL, is_git INTEGER NOT NULL, github_repo TEXT, remote_url TEXT,
  UNIQUE(panel_id, path)
);
-- forge sign-ins: the non-secret part (the secret is in the keychain); a row also tells which forge a self-hosted host runs
CREATE TABLE IF NOT EXISTS forge_accounts (
  forge TEXT NOT NULL, host TEXT NOT NULL, login TEXT, username TEXT, saved_at INTEGER NOT NULL,
  PRIMARY KEY (forge, host)
);
CREATE TABLE IF NOT EXISTS tracker_accounts (
  kind TEXT NOT NULL, host TEXT NOT NULL, login TEXT, username TEXT, scope TEXT, saved_at INTEGER NOT NULL,
  PRIMARY KEY (kind, host)
);
-- a feature: conversations the user lassoed together on the canvas
CREATE TABLE IF NOT EXISTS features (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  name TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, panel_id TEXT NOT NULL REFERENCES panels(id) ON DELETE CASCADE,
  feature_id TEXT REFERENCES features(id) ON DELETE SET NULL,
  agent TEXT NOT NULL DEFAULT 'claude', model TEXT, permission_mode TEXT NOT NULL DEFAULT 'default', effort TEXT, thinking INTEGER NOT NULL DEFAULT 1, remote INTEGER NOT NULL DEFAULT 0, remote_session_url TEXT, agent_session_id TEXT,
  title TEXT NOT NULL DEFAULT '', summary TEXT NOT NULL DEFAULT '', steps TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'idle', status TEXT NOT NULL DEFAULT 'open',
  x REAL NOT NULL DEFAULT 0, y REAL NOT NULL DEFAULT 0, is_app INTEGER NOT NULL DEFAULT 0, forked_from TEXT REFERENCES conversations(id) ON DELETE SET NULL, cost_usd REAL NOT NULL DEFAULT 0, tokens INTEGER NOT NULL DEFAULT 0,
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
-- images inside tool results: files in <data dir>/images, shared by the conversations that use them
CREATE TABLE IF NOT EXISTS conv_images (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  name TEXT NOT NULL, PRIMARY KEY (name, conv_id)
);
-- What a conversation's turns pushed: commits, the branch they were on, PRs it opened. Code-host events match back on these.
CREATE TABLE IF NOT EXISTS conv_links (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  repo_key TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, ts INTEGER NOT NULL,
  PRIMARY KEY (repo_key, kind, value, conv_id)
);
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
-- model providers: the non-secret part (the API key is in the keychain); `agents` = JSON array of agent kinds bound to it
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, preset_id TEXT, endpoints TEXT NOT NULL, model TEXT,
  key_hint TEXT NOT NULL, agents TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL
);

-- Small server-side preferences, e.g. helper_agent (the agent tandem runs its own jobs on).
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Full-text search over conversations (title + summary) and message text.
CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  conv_id UNINDEXED, kind UNINDEXED, text, tokenize = 'porter unicode61'
);
