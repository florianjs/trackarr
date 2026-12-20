CREATE TABLE IF NOT EXISTS "member_preferences" (
  "user_id" text PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
  "dismissed_at" timestamp,
  "dismissed_site" text,
  "filters" jsonb NOT NULL DEFAULT '[]'::jsonb
);
