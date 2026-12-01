-- Two-factor authentication (TOTP): secret, whether a first code confirmed it,
-- last time step used (a code never works twice), hashes of the recovery codes
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_secret" text;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_enabled" boolean DEFAULT false NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_last_step" integer DEFAULT 0 NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "totp_recovery_codes" text[] DEFAULT '{}'::text[] NOT NULL;
