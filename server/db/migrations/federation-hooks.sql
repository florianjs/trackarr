-- Installed after schema push, including on an empty installation. The entire
-- file is one transaction. Re-running it must preserve all existing epochs.
-- Eligibility mirrors catalog.ts. The bitstream is validated separately on GET.
-- Size is the logical stored payload, counted once even with two sources.
-- Only bootstrap once. Never reset live reservations when an HA node restarts.
-- Do not revive a local reseed call if a withdrawn listing is approved again.
CREATE OR REPLACE FUNCTION clear_source_watch() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM source_watch WHERE torrent_id=OLD.id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER clear_source_watch
AFTER UPDATE OF info_hash,is_active,is_approved,storage_hold,torrent_data ON torrents
FOR EACH ROW WHEN (NOT NEW.is_active OR NOT NEW.is_approved OR NEW.storage_hold IS NOT NULL
  OR NEW.torrent_data IS NULL OR NEW.info_hash IS DISTINCT FROM OLD.info_hash)
EXECUTE FUNCTION clear_source_watch();

INSERT INTO federation_capacity (id,policy,ledger,used_bytes)
SELECT 1,'{}','{}',
  coalesce((SELECT sum(octet_length(t.torrent_data)) FROM torrents t WHERE t.uploader_id IS NULL
    AND EXISTS (SELECT FROM federation_sources s WHERE s.torrent_id=t.id)),0)
  + coalesce((SELECT sum(octet_length(packet)) FROM federation_vault),0)
WHERE NOT EXISTS (SELECT FROM federation_capacity WHERE id=1)
ON CONFLICT DO NOTHING;

-- Admission and growth are checked in the importing transaction. Free space
-- only on actual deletion. A hidden or withdrawn copy still occupies storage.
CREATE OR REPLACE FUNCTION federation_free_copy() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.uploader_id IS NULL AND EXISTS (SELECT FROM federation_sources WHERE torrent_id=OLD.id) THEN
    UPDATE federation_capacity SET used_bytes=greatest(0,used_bytes-coalesce(octet_length(OLD.torrent_data),0)) WHERE id=1;
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER federation_free_copy AFTER DELETE ON torrents
FOR EACH ROW EXECUTE FUNCTION federation_free_copy();

CREATE OR REPLACE FUNCTION federation_vault_size() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  delta bigint;
BEGIN
  delta := coalesce(octet_length(NEW.packet),0) - coalesce(octet_length(OLD.packet),0);
  IF delta <> 0 THEN
    UPDATE federation_capacity SET used_bytes=greatest(0,used_bytes+delta) WHERE id=1;
  END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER federation_vault_size AFTER INSERT OR UPDATE OF packet OR DELETE ON federation_vault
FOR EACH ROW EXECUTE FUNCTION federation_vault_size();

CREATE OR REPLACE FUNCTION federation_candidate(t torrents) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT t.uploader_id IS NOT NULL AND t.category_id IS NOT NULL AND t.is_active
     AND t.is_approved AND coalesce(octet_length(t.torrent_data), 0) BETWEEN 1 AND 5242880
$$;

-- Ordinary moderation (including bulk approval) must never publish an escrow.
CREATE OR REPLACE FUNCTION federation_guard_storage() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.is_approved AND NEW.storage_hold IS NOT NULL THEN RETURN NULL; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS federation_storage_guard ON torrents;
CREATE TRIGGER federation_storage_guard BEFORE UPDATE OF is_approved ON torrents
  FOR EACH ROW EXECUTE FUNCTION federation_guard_storage();

CREATE OR REPLACE FUNCTION federation_record_torrent() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  old_hash text;
  new_hash text;
  new_category text;
