-- Optional wide artwork, stored alongside posters in the local uploads table.
ALTER TABLE "torrents" ADD COLUMN IF NOT EXISTS "banner" text;
