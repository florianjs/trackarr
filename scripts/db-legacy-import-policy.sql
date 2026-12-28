-- Prefer the import policy, with support for snapshots from the initial API.
SELECT COALESCE(
    (SELECT COALESCE(value::jsonb -> 'legacyImportEnabled' = 'true'::jsonb, false)
     FROM settings WHERE key = 'mcp_import_settings'),
    (SELECT value::jsonb -> 'legacyImportEnabled' IS DISTINCT FROM 'false'::jsonb
     FROM settings WHERE key = 'mcp_settings'),
    true
) AS legacy_imports_enabled;
