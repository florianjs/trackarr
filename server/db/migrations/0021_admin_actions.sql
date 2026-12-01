-- Audit trail of admin and moderator actions: who did what, to whom, from where
CREATE TABLE IF NOT EXISTS "admin_actions" (
  "id" text PRIMARY KEY NOT NULL,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "actor_id" text REFERENCES "users"("id") ON DELETE SET NULL,
  "actor_role" text NOT NULL,
  "action" text NOT NULL,
  "target_type" text,
  "target_id" text,
  "summary" text NOT NULL,
  "ip_hash" text,
  "metadata" jsonb
);
CREATE INDEX IF NOT EXISTS "admin_actions_created_idx" ON "admin_actions" ("created_at");
CREATE INDEX IF NOT EXISTS "admin_actions_actor_idx" ON "admin_actions" ("actor_id");
