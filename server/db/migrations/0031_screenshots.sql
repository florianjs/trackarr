CREATE TABLE IF NOT EXISTS torrent_screenshots (
  name text PRIMARY KEY, torrent_id text NOT NULL REFERENCES torrents(id) ON DELETE CASCADE,
  data bytea NOT NULL
);
CREATE INDEX IF NOT EXISTS torrent_screenshots_torrent_idx ON torrent_screenshots(torrent_id);
