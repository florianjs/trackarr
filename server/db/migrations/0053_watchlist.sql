-- Private member watchlist: saved torrents and followed uploaders (issue #264).
-- Exactly one of torrent_id and uploader_id is set on a row.
CREATE TABLE IF NOT EXISTS watchlist (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  torrent_id text REFERENCES torrents(id) ON DELETE CASCADE,
  uploader_id text REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamp NOT NULL DEFAULT now(),
  last_viewed_at timestamp
);
CREATE UNIQUE INDEX IF NOT EXISTS watchlist_torrent_idx ON watchlist(user_id, torrent_id);
CREATE UNIQUE INDEX IF NOT EXISTS watchlist_uploader_idx ON watchlist(user_id, uploader_id);
-- For the cascades
CREATE INDEX IF NOT EXISTS watchlist_torrent_ref_idx ON watchlist(torrent_id);
CREATE INDEX IF NOT EXISTS watchlist_uploader_ref_idx ON watchlist(uploader_id);

-- When a pending torrent was approved. Empty when it was published on upload.
ALTER TABLE torrents ADD COLUMN IF NOT EXISTS approved_at timestamp;
