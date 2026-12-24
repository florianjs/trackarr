-- Seed streaks and daily/weekly quests (issue #265). Data starts here; nothing
-- is backfilled from earlier activity.
CREATE TABLE IF NOT EXISTS member_daily_activity (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day date NOT NULL,
  seed_seconds bigint NOT NULL DEFAULT 0,
  approved_uploads integer NOT NULL DEFAULT 0,
  reseed_answers integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS reseed_answers (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  torrent_id text NOT NULL REFERENCES torrents(id) ON DELETE CASCADE,
  call_until bigint NOT NULL,
  day date NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, torrent_id, call_until)
);

CREATE TABLE IF NOT EXISTS quests (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  cadence text NOT NULL,
  metric text NOT NULL,
  target double precision NOT NULL,
  reward_points integer NOT NULL DEFAULT 0,
  reward_trophy_id text REFERENCES trophies(id) ON DELETE SET NULL,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS quests_enabled_idx ON quests(enabled, cadence, sort_order);

CREATE TABLE IF NOT EXISTS quest_claims (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  quest_id text NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  claimed_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, quest_id, period_start)
);

CREATE TABLE IF NOT EXISTS streak_milestone_grants (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  days integer NOT NULL,
  granted_at timestamp NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, days)
);
