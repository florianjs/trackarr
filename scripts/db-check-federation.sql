-- Read-only preflight on the application primary. An empty result is healthy.
WITH expected(tbl, trigger_name, fn) AS (VALUES
  ('torrents', 'clear_source_watch', 'clear_source_watch'),
  ('torrents', 'federation_free_copy', 'federation_free_copy'),
  ('federation_vault', 'federation_vault_size', 'federation_vault_size'),
  ('torrents', 'federation_storage_guard', 'federation_guard_storage'),
  ('torrent_screenshots', 'federation_gallery_change', 'federation_artwork_change'),
  ('uploads', 'federation_artwork_file', 'federation_artwork_change'),
  ('torrents', 'federation_artwork_reference', 'federation_artwork_change'),
  ('torrents', 'federation_torrent_change', 'federation_record_torrent'),
  ('federation_links', 'federation_policy_change', 'federation_record_policy'),
  ('torrent_tags', 'federation_tag_change', 'federation_record_attachment'),
  ('torrent_screenshots', 'federation_picture_change', 'federation_record_attachment'),
  ('federation_links', 'federation_close_peer_scopes', 'federation_close_peer_scopes'),
  ('users', 'federation_revoke_peer_choices', 'federation_revoke_peer_choices'),
  ('categories', 'federation_reset_peer_category', 'federation_reset_peer_category')
)
SELECT tbl, trigger_name, fn AS expected_function
FROM expected
WHERE NOT EXISTS (
  SELECT FROM pg_catalog.pg_trigger t
  WHERE t.tgrelid = to_regclass('public.' || tbl)
    AND t.tgname = trigger_name
    AND t.tgfoid = to_regprocedure('public.' || fn || '()')
    AND t.tgenabled IN ('O', 'A')
)
ORDER BY tbl, trigger_name;
