-- One ledger per installation. Seed the row after schema push, when both
-- catalogue and vault tables exist, including on an empty installation.
CREATE TABLE IF NOT EXISTS federation_capacity (
  id integer PRIMARY KEY,
  policy jsonb NOT NULL,
  ledger jsonb NOT NULL,
  used_bytes bigint NOT NULL DEFAULT 0,
  revision integer NOT NULL DEFAULT 0
);
