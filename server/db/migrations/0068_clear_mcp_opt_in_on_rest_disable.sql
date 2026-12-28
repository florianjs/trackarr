-- Older REST-only builds keep writing mcp_settings after a rollback. A
-- saved REST shutdown must also clear the MCP opt-in before a later upgrade.
CREATE OR REPLACE FUNCTION clear_mcp_opt_in_on_rest_disable()
RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
DECLARE
  extension_value text;
  extension_settings jsonb;
BEGIN
  BEGIN
    IF NEW.value::jsonb -> 'apiEnabled' = 'true'::jsonb THEN
      RETURN NEW;
    END IF;
  EXCEPTION WHEN invalid_text_representation THEN
    -- A malformed REST policy leaves its API disabled.
    NULL;
  END;

  SELECT value INTO extension_value
  FROM settings WHERE key = 'mcp_extension_settings' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  BEGIN
    extension_settings := extension_value::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN
    -- An invalid MCP extension already fails closed.
    RETURN NEW;
  END;

  IF extension_settings -> 'mcpEnabled' = 'true'::jsonb THEN
    UPDATE settings
       SET value = jsonb_set(extension_settings, '{mcpEnabled}', 'false'::jsonb)::text,
           updated_at = now()
     WHERE key = 'mcp_extension_settings';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER mcp_disable_on_rest_shutdown
AFTER INSERT OR UPDATE OF value ON settings
FOR EACH ROW WHEN (NEW.key = 'mcp_settings')
EXECUTE FUNCTION clear_mcp_opt_in_on_rest_disable();
