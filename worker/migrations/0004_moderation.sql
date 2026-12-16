-- Dashboard-only moderation. Discord role IDs are links, never role mutations.
CREATE TABLE IF NOT EXISTS panel_roles (
  guild TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
  color TEXT NOT NULL, discord_id TEXT, permissions TEXT NOT NULL,
  PRIMARY KEY (guild, id), UNIQUE (guild, name), UNIQUE (guild, discord_id)
);
CREATE TABLE IF NOT EXISTS panel_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, guild TEXT NOT NULL,
  actor TEXT NOT NULL, author TEXT NOT NULL, target TEXT NOT NULL, username TEXT NOT NULL,
  kind TEXT NOT NULL, reason TEXT NOT NULL, created INTEGER NOT NULL,
  previous INTEGER NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
  edited INTEGER, completed_by TEXT, completed_at INTEGER
);
CREATE INDEX IF NOT EXISTS panel_logs_feed ON panel_logs(guild,id);
CREATE INDEX IF NOT EXISTS panel_logs_history ON panel_logs(guild,target,id);
CREATE TABLE IF NOT EXISTS panel_shifts (
  guild TEXT NOT NULL, member TEXT NOT NULL, name TEXT NOT NULL, started INTEGER,
  paused INTEGER, breaks INTEGER NOT NULL DEFAULT 0, worked INTEGER NOT NULL DEFAULT 0,
  leave_until INTEGER, PRIMARY KEY (guild, member)
);
