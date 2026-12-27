CREATE TABLE IF NOT EXISTS mcp_oauth_records (
  key text PRIMARY KEY,
  model text NOT NULL,
  payload jsonb NOT NULL,
  grant_id text,
  session_uid text,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);
CREATE INDEX IF NOT EXISTS mcp_oauth_records_grant_idx ON mcp_oauth_records (grant_id);
CREATE INDEX IF NOT EXISTS mcp_oauth_records_session_idx ON mcp_oauth_records (session_uid);
CREATE INDEX IF NOT EXISTS mcp_oauth_records_expiry_idx ON mcp_oauth_records (expires_at);

CREATE TABLE IF NOT EXISTS mcp_connections (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  scopes jsonb NOT NULL,
  session_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS mcp_connections_owner_idx ON mcp_connections (user_id, expires_at);

CREATE TABLE IF NOT EXISTS mcp_blocked_accounts (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  blocked_at timestamptz NOT NULL DEFAULT now(),
  blocked_by text REFERENCES users(id) ON DELETE SET NULL
);

ALTER TABLE IF EXISTS mcp_connections
  ADD COLUMN IF NOT EXISTS surface text NOT NULL DEFAULT 'mcp';
