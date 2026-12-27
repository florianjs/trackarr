CREATE TABLE IF NOT EXISTS mcp_blocked_accounts (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  blocked_at timestamptz NOT NULL DEFAULT now(),
  blocked_by text REFERENCES users(id) ON DELETE SET NULL
);
