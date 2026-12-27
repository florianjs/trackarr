CREATE TABLE IF NOT EXISTS mcp_activity_stats (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  requests integer NOT NULL DEFAULT 0,
  reads integer NOT NULL DEFAULT 0,
  writes integer NOT NULL DEFAULT 0,
  errors integer NOT NULL DEFAULT 0,
  limited integer NOT NULL DEFAULT 0,
  duration_total_ms bigint NOT NULL DEFAULT 0,
  last_used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS mcp_activity_stats_last_used_idx ON mcp_activity_stats (last_used_at);

CREATE TABLE IF NOT EXISTS mcp_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  surface text NOT NULL,
  kind text NOT NULL,
  outcome text NOT NULL,
  tool text,
  duration_ms integer NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_activity_logs_at_idx ON mcp_activity_logs (at, id);
