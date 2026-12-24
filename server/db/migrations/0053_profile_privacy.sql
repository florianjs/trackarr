ALTER TABLE member_preferences
  ADD COLUMN IF NOT EXISTS profile_privacy jsonb NOT NULL DEFAULT '{}'::jsonb;