BEGIN
  IF current_setting('trackarr.panic_rewrite', true) = 'on' THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' AND (TG_OP='DELETE' OR OLD.is_active IS DISTINCT FROM NEW.is_active
      OR OLD.info_hash IS DISTINCT FROM NEW.info_hash OR OLD.torrent_data IS DISTINCT FROM NEW.torrent_data
      OR OLD.category_id IS DISTINCT FROM NEW.category_id OR OLD.uploader_id IS DISTINCT FROM NEW.uploader_id
      OR (OLD.is_approved AND NOT NEW.is_approved)) THEN
    UPDATE federation_coverage SET valid_until = NULL, diagnosis = 'changed', copies = 0
      WHERE hash = OLD.info_hash AND NOT closed AND diagnosis <> 'withdrawn';
  END IF;
  IF TG_OP <> 'INSERT' AND federation_candidate(OLD) THEN
    old_hash := OLD.info_hash;
  END IF;
  IF TG_OP <> 'DELETE' AND federation_candidate(NEW) THEN
    new_hash := NEW.info_hash;
    new_category := NEW.category_id;
  END IF;
  IF old_hash IS NULL AND new_hash IS NULL THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT FROM federation_links WHERE state IN ('active','paused','quarantined')) THEN
    RETURN NULL;
  END IF;

  -- Do not remove the last revision when a torrent disappears. The next
  -- offer starts a new epoch, even after a delete + reinsert in one commit.
  IF old_hash IS NOT NULL THEN
    UPDATE federation_outbox o SET offered = false, revision = o.revision + 1
    WHERE o.info_hash = old_hash AND o.offered AND
      (new_hash IS DISTINCT FROM old_hash OR NOT EXISTS (
        SELECT FROM federation_links l WHERE l.id = o.link_id AND l.exports ? new_category
      ));
  END IF;
  IF new_hash IS NOT NULL THEN
    INSERT INTO federation_outbox AS o (link_id, info_hash, epoch, offered)
      SELECT id, new_hash, gen_random_uuid()::text, true FROM federation_links
      WHERE state IN ('active','paused','quarantined') AND exports ? new_category ORDER BY id
    ON CONFLICT (link_id, info_hash) DO UPDATE SET
      revision = o.revision + 1, offered = true,
      epoch = CASE WHEN o.offered THEN o.epoch ELSE excluded.epoch END;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION federation_record_policy() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.exports = OLD.exports AND NEW.state <> 'revoked' THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' AND NEW.exports = '[]'::jsonb THEN RETURN NULL; END IF;
  -- Serialize a change of category coverage with local writes. No partner
  -- requests, image processing or blob decoding while this lock is held.
  LOCK TABLE torrents IN SHARE ROW EXCLUSIVE MODE;
  IF NEW.state = 'revoked' THEN
    DELETE FROM federation_outbox WHERE link_id = NEW.id;
    RETURN NULL;
  END IF;
  UPDATE federation_outbox o SET offered = false, revision = o.revision + 1
    WHERE o.link_id = NEW.id AND o.offered AND NOT EXISTS (
      SELECT FROM torrents t WHERE t.info_hash = o.info_hash
        AND federation_candidate(t) AND NEW.exports ? t.category_id
    );
  IF NEW.exports <> '[]'::jsonb THEN
    INSERT INTO federation_outbox AS o (link_id, info_hash, epoch, offered)
      SELECT NEW.id, t.info_hash, gen_random_uuid()::text, true FROM torrents t
      WHERE federation_candidate(t) AND NEW.exports ? t.category_id ORDER BY t.info_hash
    ON CONFLICT (link_id, info_hash) DO UPDATE SET
      revision = o.revision + 1, offered = true, epoch = excluded.epoch
      WHERE NOT o.offered;
  END IF;
  RETURN NULL;
END $$;

