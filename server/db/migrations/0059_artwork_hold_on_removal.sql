-- Backfill existing decisions without changing which slots are held.
ALTER TABLE torrent_artwork_holds
  ADD COLUMN IF NOT EXISTS revision uuid NOT NULL DEFAULT gen_random_uuid();

-- Record artwork removals at the write boundary, including from older app
-- versions. Every decision gets its own revision independently of the clock.
CREATE OR REPLACE FUNCTION record_torrent_artwork_removal()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO torrent_artwork_holds (torrent_id, kind, created_at)
  VALUES (NEW.id, TG_ARGV[0], date_trunc('milliseconds', clock_timestamp()))
  ON CONFLICT (torrent_id, kind) DO UPDATE
    SET created_at = GREATEST(
      EXCLUDED.created_at,
      date_trunc('milliseconds', torrent_artwork_holds.created_at) + INTERVAL '1 millisecond'
    ), revision = EXCLUDED.revision;
  RETURN NEW;
END;
$$;

-- A dedicated artwork edit leaves the description as it was. Panic
-- encryption also clears the artwork references, but changes the description
-- in the same statement and must not create editorial holds.
CREATE OR REPLACE TRIGGER torrent_poster_removal_hold
AFTER UPDATE OF poster ON torrents
FOR EACH ROW WHEN (NEW.poster IS NULL AND NEW.description IS NOT DISTINCT FROM OLD.description)
EXECUTE FUNCTION record_torrent_artwork_removal('poster');

CREATE OR REPLACE TRIGGER torrent_banner_removal_hold
AFTER UPDATE OF banner ON torrents
FOR EACH ROW WHEN (NEW.banner IS NULL AND NEW.description IS NOT DISTINCT FROM OLD.description)
EXECUTE FUNCTION record_torrent_artwork_removal('banner');
