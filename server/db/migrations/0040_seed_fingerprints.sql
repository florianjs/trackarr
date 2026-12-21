CREATE TABLE IF NOT EXISTS seed_fingerprints (
  info_hash text PRIMARY KEY REFERENCES torrents(info_hash) ON DELETE CASCADE,
  fingerprint text NOT NULL
);
CREATE INDEX IF NOT EXISTS seed_fingerprints_lookup_idx ON seed_fingerprints(fingerprint);
