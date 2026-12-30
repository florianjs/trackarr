-- Releases merged by hand (#405): every member of a group, main release
-- included, holds the id of the main one. NULL everywhere: nothing changes
-- until someone merges.
ALTER TABLE torrents ADD COLUMN IF NOT EXISTS merge_group text;
CREATE INDEX IF NOT EXISTS torrents_merge_group_idx ON torrents(merge_group) WHERE merge_group IS NOT NULL;
ALTER TABLE roles ADD COLUMN IF NOT EXISTS can_merge_torrents boolean NOT NULL DEFAULT false;
