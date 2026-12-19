-- Remote panic trigger: panic mode started from a secret link, without the
-- panic password (server/utils/panicEnvelope.ts)

-- Armed trigger (one row): token hash, public key, and a private key only the
-- panic password opens. A trigger consumes the row.
CREATE TABLE IF NOT EXISTS "panic_remote" (
  "id" text PRIMARY KEY DEFAULT 'singleton' NOT NULL,
  "token_hash" text NOT NULL,
  "public_key" text NOT NULL,
  "sealed_private_key" text NOT NULL,
  "salt" text NOT NULL,
  "armed_at" timestamp DEFAULT now() NOT NULL
);

-- Set by a remote run only: the random data key sealed with the public key,
-- and the encrypted private key that opens it on restore
ALTER TABLE "panic_state" ADD COLUMN IF NOT EXISTS "sealed_key" text;
ALTER TABLE "panic_state" ADD COLUMN IF NOT EXISTS "sealed_private_key" text;
