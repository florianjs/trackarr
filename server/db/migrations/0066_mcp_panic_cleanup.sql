-- Older application versions may activate Panic Mode while this REST API
-- version is installed. Keep the REST authorization cleanup at the database
-- boundary so every writer takes the same durable path.
CREATE OR REPLACE FUNCTION clear_mcp_state_on_panic()
RETURNS trigger LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  IF NOT NEW.is_encrypted THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_encrypted THEN
    RETURN NEW;
  END IF;

  DELETE FROM mcp_oauth_records;
  DELETE FROM mcp_connections;
  DELETE FROM mcp_activity_logs;
  DELETE FROM mcp_activity_stats;

  INSERT INTO settings (key, value, updated_at)
  VALUES ('mcp_panic_generation', gen_random_uuid()::text, now())
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value,
        updated_at = EXCLUDED.updated_at;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER mcp_panic_cleanup
AFTER INSERT OR UPDATE OF is_encrypted ON panic_state
FOR EACH ROW EXECUTE FUNCTION clear_mcp_state_on_panic();
