-- Poster of a torrent (issue #168): name of an image in "uploads", always
-- served from this site (manual upload or fetched once from TMDB)
ALTER TABLE "torrents" ADD COLUMN IF NOT EXISTS "poster" text;
