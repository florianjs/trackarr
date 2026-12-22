CREATE TABLE IF NOT EXISTS succession_identity (
  id integer PRIMARY KEY,
  public_key text NOT NULL,
  sealed text NOT NULL
);
CREATE TABLE IF NOT EXISTS succession_cases (
  id text PRIMARY KEY,
  mandate text NOT NULL,
  custody_link text,
  incident_at timestamp,
  decision text,
  evidence text,
  withdrawal text
);
CREATE TABLE IF NOT EXISTS succession_seats (
  origin text PRIMARY KEY,
  targets text NOT NULL
);
