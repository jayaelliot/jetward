-- Migration 0002: second schema step: alert log retention, import columns, raw provider responses, poll and sync state, rate limits.
-- 0001 is never edited once deployed; every change from here on is a new migration.

-- (1) The alert log outlives its flight row by 90 days. Rebuilt without the cascading
-- foreign key on flight_id; a trigger marks a flight's events orphaned when the flight row goes,
-- and the purge job deletes them 90 days later. A denormalised label keeps them readable.
CREATE TABLE flight_event_new (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  flight_id    TEXT NOT NULL,                   -- no FK on purpose (see above)
  flight_label TEXT NOT NULL DEFAULT '',        -- e.g. "KL 1521 AMS–LHR 2026-11-05"
  user_id      TEXT REFERENCES user(id) ON DELETE CASCADE,   -- NULL = shared change log
  kind         TEXT NOT NULL,
  summary      TEXT NOT NULL,
  data_json    TEXT,
  pushed_at    INTEGER,
  push_status  TEXT,                            -- 'sent' | 'partial' | 'failed' | 'capped' | 'off' | 'no_device'
  created_at   INTEGER NOT NULL,
  orphaned_at  INTEGER                          -- set when the flight row is deleted
);
INSERT INTO flight_event_new (id, flight_id, user_id, kind, summary, data_json, pushed_at, push_status, created_at)
  SELECT id, flight_id, user_id, kind, summary, data_json, pushed_at, push_status, created_at FROM flight_event;
DROP TABLE flight_event;
ALTER TABLE flight_event_new RENAME TO flight_event;
CREATE INDEX flight_event_flight ON flight_event(flight_id, id);
CREATE INDEX flight_event_user ON flight_event(user_id, id);
CREATE INDEX flight_event_orphaned ON flight_event(orphaned_at) WHERE orphaned_at IS NOT NULL;
CREATE INDEX flight_event_pushed ON flight_event(user_id, flight_id, pushed_at) WHERE pushed_at IS NOT NULL;

CREATE TRIGGER flight_orphans_events AFTER DELETE ON flight BEGIN
  UPDATE flight_event SET orphaned_at = unixepoch() WHERE flight_id = OLD.id AND orphaned_at IS NULL;
END;

