-- Keep the provider quota durable. Redis remains the short-lived worker
-- coordinator, but may evict its keys under allkeys-lru.
CREATE TABLE IF NOT EXISTS artwork_enrichment_budget_reservations (
  window_start bigint NOT NULL,
  torrent_id text NOT NULL,
  position bigint NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS artwork_enrichment_budget_reservations_pk
  ON artwork_enrichment_budget_reservations(window_start, torrent_id);

CREATE UNIQUE INDEX IF NOT EXISTS artwork_enrichment_budget_reservations_position
  ON artwork_enrichment_budget_reservations(window_start, position);
