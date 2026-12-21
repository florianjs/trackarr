-- A compact result for filtering. Publication and handover still require
-- the live checks against the signed documents and local bytes.
ALTER TABLE federation_coverage ADD COLUMN IF NOT EXISTS diagnosis text NOT NULL DEFAULT 'waiting';
ALTER TABLE federation_coverage ADD COLUMN IF NOT EXISTS mandate_until timestamp;
ALTER TABLE federation_coverage ADD COLUMN IF NOT EXISTS copies integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS coverage_page ON federation_coverage(hash,case_id);
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS received_bytes bigint NOT NULL DEFAULT 0;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS sent_bytes bigint NOT NULL DEFAULT 0;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS scan_at timestamp;
