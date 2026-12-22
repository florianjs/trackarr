ALTER TABLE IF EXISTS torrents ADD COLUMN IF NOT EXISTS storage_hold text;
CREATE TABLE IF NOT EXISTS federation_watches (
  id text PRIMARY KEY, case_id text NOT NULL, link_id text NOT NULL,
  slot integer NOT NULL, operator text NOT NULL, zone text NOT NULL,
  due timestamp NOT NULL, checked timestamp, generation text, receipt text
);
CREATE UNIQUE INDEX IF NOT EXISTS watch_slot ON federation_watches(case_id,slot);
CREATE INDEX IF NOT EXISTS watch_due ON federation_watches(link_id,due);
CREATE TABLE IF NOT EXISTS federation_coverage (
  id text PRIMARY KEY, case_id text NOT NULL, hash text NOT NULL,
  revision text NOT NULL, created timestamp NOT NULL, confirmed timestamp
);
ALTER TABLE federation_coverage ADD COLUMN IF NOT EXISTS valid_until timestamp;
ALTER TABLE federation_coverage ADD COLUMN IF NOT EXISTS closed boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS coverage_history ON federation_coverage(hash,confirmed);
CREATE INDEX IF NOT EXISTS coverage_case ON federation_coverage(case_id);
CREATE TABLE IF NOT EXISTS federation_vault (
  id text PRIMARY KEY, mandate text NOT NULL, custody_link text, packet text,
  released timestamp, withdrawal text
);
ALTER TABLE federation_vault ADD COLUMN IF NOT EXISTS torrent_id text;
