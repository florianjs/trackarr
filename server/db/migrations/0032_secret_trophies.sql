ALTER TABLE trophies ADD COLUMN IF NOT EXISTS secret boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS torrent_comments_author_idx ON torrent_comments(author_id);
