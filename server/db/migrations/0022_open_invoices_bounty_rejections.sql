-- Paid registration: at most one open invoice per account and coin. Parallel
-- requests could create several: the extra ones are closed first (the one that
-- saw money is kept, else the oldest), then the database refuses new ones.
-- The table is created by drizzle-kit push: nothing to do before it exists.
DO $$ BEGIN
  IF to_regclass('public.registration_payments') IS NOT NULL THEN
    UPDATE "registration_payments" p
    SET "status" = 'cancelled'
    FROM (
      SELECT "id", row_number() OVER (
        PARTITION BY "user_id", "currency"
        ORDER BY ("received" <> '0' OR "unconfirmed" <> '0') DESC,
                 ("status" = 'confirming') DESC,
                 "created_at",
                 "id"
      ) AS n
      FROM "registration_payments"
      WHERE "status" IN ('pending', 'confirming')
    ) ranked
    WHERE ranked."id" = p."id" AND ranked.n > 1;

    CREATE UNIQUE INDEX IF NOT EXISTS "registration_payments_open_idx"
      ON "registration_payments" ("user_id", "currency")
      WHERE "status" IN ('pending', 'confirming');
  END IF;
END $$;

-- Bounties: torrents refused for a bounty, which their uploader cannot propose again
ALTER TABLE IF EXISTS "bounties" ADD COLUMN IF NOT EXISTS "rejected_torrent_ids" text[] DEFAULT '{}'::text[] NOT NULL;
