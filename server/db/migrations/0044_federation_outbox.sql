CREATE TABLE IF NOT EXISTS federation_outbox (
  link_id text NOT NULL,
  info_hash text NOT NULL,
  revision bigint NOT NULL DEFAULT 1,
  epoch text NOT NULL,
  offered boolean NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS federation_offer_key ON federation_outbox(link_id, info_hash);
CREATE INDEX IF NOT EXISTS federation_offer_hash ON federation_outbox(info_hash);
ALTER TABLE federation_sources ADD COLUMN IF NOT EXISTS offer_epoch text;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS journal_cursor text NOT NULL DEFAULT '';
