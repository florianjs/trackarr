-- Mentions in shouts and torrent comments. Only ids are kept: the text is read,
-- with its access checks, when the member opens the list.
-- user_id is null for @all: one row, not one per member.
CREATE TABLE IF NOT EXISTS member_mentions (
  id text PRIMARY KEY,
  user_id text CONSTRAINT member_mentions_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  author_id text NOT NULL CONSTRAINT member_mentions_author_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  shout_id text CONSTRAINT member_mentions_shout_id_shout_messages_id_fk REFERENCES shout_messages(id) ON DELETE CASCADE,
  comment_id text CONSTRAINT member_mentions_comment_id_torrent_comments_id_fk REFERENCES torrent_comments(id) ON DELETE CASCADE,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS member_mentions_user_idx ON member_mentions(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS member_mentions_shout_idx ON member_mentions(shout_id, user_id);
CREATE UNIQUE INDEX IF NOT EXISTS member_mentions_comment_idx ON member_mentions(comment_id, user_id);
ALTER TABLE member_preferences ADD COLUMN IF NOT EXISTS mentions_read_at timestamp;
