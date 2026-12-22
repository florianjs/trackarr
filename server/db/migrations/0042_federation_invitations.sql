-- Application-paired credentials are sealed with a site-specific key.
CREATE TABLE IF NOT EXISTS federation_invitations (
  id text PRIMARY KEY,
  expires_at timestamp NOT NULL,
  sealed text
);
CREATE TABLE IF NOT EXISTS federation_credentials (
  link_id text PRIMARY KEY,
  channel text NOT NULL CONSTRAINT federation_credentials_channel_unique UNIQUE,
  sealed text NOT NULL
);
