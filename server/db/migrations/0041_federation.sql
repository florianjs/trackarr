-- Opt-in. Empty on standalone installations. Pair secrets never enter PostgreSQL.
CREATE TABLE IF NOT EXISTS federation_links (
  id text PRIMARY KEY,
  generation text NOT NULL,
  state text NOT NULL,
  exports jsonb NOT NULL,
  destination text,
  cursor text NOT NULL DEFAULT '',
  audit_cursor text NOT NULL DEFAULT '',
  synced_at timestamp,
  failed_at timestamp,
  skipped integer NOT NULL DEFAULT 0
);

-- No cascading delete. A deleted proposal must not be re-created every scan.
CREATE TABLE IF NOT EXISTS federation_sources (
  id text PRIMARY KEY,
  link_id text NOT NULL,
  info_hash text NOT NULL,
  torrent_id text NOT NULL,
  available boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS federation_link_hash ON federation_sources(link_id, info_hash);
CREATE INDEX IF NOT EXISTS federation_torrent ON federation_sources(torrent_id);
CREATE INDEX IF NOT EXISTS federation_hash ON federation_sources(info_hash);
