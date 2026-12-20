ALTER TABLE member_preferences ADD COLUMN IF NOT EXISTS profile_scene text NOT NULL DEFAULT 'auto';
