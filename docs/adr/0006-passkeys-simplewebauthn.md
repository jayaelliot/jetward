# 0006: Passkeys: SimpleWebAuthn
Status: Accepted. The gate below was passed on a real phone.

## Context
Sign-in by invite link then passkey, for iPhone Home Screen apps whose storage is isolated from Safari.

## Decision
`@simplewebauthn/server` 14 and `/browser`, running in the Worker; sessions are HttpOnly cookies backed by D1. Register the passkey **inside the installed app**. Recovery is an owner re-invite bound to the existing account; encourage a second passkey. Auth sits behind a small interface (`createInvite`, `claimInvite`, `signIn`, `session`) so the mechanism is swappable.

**Gate:** a spike on a temporary hostname with a throwaway test passkey, on a real phone. Passing meant the library runs on Workers and the Safari → Home Screen sign-in works.

**Fallback if the gate fails:** `@oslojs/webauthn`, or drop passkeys for an invite link that creates a long-lived device session plus a one-time code for the Safari → Home Screen handoff.

## Consequences
- Bound to the domain: don't register real passkeys before the final domain is live.
- Docs name only Node and Deno for SimpleWebAuthn; JSR lists Workers. No Apple page documents Home Screen passkey behaviour. **Tested instead:** a passkey made in Safari signs in inside the Home Screen app and vice versa (synced iCloud Keychain passkeys, user verified). The server ran `@simplewebauthn/server` 14.0.3 on Workers.
- Sign-in verification cost 17 ms CPU in one sample (Free limit 10 ms, tolerated when infrequent). Fine for rare sign-ins; keep an eye on it.
- A known WebKit Signal API bug (WebKit 322267) can delete another account's passkey.

## Alternatives
Device-session + code (above); password or TOTP (worse UX, still needs the handoff); email magic links (needs a sender).