-- Local image edits invalidate the cached illustrated receipt immediately.
-- Leave torrent-only cases and the publication epoch of the info dict alone.
CREATE OR REPLACE FUNCTION federation_artwork_change() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  affected text[];
BEGIN
  IF current_setting('trackarr.panic_rewrite', true) = 'on' THEN RETURN NULL; END IF;
  IF TG_TABLE_NAME = 'torrent_screenshots' THEN
    affected := ARRAY[OLD.torrent_id, NEW.torrent_id];
  ELSIF TG_TABLE_NAME = 'uploads' THEN
    IF OLD.name !~ '^(poster|banner)-' THEN RETURN NULL; END IF;
    affected := ARRAY(SELECT id FROM torrents WHERE poster=OLD.name OR banner=OLD.name);
  ELSE
    affected := ARRAY[OLD.id];
  END IF;
  UPDATE federation_coverage c SET valid_until=NULL, diagnosis='changed', copies=0
    FROM torrents t, federation_vault v
    WHERE t.id=ANY(affected) AND c.hash=t.info_hash AND c.case_id=v.id AND NOT c.closed
      AND c.diagnosis <> 'withdrawn' AND v.mandate::jsonb->'body'->>'kind'='illustrated-v1';
  RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER federation_gallery_change
AFTER INSERT OR UPDATE OR DELETE ON torrent_screenshots
FOR EACH ROW EXECUTE FUNCTION federation_artwork_change();

CREATE OR REPLACE TRIGGER federation_artwork_file
AFTER UPDATE OF name,data OR DELETE ON uploads
FOR EACH ROW EXECUTE FUNCTION federation_artwork_change();

CREATE OR REPLACE TRIGGER federation_artwork_reference
AFTER UPDATE OF description,poster,banner ON torrents
FOR EACH ROW WHEN (OLD.description IS DISTINCT FROM NEW.description OR OLD.poster IS DISTINCT FROM NEW.poster
  OR OLD.banner IS DISTINCT FROM NEW.banner)
EXECUTE FUNCTION federation_artwork_change();

-- Ordinary catalogue peers still only receive private v1 metadata.
CREATE OR REPLACE FUNCTION federation_record_attachment() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('trackarr.panic_rewrite', true) = 'on' THEN RETURN NULL; END IF;
  UPDATE federation_outbox o SET revision = o.revision + 1 FROM torrents t
    WHERE t.id IN (OLD.torrent_id, NEW.torrent_id) AND t.info_hash = o.info_hash
      AND t.uploader_id IS NOT NULL AND o.offered;
  RETURN NULL;
END $$;

CREATE OR REPLACE TRIGGER federation_torrent_change
AFTER INSERT OR DELETE OR UPDATE OF info_hash, uploader_id, is_active, is_approved,
  category_id, torrent_data, name, description, poster, banner ON torrents
FOR EACH ROW EXECUTE FUNCTION federation_record_torrent();

CREATE OR REPLACE TRIGGER federation_policy_change
AFTER INSERT OR UPDATE OF exports, state ON federation_links
FOR EACH ROW EXECUTE FUNCTION federation_record_policy();

CREATE OR REPLACE TRIGGER federation_tag_change
AFTER INSERT OR UPDATE OR DELETE ON torrent_tags
FOR EACH ROW EXECUTE FUNCTION federation_record_attachment();

CREATE OR REPLACE TRIGGER federation_picture_change
AFTER INSERT OR UPDATE OR DELETE ON torrent_screenshots
FOR EACH ROW EXECUTE FUNCTION federation_record_attachment();

