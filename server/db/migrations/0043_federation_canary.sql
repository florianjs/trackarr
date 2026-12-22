-- Existing links start with no clearance. Only a fresh check can unlock data.
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS remote_epoch text;
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS canary_until timestamp;
