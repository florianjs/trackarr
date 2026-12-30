-- Per-torrent download restriction (#380): when non-empty, only members
-- holding one of these roles may download the .torrent file. The uploader
-- and staff always keep access. An empty list allows every member.
ALTER TABLE torrents ADD COLUMN IF NOT EXISTS download_role_ids text[] NOT NULL DEFAULT '{}';