-- Walk both key spaces in bounded pages. No catalogue-wide lock during
-- normal polling. A busy row can be checked on the next pass.
CREATE OR REPLACE FUNCTION federation_reconcile(peer text, after_hash text, page_size integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  batch text[];
  allowed jsonb;
BEGIN
  SELECT exports INTO allowed FROM federation_links WHERE id = peer AND state = 'active';
  IF allowed IS NULL OR allowed = '[]'::jsonb THEN RETURN ''; END IF;
  SELECT ARRAY(
    (SELECT info_hash FROM torrents WHERE info_hash > after_hash ORDER BY info_hash LIMIT page_size)
    UNION
    (SELECT info_hash FROM federation_outbox WHERE link_id = peer AND info_hash > after_hash
      ORDER BY info_hash LIMIT page_size)
    ORDER BY info_hash LIMIT page_size
  ) INTO batch;

  -- Compare the revision as well as the hash so a newly committed offer
  -- cannot be withdrawn by an earlier snapshot of the catalogue.
  WITH stale AS MATERIALIZED (
    SELECT o.info_hash, o.revision, o.epoch FROM federation_outbox o
    WHERE o.link_id = peer AND o.offered AND o.info_hash = ANY(batch)
      AND NOT EXISTS (SELECT FROM torrents t WHERE t.info_hash = o.info_hash
        AND federation_candidate(t) AND allowed ? t.category_id)
  )
  UPDATE federation_outbox o SET offered = false, revision = o.revision + 1
    FROM stale s WHERE o.link_id = peer AND o.info_hash = s.info_hash
      AND o.revision = s.revision AND o.epoch = s.epoch;

  WITH missing AS (
    SELECT t.info_hash FROM torrents t
    WHERE t.info_hash = ANY(batch) AND federation_candidate(t) AND allowed ? t.category_id
      AND NOT EXISTS (SELECT FROM federation_outbox o WHERE o.link_id = peer
        AND o.info_hash = t.info_hash AND o.offered)
    ORDER BY t.info_hash FOR SHARE SKIP LOCKED
  )
  INSERT INTO federation_outbox AS o (link_id, info_hash, epoch, offered)
    SELECT peer, info_hash, gen_random_uuid()::text, true FROM missing
  ON CONFLICT (link_id, info_hash) DO UPDATE SET
    revision = o.revision + 1, offered = true, epoch = excluded.epoch WHERE NOT o.offered;
  RETURN coalesce(batch[page_size], '');
END $$;

-- A baseline for pairings created before this migration. An existing import
-- without a stored epoch belongs to this baseline. Never reset a withdrawal.
INSERT INTO federation_outbox (link_id, info_hash, epoch, offered)
  SELECT l.id, t.info_hash, '00000000-0000-0000-0000-000000000000', true
  FROM federation_links l JOIN torrents t ON l.exports ? t.category_id
  WHERE l.state IN ('active','paused','quarantined') AND federation_candidate(t)
    AND NOT EXISTS (SELECT FROM federation_outbox o WHERE o.link_id = l.id)
ON CONFLICT (link_id, info_hash) DO NOTHING;

-- Revocation survives direct SQL, multiple application replicas, and a
-- missed cache invalidation. An old agreement cannot follow a new link.
CREATE OR REPLACE FUNCTION federation_close_peer_scopes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM federation_peer_scopes WHERE link_id=OLD.id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER federation_close_peer_scopes
AFTER UPDATE OF state,generation,exports,destination,remote_epoch ON federation_links
FOR EACH ROW WHEN (OLD.generation IS DISTINCT FROM NEW.generation OR
  OLD.state IS DISTINCT FROM NEW.state OR OLD.exports IS DISTINCT FROM NEW.exports OR
  OLD.destination IS DISTINCT FROM NEW.destination OR OLD.remote_epoch IS DISTINCT FROM NEW.remote_epoch)
EXECUTE FUNCTION federation_close_peer_scopes();

CREATE OR REPLACE FUNCTION federation_revoke_peer_choices() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM federation_peer_choices WHERE user_id=OLD.id;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER federation_revoke_peer_choices
AFTER UPDATE OF passkey,is_banned,payment_pending,ip_hold,role_id ON users
FOR EACH ROW WHEN (OLD.passkey IS DISTINCT FROM NEW.passkey OR NEW.is_banned OR
  NEW.payment_pending OR NEW.ip_hold OR OLD.role_id IS DISTINCT FROM NEW.role_id)
EXECUTE FUNCTION federation_revoke_peer_choices();

CREATE OR REPLACE FUNCTION federation_reset_peer_category() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  WITH RECURSIVE changed(id) AS (
    SELECT OLD.id UNION SELECT c.id FROM categories c JOIN changed p ON c.parent_id=p.id
  )
  DELETE FROM federation_peer_scopes WHERE category_id IN (SELECT id FROM changed);
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER federation_reset_peer_category
AFTER UPDATE OF name,parent_id ON categories
FOR EACH ROW WHEN (OLD.name IS DISTINCT FROM NEW.name OR OLD.parent_id IS DISTINCT FROM NEW.parent_id)
EXECUTE FUNCTION federation_reset_peer_category();
