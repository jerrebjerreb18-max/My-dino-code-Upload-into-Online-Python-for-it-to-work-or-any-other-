ALTER TABLE dashboard_sessions ADD COLUMN remember_hash TEXT;
ALTER TABLE dashboard_sessions ADD COLUMN remember_until INTEGER;
CREATE UNIQUE INDEX dashboard_remember ON dashboard_sessions(remember_hash);
