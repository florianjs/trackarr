-- Only the first run finds nulls. Existing assignments are manual overrides.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role_manual boolean;
UPDATE users SET role_manual = (role_id IS NOT NULL) WHERE role_manual IS NULL;
ALTER TABLE users ALTER COLUMN role_manual SET DEFAULT false,
                  ALTER COLUMN role_manual SET NOT NULL;
ALTER TABLE roles
  ADD COLUMN IF NOT EXISTS can_upload boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_invite boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_create_topics boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_reply boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_comment boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS can_create_bounties boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS min_uploads integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS min_gib integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS priority integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS torrents_uploader_approved_idx ON torrents (uploader_id, is_approved);
