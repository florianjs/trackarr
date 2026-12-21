-- One bounded page per partner, replaced atomically with the import cursor.
ALTER TABLE federation_links ADD COLUMN IF NOT EXISTS inventory_page jsonb;
