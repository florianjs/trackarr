CREATE TABLE IF NOT EXISTS torrent_thanks (
  torrent_id text NOT NULL REFERENCES torrents(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS torrent_thanks_pk ON torrent_thanks (torrent_id, user_id);
CREATE INDEX IF NOT EXISTS torrent_thanks_user_idx ON torrent_thanks (user_id);
