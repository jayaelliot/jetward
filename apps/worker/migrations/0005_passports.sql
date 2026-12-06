-- Migration 0005: passports in the profile.
-- Up to 3 nationalities per user, stored as the ISO 3166-1 alpha-2 code ONLY: no passport number,
-- expiry, name or photo. Private: never read by friends, share links or the admin listing.
-- Goes with the account (ON DELETE CASCADE; D1 enforces foreign keys), so DELETE /me removes it.
-- The limit of 3 holds in the schema too: position is 0..2 and unique per user, so a 4th row
-- cannot exist.
CREATE TABLE user_passport (
  user_id    TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  country    TEXT NOT NULL CHECK (length(country) = 2 AND country = upper(country)),
  position   INTEGER NOT NULL CHECK (position BETWEEN 0 AND 2),   -- 0 = the first passport
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, country),
  UNIQUE (user_id, position)
);
