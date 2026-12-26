ALTER TABLE users ADD COLUMN IF NOT EXISTS reserved_until bigint;

CREATE TABLE IF NOT EXISTS site_plugins (
  id text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  revision integer NOT NULL,
  config jsonb NOT NULL
);

-- A site has one current poll. Replacing it resets the ballots in the same transaction.
CREATE TABLE IF NOT EXISTS poll_votes (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  choice text NOT NULL
);
