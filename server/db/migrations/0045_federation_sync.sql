-- Local coordination only. Lease deadlines are evaluated against the database clock.
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS lease_token text;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS lease_until timestamp;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS next_check_at timestamp;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS retry_at timestamp;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS failure_count integer NOT NULL DEFAULT 0;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS failure_kind text;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS applied_pages integer NOT NULL DEFAULT 0;
