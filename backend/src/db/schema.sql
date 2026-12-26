-- Krikbuzz Live schema. Safe to run again at any time.
--
-- Numbering used everywhere:
--   seq     per match, 1, 2, 3 ... and never reset, not even when the demo loops.
--           Clients reconnect with the last seq they saw and get everything after it.
--   loop    which run of the demo match this is (1, 2, 3 ...). Goes up each time it restarts.
--   over_no 0-based, like a scoreboard: the first over is over 0, so "3.2" is over_no 3, ball_no 2.
--   ball_no the legal ball this delivery is attempting (1-6). A wide or no-ball does not use up
--           the ball, so it shares its number with the legal ball that follows it.

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS teams (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  short       TEXT NOT NULL,
  color       TEXT NOT NULL,
  home_ground TEXT
);

CREATE TABLE IF NOT EXISTS players (
  id            TEXT PRIMARY KEY,
  team_id       TEXT NOT NULL REFERENCES teams(id),
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('bat', 'wk', 'ar', 'bowl')),
  batting_order SMALLINT NOT NULL CHECK (batting_order BETWEEN 1 AND 11),
  bat_skill     SMALLINT NOT NULL,
  bowl_type     TEXT,
  bowl_skill    SMALLINT,
  CONSTRAINT players_team_order UNIQUE (team_id, batting_order) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS matches (
  id                TEXT PRIMARY KEY,
  home_team         TEXT NOT NULL REFERENCES teams(id),
  away_team         TEXT NOT NULL REFERENCES teams(id),
  venue             TEXT,
  overs_per_innings SMALLINT NOT NULL DEFAULT 20,
  status            TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'finished')),
  current_loop      INT NOT NULL DEFAULT 0,
  -- The last seq handed out. Kept here as well as in balls, so pruning old balls
  -- can never make the counter go backwards.
  last_seq          BIGINT NOT NULL DEFAULT 0,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per run of the demo: the toss and the result.
CREATE TABLE IF NOT EXISTS match_loops (
  match_id      TEXT NOT NULL REFERENCES matches(id),
  loop          INT NOT NULL,
  toss_winner   TEXT NOT NULL REFERENCES teams(id),
  toss_decision TEXT NOT NULL CHECK (toss_decision IN ('bat', 'bowl')),
  batting_first TEXT NOT NULL REFERENCES teams(id),
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at   TIMESTAMPTZ,
  winner        TEXT REFERENCES teams(id), -- NULL once finished means a tie or abandoned
  result_text   TEXT,
  PRIMARY KEY (match_id, loop)
);

-- What fans read about an innings after its last ball. The AI writes the text and picks the highlights.
CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id   TEXT NOT NULL,
  loop       INT NOT NULL,
  innings    SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  text       TEXT, -- NULL when the AI had no answer that could be used
  highlights TEXT[] NOT NULL CHECK (cardinality(highlights) = 3),
  PRIMARY KEY (match_id, loop, innings),
  FOREIGN KEY (match_id, loop) REFERENCES match_loops (match_id, loop) ON DELETE CASCADE
);

-- Every delivery. The scorecard is always worked out from these rows, never stored.
CREATE TABLE IF NOT EXISTS balls (
  match_id     TEXT NOT NULL REFERENCES matches(id),
  seq          BIGINT NOT NULL,
  loop         INT NOT NULL,
  innings      SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over_no      SMALLINT NOT NULL CHECK (over_no >= 0),
  ball_no      SMALLINT NOT NULL CHECK (ball_no BETWEEN 1 AND 6),
  batting_team TEXT NOT NULL REFERENCES teams(id),
  striker      TEXT NOT NULL REFERENCES players(id),
  non_striker  TEXT NOT NULL REFERENCES players(id),
  bowler       TEXT NOT NULL REFERENCES players(id),
  bat_runs     SMALLINT NOT NULL DEFAULT 0 CHECK (bat_runs BETWEEN 0 AND 6),
  extras       SMALLINT NOT NULL DEFAULT 0 CHECK (extras >= 0),
  extra_type   TEXT CHECK (extra_type IN ('wide', 'noball')),
  is_legal     BOOLEAN NOT NULL,
  wicket_kind  TEXT CHECK (wicket_kind IN ('caught', 'bowled', 'lbw', 'runout', 'stumped')),
  dismissed    TEXT REFERENCES players(id),
  how          TEXT, -- how it happened, such as 'short and wide, cut past point'
  commentary   TEXT, -- the sentence the AI adds after the over, or NULL if it didn't write one
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  CHECK (is_legal = (extra_type IS NULL)),
  CHECK ((wicket_kind IS NULL) = (dismissed IS NULL))
);
CREATE INDEX IF NOT EXISTS balls_by_loop ON balls (match_id, loop, innings, over_no);
-- For databases from before the simulator decided this.
ALTER TABLE balls ADD COLUMN IF NOT EXISTS how TEXT;

-- Over predictions. loop is added by the server, never sent by the client: without it,
-- the second run of the demo would look like a duplicate of the first.
CREATE TABLE IF NOT EXISTS predictions (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  loop       INT NOT NULL,
  innings    SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over_no    SMALLINT NOT NULL CHECK (over_no >= 0),
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points     SMALLINT, -- NULL until the over is scored, and for good if the innings ends before it's finished
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, loop, innings, over_no)
);
CREATE INDEX IF NOT EXISTS predictions_unscored ON predictions (match_id, loop, innings, over_no) WHERE points IS NULL;
CREATE INDEX IF NOT EXISTS predictions_by_user ON predictions (user_id) WHERE points IS NOT NULL;

-- The first databases called the buckets low, mid and high. This renames them, and changes nothing
-- in a newer one.
ALTER TABLE predictions DROP CONSTRAINT IF EXISTS predictions_bucket_check;
UPDATE predictions SET bucket = CASE bucket WHEN 'low' THEN '0-5' WHEN 'mid' THEN '6-10' ELSE '11+' END
 WHERE bucket IN ('low', 'mid', 'high');
ALTER TABLE predictions ADD CONSTRAINT predictions_bucket_check CHECK (bucket IN ('0-5', '6-10', '11+'));

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text       TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, id DESC);
