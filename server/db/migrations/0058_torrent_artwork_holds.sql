-- An explicit deletion is a durable decision. The automatic artwork worker
-- must leave this slot blank until a member or staff member resumes it.
CREATE TABLE IF NOT EXISTS torrent_artwork_holds (
  torrent_id text NOT NULL REFERENCES torrents(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('poster', 'banner')),
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS torrent_artwork_holds_pk
  ON torrent_artwork_holds(torrent_id, kind);
