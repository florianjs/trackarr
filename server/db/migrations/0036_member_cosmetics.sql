CREATE TABLE IF NOT EXISTS member_cosmetics (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type text NOT NULL,
  variant integer NOT NULL,
  equipped boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX IF NOT EXISTS cosmetic_owner_idx ON member_cosmetics(user_id, type, variant);