-- (3) Import: keep the raw imported row (the user's own export) and dedupe on its id.
ALTER TABLE user_flight ADD COLUMN import_source_id TEXT;
ALTER TABLE user_flight ADD COLUMN import_raw_json TEXT;
CREATE UNIQUE INDEX user_flight_import_source ON user_flight(user_id, import_source_id)
  WHERE import_source_id IS NOT NULL;

-- (3) Raw provider responses, deleted after 7 days (AeroDataBox terms).
-- Never sent to clients, friends or share links.
CREATE TABLE provider_raw (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  provider    TEXT NOT NULL,                    -- 'aerodatabox' | 'adsb.lol'
  flight_id   TEXT,
  endpoint    TEXT NOT NULL,                    -- path only, never the key
  status      INTEGER,
  body        TEXT,
  fetched_at  INTEGER NOT NULL
);
CREATE INDEX provider_raw_at ON provider_raw(fetched_at);

-- Flight row: what the poller, ADS-B and alerts need.
ALTER TABLE flight ADD COLUMN airline_icao TEXT;
ALTER TABLE flight ADD COLUMN callsign TEXT;               -- ICAO callsign, e.g. KLM1521 (ADS-B match)
ALTER TABLE flight ADD COLUMN origin_lat REAL;
ALTER TABLE flight ADD COLUMN origin_lon REAL;
ALTER TABLE flight ADD COLUMN dest_lat REAL;
ALTER TABLE flight ADD COLUMN dest_lon REAL;
ALTER TABLE flight ADD COLUMN distance_km REAL;
ALTER TABLE flight ADD COLUMN diverted_to TEXT;
ALTER TABLE flight ADD COLUMN notified_json TEXT;          -- core NotifiedState: last values we alerted
ALTER TABLE flight ADD COLUMN adsb_json TEXT;              -- last fix + detected takeoff/landing
ALTER TABLE flight ADD COLUMN next_adsb_at INTEGER;        -- next ADS-B check (near dep/arr only)
ALTER TABLE flight ADD COLUMN inbound_json TEXT;           -- previous leg of the tail
ALTER TABLE flight ADD COLUMN inbound_checked_at INTEGER;
ALTER TABLE flight ADD COLUMN poll_fail_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE flight ADD COLUMN last_error TEXT;
ALTER TABLE flight ADD COLUMN check_now_at INTEGER;        -- last "check now" (≤ 1 per 15 min)
CREATE INDEX flight_next_adsb ON flight(next_adsb_at) WHERE next_adsb_at IS NOT NULL;

-- User link: revision for the per-flight ETag, and per-field edit times for the offline outbox
-- (last write wins per field).
ALTER TABLE user_flight ADD COLUMN rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_flight ADD COLUMN field_times_json TEXT NOT NULL DEFAULT '{}';
CREATE INDEX user_flight_user ON user_flight(user_id);

ALTER TABLE user ADD COLUMN last_seen_at INTEGER;

ALTER TABLE device ADD COLUMN last_ok_at INTEGER;
ALTER TABLE device ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE device ADD COLUMN last_error TEXT;
ALTER TABLE device ADD COLUMN user_agent TEXT;

-- Sync feed: an append-only change log written by triggers, so no code path can forget it.
-- kind: 'flight' (shared row changed; user_id NULL), 'link' (a user's link added/edited/removed),
-- 'alert' (a new entry in that user's alert log). Purged after 90 days; older cursors resync fully.
CREATE TABLE sync_change (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  user_id    TEXT,
  flight_id  TEXT NOT NULL,
  at         INTEGER NOT NULL
);
CREATE INDEX sync_change_user ON sync_change(user_id, seq);
CREATE INDEX sync_change_flight ON sync_change(flight_id, seq);

CREATE TRIGGER sync_flight_update AFTER UPDATE OF rev ON flight WHEN NEW.rev <> OLD.rev BEGIN
  INSERT INTO sync_change (kind, user_id, flight_id, at) VALUES ('flight', NULL, NEW.id, unixepoch());
END;
CREATE TRIGGER sync_link_insert AFTER INSERT ON user_flight BEGIN
  INSERT INTO sync_change (kind, user_id, flight_id, at) VALUES ('link', NEW.user_id, NEW.flight_id, unixepoch());
END;
CREATE TRIGGER sync_link_update AFTER UPDATE ON user_flight BEGIN
  INSERT INTO sync_change (kind, user_id, flight_id, at) VALUES ('link', NEW.user_id, NEW.flight_id, unixepoch());
END;
CREATE TRIGGER sync_link_delete AFTER DELETE ON user_flight BEGIN
  INSERT INTO sync_change (kind, user_id, flight_id, at) VALUES ('link', OLD.user_id, OLD.flight_id, unixepoch());
END;
CREATE TRIGGER sync_alert_insert AFTER INSERT ON flight_event WHEN NEW.user_id IS NOT NULL BEGIN
  INSERT INTO sync_change (kind, user_id, flight_id, at) VALUES ('alert', NEW.user_id, NEW.flight_id, unixepoch());
END;

-- When the last link to a shared flight goes, stamp it so the purge job can delete it 7 days later.
CREATE TRIGGER flight_last_follower_left AFTER DELETE ON user_flight
  WHEN NOT EXISTS (SELECT 1 FROM user_flight WHERE flight_id = OLD.flight_id) BEGIN
  UPDATE flight SET last_follower_left_at = unixepoch(), next_poll_at = NULL, next_adsb_at = NULL
    WHERE id = OLD.flight_id;
END;
CREATE TRIGGER flight_follower_back AFTER INSERT ON user_flight BEGIN
  UPDATE flight SET last_follower_left_at = NULL
    WHERE id = NEW.flight_id AND last_follower_left_at IS NOT NULL;
END;

-- Global key/value state: ADS-B health and fallback, budget warnings sent, kill switch.
CREATE TABLE app_state (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Poll log for the admin page, kept 30 days.
CREATE TABLE poll_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          INTEGER NOT NULL,
  flight_id   TEXT,
  kind        TEXT NOT NULL,                    -- 'add' | 'status' | 'inbound' | 'check_now' | 'adsb'
  units       INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  ms          INTEGER,
  note        TEXT
);
CREATE INDEX poll_log_at ON poll_log(at);

-- WebAuthn challenges, single use, 5 min.
CREATE TABLE auth_challenge (
  id         TEXT PRIMARY KEY,
  challenge  TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('register','login')),
  user_id    TEXT,
  invite_id  TEXT,
  expires_at INTEGER NOT NULL
);

-- Per-IP fixed-window rate limits. Keys are hashed (IP + route class).
CREATE TABLE rate_limit (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);

-- Invites: add kind 'owner' (the very first sign-up, made by a script when the
-- user table is empty, so created_by can be NULL) and the owner's note. Rebuilt for the CHECK.
CREATE TABLE invite_new (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  kind         TEXT NOT NULL CHECK (kind IN ('owner','signup','reinvite','friend')),
  created_by   TEXT REFERENCES user(id) ON DELETE CASCADE,
  bind_user_id TEXT REFERENCES user(id) ON DELETE CASCADE,   -- reinvite: the existing account
  label        TEXT,                                        -- who it's for (owner's note)
  expires_at   INTEGER NOT NULL,                            -- 7 days after creation
  used_at      INTEGER,
  used_by      TEXT REFERENCES user(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  CHECK (kind <> 'reinvite' OR bind_user_id IS NOT NULL),
  CHECK (kind = 'owner' OR created_by IS NOT NULL)
);
INSERT INTO invite_new (id, token_hash, kind, created_by, bind_user_id, label, expires_at, used_at, used_by, created_at)
  SELECT id, token_hash, kind, created_by, bind_user_id, NULL, expires_at, used_at, used_by, created_at FROM invite;
DROP TABLE invite;
ALTER TABLE invite_new RENAME TO invite;
