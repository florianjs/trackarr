-- Pilot choices carry no client address, passkey, peer ID or announce history.
CREATE TABLE IF NOT EXISTS federation_peer_scopes (
  id text PRIMARY KEY,
  link_id text NOT NULL REFERENCES federation_links(id) ON DELETE CASCADE,
  generation text NOT NULL,
  category_id text NOT NULL REFERENCES categories(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS peer_scope_pair ON federation_peer_scopes(link_id,category_id);
CREATE TABLE IF NOT EXISTS federation_peer_choices (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope_id text NOT NULL REFERENCES federation_peer_scopes(id) ON DELETE CASCADE,
  notice integer NOT NULL,
  accepted_at timestamp NOT NULL,
  expires_at timestamp NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS peer_choice_pair ON federation_peer_choices(user_id,scope_id);
CREATE INDEX IF NOT EXISTS peer_choice_scope ON federation_peer_choices(scope_id);
CREATE INDEX IF NOT EXISTS peer_choice_expiry ON federation_peer_choices(expires_at);
