ALTER TABLE oauth_states ADD COLUMN policy_version TEXT;
ALTER TABLE dashboard_sessions ADD COLUMN policy_version TEXT;
