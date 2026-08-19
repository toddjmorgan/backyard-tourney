CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS magic_link_tokens (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id),
  name TEXT NOT NULL,
  sport_label TEXT NOT NULL,
  format TEXT NOT NULL CHECK (format IN ('round_robin', 'single_elim')),
  join_code TEXT UNIQUE NOT NULL,
  win_condition_label TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  team_id INTEGER REFERENCES teams(id),
  name TEXT NOT NULL,
  device_session_token TEXT UNIQUE NOT NULL,
  expo_push_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  round_number INTEGER NOT NULL,
  team_a_id INTEGER REFERENCES teams(id),
  team_b_id INTEGER REFERENCES teams(id),
  team_a_score INTEGER,
  team_b_score INTEGER,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'awaiting_confirmation', 'confirmed', 'disputed')),
  reported_by_team_id INTEGER REFERENCES teams(id),
  winner_team_id INTEGER REFERENCES teams(id),
  next_match_id INTEGER REFERENCES matches(id),
  bye BOOLEAN NOT NULL DEFAULT false,
  station_label TEXT
);

-- Added in Task 15 for admin push-notification registration. Kept as a
-- trailing ALTER (rather than folded into the CREATE TABLE admins above)
-- purely to document that it was a later addition — every statement in this
-- file (including this one, via IF NOT EXISTS) is now idempotent, so
-- migrate.js can safely be re-run against an already-migrated database:
-- each CREATE TABLE IF NOT EXISTS and this ADD COLUMN IF NOT EXISTS is a
-- no-op there, while a brand-new database gets every statement in one run,
-- in order.
ALTER TABLE admins ADD COLUMN IF NOT EXISTS expo_push_token TEXT;
