-- Run after importing a trusted dump and before any web or tracker process.
-- Keep historical mandates, withdrawals, decisions and reserved successor
-- seats as evidence. Restoring those rows never authorizes reuse of a key.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = public, pg_catalog;
SELECT set_config('trackarr.isolate', :'isolate', true) AS requested \gset
DO $restore$
DECLARE
    hold boolean := current_setting('trackarr.isolate')::boolean;
    relation text;
    populated boolean;
BEGIN
    -- Older standalone dumps can predate the federation schema.
    FOR relation IN SELECT tablename FROM pg_tables
        WHERE schemaname = 'public' AND tablename ~ '^(federation_|succession_)'
              AND tablename <> 'federation_capacity'
    LOOP
        EXECUTE format('SELECT EXISTS(SELECT FROM public.%I)', relation) INTO populated;
        hold := hold OR populated;
    END LOOP;
    IF to_regclass('public.settings') IS NULL THEN
        IF hold THEN RAISE EXCEPTION 'This backup is too old for an isolated restore'; END IF;
        RETURN;
    END IF;
    IF NOT hold AND NOT EXISTS (SELECT FROM settings WHERE key='federation_restore_hold') THEN
        RETURN;
    END IF;
    PERFORM set_config('trackarr.isolate','isolated',true);
    INSERT INTO settings(key,value) VALUES ('federation_restore_hold',gen_random_uuid()::text)
        ON CONFLICT (key) DO UPDATE SET value=excluded.value;
    DELETE FROM settings WHERE key='warrant_canary';
    DELETE FROM settings WHERE key='source_watch';
    -- A later sign-out may have used the next numbers already. Jump past them,
    -- or a cookie revoked after this backup would be accepted again. The clock
    -- alone is not enough: an earlier restore may have run with a fast one.
    UPDATE users SET session_version=greatest(extract(epoch FROM now())::integer,
        session_version + 1000000 + floor(random()*1000000)::integer);
    UPDATE torrent_stats SET seeders=0, leechers=0 WHERE seeders<>0 OR leechers<>0;
    IF to_regclass('public.federation_links') IS NULL THEN RETURN; END IF;

    -- This path requires the full schema. Fail closed on a partial migration.
    DELETE FROM federation_peer_choices;
    DELETE FROM federation_peer_scopes;
    DELETE FROM federation_invitations;
    DELETE FROM federation_credentials;
    DELETE FROM federation_outbox;
    UPDATE federation_links SET state='revoked', generation=gen_random_uuid()::text,
        exports='[]', destination=NULL, cursor='', audit_cursor='', journal_cursor='',
        inventory_page=NULL, lease_token=NULL, lease_until=NULL, next_check_at=NULL,
        retry_at=NULL, remote_epoch=NULL, canary_until=NULL, synced_at=NULL, scan_at=NULL;
    UPDATE federation_sources SET available=false, offer_epoch=NULL;
    UPDATE torrents t SET is_active=false, is_approved=false
        WHERE t.storage_hold IS NOT NULL OR (t.uploader_id IS NULL AND
            EXISTS (SELECT FROM federation_sources s WHERE s.torrent_id=t.id));
    UPDATE federation_coverage SET closed=true, valid_until=NULL, confirmed=NULL,
        diagnosis='changed', copies=0;
    DELETE FROM federation_watches;
    UPDATE federation_vault SET packet=NULL, custody_link=NULL;
    DELETE FROM succession_identity;
    UPDATE succession_cases SET custody_link=NULL;
END
$restore$;
SELECT CASE current_setting('trackarr.isolate') WHEN 'isolated' THEN 'isolated' ELSE 'standalone' END;
COMMIT;
