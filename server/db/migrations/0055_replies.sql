-- Replies: the message a forum post, torrent comment or shout answers.
-- A deleted original leaves the reply in place, without its quote.
ALTER TABLE forum_posts ADD COLUMN IF NOT EXISTS reply_to text CONSTRAINT forum_posts_reply_to_forum_posts_id_fk REFERENCES forum_posts(id) ON DELETE SET NULL;
ALTER TABLE torrent_comments ADD COLUMN IF NOT EXISTS reply_to text CONSTRAINT torrent_comments_reply_to_torrent_comments_id_fk REFERENCES torrent_comments(id) ON DELETE SET NULL;
ALTER TABLE shout_messages ADD COLUMN IF NOT EXISTS reply_to text CONSTRAINT shout_messages_reply_to_shout_messages_id_fk REFERENCES shout_messages(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS forum_posts_reply_idx ON forum_posts(reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS torrent_comments_reply_idx ON torrent_comments(reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS shout_messages_reply_idx ON shout_messages(reply_to) WHERE reply_to IS NOT NULL;
