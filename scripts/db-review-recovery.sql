-- Offline, restrictive reconciliation only. Input is an operator's inventory
-- after checking the original notices separately. Never authorizes an exchange.
\set ON_ERROR_STOP on
\getenv review TRACKARR_RECOVERY_REVIEW
BEGIN;
SET LOCAL search_path = pg_catalog, public;
SELECT set_config('trackarr.review', :'review', true) AS receipt \gset
DO $review$
DECLARE
    report jsonb := current_setting('trackarr.review')::jsonb;
    marker text;
    hidden integer;
BEGIN
    SELECT value INTO STRICT marker FROM settings WHERE key='federation_restore_hold' FOR UPDATE;
    IF jsonb_typeof(report) IS DISTINCT FROM 'object'
        OR report->>'hold' IS DISTINCT FROM marker
        OR jsonb_typeof(report->'withdrawn') IS DISTINCT FROM 'array'
        OR jsonb_typeof(report->'revoked') IS DISTINCT FROM 'array'
        OR jsonb_typeof(report->'succession') IS DISTINCT FROM 'array'
        OR report - ARRAY['hold','withdrawn','revoked','succession'] <> '{}'::jsonb
    THEN RAISE EXCEPTION 'Missing or mismatched recovery review'; END IF;
    IF EXISTS (SELECT FROM jsonb_array_elements_text(report->'withdrawn') h WHERE h IS NULL OR h !~ '^[a-f0-9]{40}$')
        OR EXISTS (SELECT FROM jsonb_array_elements_text(report->'revoked') l WHERE l IS NULL OR l !~ '^[a-f0-9]{64}$')
        OR EXISTS (SELECT FROM jsonb_array_elements_text(report->'succession') d WHERE d IS NULL OR d !~ '^[a-f0-9]{64}$')
    THEN RAISE EXCEPTION 'Malformed identifiers in recovery review'; END IF;
    IF EXISTS (SELECT FROM federation_links WHERE state <> 'revoked')
        OR EXISTS (SELECT FROM federation_peer_choices)
        OR EXISTS (SELECT FROM federation_credentials)
        OR EXISTS (SELECT FROM succession_identity)
    THEN RAISE EXCEPTION 'Revoke the old authority before reviewing notices'; END IF;

    -- Apply withdrawals even to locally owned publications. Unknown records
    -- are retained in the review, never synthesized as signed decisions.
    UPDATE torrents SET is_active=false, is_approved=false
      WHERE info_hash IN (SELECT jsonb_array_elements_text(report->'withdrawn'));
    GET DIAGNOSTICS hidden = ROW_COUNT;
    INSERT INTO settings(key,value) VALUES
        ('recovery_review_' || encode(sha256(convert_to(report::text,'UTF8')),'hex'), report::text)
        ON CONFLICT (key) DO NOTHING;
    RAISE NOTICE 'Review recorded. % matching withdrawals, % revoked links, % succession documents. Federation remains on hold.',
        hidden, jsonb_array_length(report->'revoked'), jsonb_array_length(report->'succession');
END
$review$;
COMMIT;
