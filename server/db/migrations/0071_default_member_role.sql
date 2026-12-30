-- Role given at sign-up (#387), kept so that automatic role rules fall back to
-- it instead of removing it. Existing members keep NULL: nothing changes for them.
ALTER TABLE users ADD COLUMN IF NOT EXISTS default_role_id text;
