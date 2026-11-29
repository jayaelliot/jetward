-- Migration 0003: a required email per account. Nothing is sent to it yet; it names the
-- passkey in the Passwords app and is kept for recovery later. Existing accounts (the owner)
-- have NULL until they add one (the app asks on the next open).
-- Stored trimmed and lowercase (packages/core normalizeEmail). The index repeats lower() so a
-- row written any other way still can't collide, and it ignores deleted and email-less rows, so
-- a deleted account's address can be used again.
ALTER TABLE user ADD COLUMN email TEXT;
CREATE UNIQUE INDEX user_email_unique ON user(lower(email))
  WHERE deleted_at IS NULL AND email IS NOT NULL;
