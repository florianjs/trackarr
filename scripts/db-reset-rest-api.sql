-- Run against the restored database before starting services. Old snapshots
-- can contain access that members revoked after the backup was taken.
BEGIN;
SET LOCAL search_path = public, pg_catalog;

DO $restore$
DECLARE
    relation text;
BEGIN
    FOREACH relation IN ARRAY ARRAY[
        'mcp_oauth_records', 'mcp_connections', 'mcp_activity_logs', 'mcp_activity_stats'
    ] LOOP
        IF to_regclass('public.' || relation) IS NOT NULL THEN
            EXECUTE format('DELETE FROM public.%I', relation);
        END IF;
    END LOOP;

    -- Older backups predate the REST schema entirely.
    IF to_regclass('public.mcp_oauth_records') IS NOT NULL THEN
        INSERT INTO settings (key, value, updated_at)
        VALUES ('mcp_panic_generation', gen_random_uuid()::text, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
    END IF;
END
$restore$;

COMMIT;
