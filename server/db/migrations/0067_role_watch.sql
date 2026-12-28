-- Watching was open to every member. Existing roles keep it until an admin turns it off.
ALTER TABLE roles ADD COLUMN IF NOT EXISTS can_watch boolean NOT NULL DEFAULT true;
