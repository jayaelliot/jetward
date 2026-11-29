-- Migration 0004: the recorded flown path.
-- One row per flight, kept apart from `flight` so the poller's UPDATE … RETURNING * stays small.
-- Goes with the flight (ON DELETE CASCADE; D1 enforces foreign keys), so it is kept exactly as
-- long as the flight row (the purge rules of jobs/daily.ts).
-- points: JSON [[dt, lat, lon, altFt|null], …], dt = seconds after t0 (core FlightTrack).
CREATE TABLE flight_track (
  flight_id       TEXT PRIMARY KEY REFERENCES flight(id) ON DELETE CASCADE,
  t0              INTEGER NOT NULL,
  points          TEXT NOT NULL DEFAULT '[]',
  n               INTEGER NOT NULL DEFAULT 0,        -- number of points (admin, no JSON parse)
  source          TEXT NOT NULL DEFAULT 'adsb' CHECK (source IN ('adsb','adsb+opensky','opensky')),
  opensky_tries   INTEGER NOT NULL DEFAULT 0,        -- after-landing OpenSky fetches tried (≤ 2)
  opensky_status  TEXT,                              -- 'merged' | 'empty' | 'failed:<reason>' | NULL
  opensky_at      INTEGER,                           -- last OpenSky attempt (the retry waits 30 min)
  updated_at      INTEGER NOT NULL
);

-- The after-landing OpenSky fetch's wake-up (the tick's due query reads it with the other two).
ALTER TABLE flight ADD COLUMN next_track_at INTEGER;
CREATE INDEX flight_next_track ON flight(next_track_at) WHERE next_track_at IS NOT NULL;
