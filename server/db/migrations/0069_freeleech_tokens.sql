-- Personal freeleech tokens: a balance per member, a ledger of every movement,
-- and the torrents a member spent one on (read by the tracker).
ALTER TABLE users ADD COLUMN IF NOT EXISTS freeleech_tokens integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS freeleech_token_transactions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount integer NOT NULL,
  type text NOT NULL,
  description text,
  ref_id text,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS freeleech_token_tx_user_idx
  ON freeleech_token_transactions (user_id, created_at);

CREATE TABLE IF NOT EXISTS freeleech_token_uses (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  torrent_id text NOT NULL REFERENCES torrents(id) ON DELETE CASCADE,
  expires_at bigint NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS freeleech_token_uses_pk
  ON freeleech_token_uses (user_id, torrent_id);
CREATE INDEX IF NOT EXISTS freeleech_token_uses_torrent_idx
  ON freeleech_token_uses (torrent_id);

-- The quests table does not exist yet on installs older than migration 0056
ALTER TABLE IF EXISTS quests ADD COLUMN IF NOT EXISTS reward_tokens integer NOT NULL DEFAULT 0;
