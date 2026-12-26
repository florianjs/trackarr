CREATE TABLE IF NOT EXISTS site_pages (
  id text PRIMARY KEY,
  revision integer NOT NULL,
  archived boolean NOT NULL DEFAULT false,
  draft jsonb NOT NULL,
  published jsonb
);
