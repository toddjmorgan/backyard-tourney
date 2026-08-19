CREATE TABLE admins (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE magic_link_tokens (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE events (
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

CREATE TABLE teams (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  name TEXT NOT NULL
);

CREATE TABLE players (
  id SERIAL PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id),
  team_id INTEGER REFERENCES teams(id),
  name TEXT NOT NULL,
  device_session_token TEXT UNIQUE NOT NULL,
  expo_push_token TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE matches (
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
-- because this file is also applied wholesale, with no IF NOT EXISTS guards,
-- against already-migrated databases; adding it to CREATE TABLE would be a
-- no-op there anyway since the table already exists, but keeping the new
-- column as an explicit ALTER documents that it was a later addition. A
-- brand-new database gets both statements in one run, in order.
ALTER TABLE admins ADD COLUMN expo_push_token TEXT;
