ALTER TABLE dashboard_sessions ADD COLUMN guilds_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE guild_command_throttles (
  guild_id TEXT PRIMARY KEY,
  last_at INTEGER NOT NULL
);

CREATE TABLE bridge_replays (
  signature_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX bridge_replays_expiry ON bridge_replays(expires_at);
