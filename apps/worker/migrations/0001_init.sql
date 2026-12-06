-- Jetward D1 schema, migration 0001.
-- Times are UTC epoch seconds (INTEGER) plus the airport's IANA zone (TEXT).
-- Every user-owned row is keyed by user_id. Tokens (invite, session, share link) are stored hashed.
-- Includes `session` (sessions live in D1, ADR 0006) and `error_log`.

CREATE TABLE user (
  id            TEXT PRIMARY KEY,
  first_name    TEXT NOT NULL,
  display_name  TEXT,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  home_tz       TEXT,
  settings_json TEXT NOT NULL DEFAULT '{}',
  created_at    INTEGER NOT NULL,
  deleted_at    INTEGER
);

CREATE TABLE credential (
  id          TEXT PRIMARY KEY,                 -- WebAuthn credential id (base64url)
  user_id     TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  public_key  BLOB NOT NULL,
  counter     INTEGER NOT NULL DEFAULT 0,
  transports  TEXT,
  backed_up   INTEGER NOT NULL DEFAULT 0,
  label       TEXT,
  created_at  INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX credential_user ON credential(user_id);

CREATE TABLE session (
  id           TEXT PRIMARY KEY,                -- hash of the cookie token
  user_id      TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
CREATE INDEX session_user ON session(user_id);

CREATE TABLE device (                           -- one push subscription per installed app
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  label       TEXT,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  muted       INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  last_410_at  INTEGER,                         -- set when the push service says the endpoint is gone
  created_at  INTEGER NOT NULL
);
CREATE INDEX device_user ON device(user_id);

CREATE TABLE invite (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL CHECK (kind IN ('signup','reinvite','friend')),
  created_by  TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  bind_user_id TEXT REFERENCES user(id) ON DELETE CASCADE,   -- reinvite: the existing account
  expires_at  INTEGER NOT NULL,                              -- 7 days after creation
  used_at     INTEGER,
  used_by     TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL
);

CREATE TABLE import_batch (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source      TEXT NOT NULL,                    -- 'flighty' | 'csv'
  row_count   INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  undone_at   INTEGER
);

-- Shared record of one physical flight (operating carrier + number + local departure date + origin).
-- canonical_key for tracked flights: '<carrier><number>-<YYYY-MM-DD>-<origin>'; for manual flights: 'manual:<id>'.
CREATE TABLE flight (
  id              TEXT PRIMARY KEY,
  canonical_key   TEXT NOT NULL UNIQUE,
  operating_carrier TEXT NOT NULL,              -- IATA
  flight_number   TEXT NOT NULL,
  dep_date        TEXT NOT NULL,                -- local departure date, YYYY-MM-DD
  origin_iata     TEXT NOT NULL,
  dest_iata       TEXT NOT NULL,
  origin_tz       TEXT NOT NULL,
  dest_tz         TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'scheduled',
  -- gate times
  dep_gate_first  INTEGER,                      -- first-seen scheduled time, never overwritten
  dep_gate_sched  INTEGER, dep_gate_est INTEGER, dep_gate_act INTEGER,
  arr_gate_first  INTEGER,
  arr_gate_sched  INTEGER, arr_gate_est INTEGER, arr_gate_act INTEGER,
  -- runway times
  dep_rwy_sched   INTEGER, dep_rwy_est INTEGER, dep_rwy_act INTEGER,
  arr_rwy_sched   INTEGER, arr_rwy_est INTEGER, arr_rwy_act INTEGER,
  dep_terminal    TEXT, dep_gate TEXT,
  arr_terminal    TEXT, arr_gate TEXT, arr_belt TEXT,
  aircraft_type   TEXT,
  tail            TEXT,                         -- registration
  icao24          TEXT,
  manual_owner_id TEXT REFERENCES user(id) ON DELETE CASCADE,   -- set for manual flights: private, never polled
  next_poll_at    INTEGER,                      -- NULL = not polled
  last_polled_at  INTEGER,
  poll_stage      TEXT,
  rev             INTEGER NOT NULL DEFAULT 0,   -- bumped on every change; drives the ETag and sync feed
  last_follower_left_at INTEGER,                -- purge 7 days after the last follower leaves
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  -- Manual flights are private rows and must never collide with (or block) a shared tracked flight.
  CHECK (manual_owner_id IS NULL OR canonical_key LIKE 'manual:%'),
  CHECK (manual_owner_id IS NULL OR next_poll_at IS NULL)
);
CREATE INDEX flight_next_poll ON flight(next_poll_at) WHERE next_poll_at IS NOT NULL;
CREATE INDEX flight_updated ON flight(updated_at);

CREATE TABLE user_flight (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  flight_id      TEXT NOT NULL REFERENCES flight(id) ON DELETE CASCADE,
  role           TEXT NOT NULL CHECK (role IN ('traveller','follower')),
  marketing_carrier TEXT,                       -- label for codeshares
  marketing_number  TEXT,
  seat TEXT, cabin TEXT, reason TEXT, notes TEXT, pnr TEXT,   -- private to the owner
  share_override TEXT,                          -- NULL = follow friend defaults; 'hidden' | alert level
  import_batch_id TEXT REFERENCES import_batch(id) ON DELETE SET NULL,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  UNIQUE (user_id, flight_id)
);
CREATE INDEX user_flight_flight ON user_flight(flight_id);

-- Change log (user_id NULL) and per-user alert log (user_id set).
CREATE TABLE flight_event (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  flight_id   TEXT NOT NULL REFERENCES flight(id) ON DELETE CASCADE,
  user_id     TEXT REFERENCES user(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,                    -- e.g. delay, gate, cancelled, took_off, landed
  summary     TEXT NOT NULL,
  data_json   TEXT,
  pushed_at   INTEGER,
  push_status TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX flight_event_flight ON flight_event(flight_id, id);
CREATE INDEX flight_event_user ON flight_event(user_id, id);

-- Directional: `user_id` lets `friend_user_id` see their flights, at `alert_level`.
CREATE TABLE friend (
  user_id        TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  friend_user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  can_see        INTEGER NOT NULL DEFAULT 1,
  alert_level    TEXT NOT NULL DEFAULT 'landed' CHECK (alert_level IN ('none','landed','basics','everything')),
  created_at     INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_user_id),
  CHECK (user_id <> friend_user_id)
);

CREATE TABLE share_link (
  id          TEXT PRIMARY KEY,
  token_hash  TEXT NOT NULL UNIQUE,             -- 128-bit random token, stored hashed
  user_id     TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  flight_id   TEXT NOT NULL REFERENCES flight(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER,
  revoked_at  INTEGER
);
CREATE INDEX share_link_flight ON share_link(flight_id);

-- AeroDataBox units per month; user_id '*' is the account-wide total.
CREATE TABLE usage_counter (
  period   TEXT NOT NULL,                       -- 'YYYY-MM' (UTC)
  user_id  TEXT NOT NULL DEFAULT '*',
  units    INTEGER NOT NULL DEFAULT 0,
  calls    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (period, user_id)
);

CREATE TABLE error_log (                        -- owner-only, kept 30 days
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL,
  source    TEXT NOT NULL,
  message   TEXT NOT NULL,
  detail_json TEXT
);
CREATE INDEX error_log_at ON error_log(at);
