-- New torrents announced in the shoutbox. One announcement per torrent, whatever
-- the number of app nodes, retries or approvals.
ALTER TABLE shout_messages ADD COLUMN IF NOT EXISTS torrent_id text REFERENCES torrents(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS shout_messages_torrent_idx ON shout_messages (torrent_id) WHERE torrent_id IS NOT NULL;
