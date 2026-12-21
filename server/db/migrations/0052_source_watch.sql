-- One rolling local series per listing. No peer or user identifiers.
CREATE TABLE IF NOT EXISTS source_watch (
  torrent_id text PRIMARY KEY REFERENCES torrents(id) ON DELETE CASCADE,
  measured bigint NOT NULL,
  history text NOT NULL,
  alert boolean NOT NULL,
  last_seen bigint,
  completed integer NOT NULL,
  last_completion bigint,
  call_until bigint
);
CREATE INDEX IF NOT EXISTS watch_calls ON source_watch(call_until) WHERE call_until IS NOT NULL;
