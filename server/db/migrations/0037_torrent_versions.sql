ALTER TABLE torrents ADD COLUMN IF NOT EXISTS version_group text;
CREATE INDEX IF NOT EXISTS torrents_version_group_idx ON torrents(version_group);
