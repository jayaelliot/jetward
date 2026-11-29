-- A sign-up invite can say "connect us as friends". On sign-up the new
-- account and the inviter get a friend row each way (routes/webauthn.ts). A `kind = 'friend'`
-- invite is a connection by nature, so the flag is unused there.
ALTER TABLE invite ADD COLUMN connect INTEGER NOT NULL DEFAULT 0;
