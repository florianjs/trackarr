ALTER TABLE member_preferences
  ADD COLUMN IF NOT EXISTS private_profile boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bio text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS title_id text,
  ADD COLUMN IF NOT EXISTS frame_id text;
CREATE TABLE IF NOT EXISTS trophies (
  id text PRIMARY KEY, name text NOT NULL, icon integer NOT NULL,
  metric text NOT NULL, target double precision NOT NULL, deleted boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS member_trophies (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trophy_id text NOT NULL REFERENCES trophies(id) ON DELETE CASCADE,
  acquired_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS member_trophy_idx ON member_trophies(user_id, trophy_id);
CREATE INDEX IF NOT EXISTS forum_posts_author_idx ON forum_posts(author_id);
