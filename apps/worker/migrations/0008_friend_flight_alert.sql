-- The receiver's own alert level for one friend's flight, overriding the
-- level set for that friend (`friend.alert_level`). No row = use the friend's default. One row per
-- receiver and flight; `friend_user_id` says whose flight it is, so removing a friend can drop
-- their rows. Read by the friend-alert fan-out and written through the API
-- (routes/friend-flights.ts).
CREATE TABLE friend_flight_alert (
  user_id        TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  flight_id      TEXT NOT NULL REFERENCES flight(id) ON DELETE CASCADE,
  friend_user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  alert_level    TEXT NOT NULL CHECK (alert_level IN ('none','landed','basics','everything')),
  created_at     INTEGER NOT NULL,
  PRIMARY KEY (user_id, flight_id)
);
CREATE INDEX friend_flight_alert_friend ON friend_flight_alert(user_id, friend_user_id);
