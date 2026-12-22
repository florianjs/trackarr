-- Run once on the primary while rolling the app back, with federation
-- disabled on all replicas. Run with psql -X -v ON_ERROR_STOP=1.
-- This is a pause, not a backup restore or a revocation.
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '30s';
SELECT pg_advisory_xact_lock(hashtext('trackarr:migrations'));
SELECT pg_advisory_xact_lock_shared(7202612);
SELECT pg_advisory_xact_lock(7202623);

DO $pause$
BEGIN
    IF EXISTS (SELECT FROM panic_state WHERE is_encrypted)
       OR EXISTS (SELECT FROM settings WHERE key='federation_restore_hold') THEN
        RAISE EXCEPTION 'Recovery in progress. Leave federation isolated.';
    END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.federation_links'::regclass
        AND tgname='federation_close_peer_scopes' AND tgenabled IN ('O','A')) THEN
        RAISE EXCEPTION 'Missing federation scope invalidation trigger';
    END IF;
END
$pause$;

-- Fence transfers outside the transaction. Existing revocations, quarantines,
-- cursors, policy, approvals and withdrawals survive. Never grant a new link.
WITH stopped AS (
    UPDATE federation_links SET
        state=CASE WHEN canary_until <= timezone('UTC',clock_timestamp()) THEN 'quarantined' ELSE 'paused' END,
        generation=gen_random_uuid()::text,
        remote_epoch=NULL, canary_until=NULL,
        lease_token=NULL, lease_until=NULL, next_check_at=NULL, retry_at=NULL,
        inventory_page=NULL
    WHERE state='active'
    RETURNING state
)
SELECT state, count(*) AS stopped_links FROM stopped GROUP BY state;
COMMIT;
