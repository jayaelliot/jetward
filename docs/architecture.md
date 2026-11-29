# Architecture

A short tour for people who want to change or audit Jetward. The decisions behind it are in
[`docs/adr/`](adr/README.md).

## Components

```
apps/web        Preact single-page app, installable (PWA): service worker, offline store in IndexedDB, MapLibre map
apps/worker     The only thing you deploy: one Cloudflare Worker (Hono) that serves the web app, the API,
                share pages and a once-a-minute cron job; D1 (SQLite) holds all data; migrations live here
packages/core   Flight logic shared by both sides (status, times, polling schedule, entry rules), tested with fixtures
packages/push   Web push sender (RFC 8291 encryption, RFC 8292 VAPID) on WebCrypto, tested against the RFC vectors
scripts/ref     Builders for the bundled reference data (airports, runways, gates, airlines, country shapes) and
                the entry-rules download
```

## Data flow

```
 phone / Mac (PWA)                    Cloudflare                                 outside services
 ─────────────────                    ──────────                                 ────────────────
 app + service worker  ── /api/* ──▶  Worker (Hono) ──▶ D1                       
 IndexedDB (offline,   ◀─ JSON ────   │                                          
 outbox for changes)                  │  cron, every minute:                     
                                      ├─ which flights are due? ── status ─────▶ AeroDataBox (RapidAPI)
                                      ├─ around take-off / landing ─ positions ─▶ adsb.lol (api.adsb.lol)
                                      ├─ after landing ── flown path ──────────▶ adsb.lol trace, OpenSky (optional)
                                      └─ something changed? ── web push ───────▶ Apple / Google / Mozilla push services
 map in the browser  ─────────────────────── tiles, imagery ─────────────────▶ OpenFreeMap, terrain tiles, EOX / NASA (optional)
```

- **Adding a flight** makes one status lookup. After that the cron job decides when each flight is checked
  again (`packages/core` schedule): rarely while it is days away, often in the last hours, a few times after
  arrival. A flight that several people follow is stored and polled once.
- **Changes** found by the poller become flight events. The Worker sends push notifications to every device that
  follows the flight and has notifications on, within each person's alert settings and quiet hours.
- **The app works offline.** It keeps flights in IndexedDB, queues edits in an outbox and syncs when it is back
  online. Without the tile server it draws a bundled outline map (Natural Earth).
- **Reference data** (airports, runways, gates, airlines, country shapes) ships with the app as static files. The
  entry-rules table is downloaded per deployment (`pnpm ref:visa`), because it is not ours to redistribute.

## Why Cloudflare

One Worker serves the static app and the API from the same origin, which passkeys and cookies need anyway. D1
gives a real SQL database with no server to run, Cron Triggers give the poller, and all three fit the Workers Free
plan for a handful of people. There is nothing else to host: no container, no VM, no separate database server.
See [ADR 0001](adr/0001-pwa-on-cloudflare-workers-d1.md).

## Free-tier budget

The Workers Free plan allows 100,000 requests a day, 10 ms of CPU per invocation and 50 subrequests per invocation;
D1 allows 5 million rows read and 100,000 written a day (figures from Cloudflare's docs on 2026-11-29; current
numbers and links are in [docs/self-hosting.md](self-hosting.md#quotas-and-what-happens-when-they-run-out)).
How the code stays inside them:

- The cron job runs 1,440 times a day, but a flight is only fetched when its next check is due (`next_poll_at`).
- Each invocation counts its own D1 calls and outgoing fetches against one budget (`apps/worker/src/lib/meter.ts`)
  and leaves work that does not fit for the next minute.
- Sessions refresh their expiry at most once a day, to keep writes low.
- The tight limit is AeroDataBox's free plan (400 units a month, about 28 per tracked flight). The poller counts
  units per month, thins its schedule at 90 % and stops non-urgent polling at 100 %
  (`apps/worker/src/poll/budget.ts`). adsb.lol lookups for the live map are capped per day.

## Security model

- **Passkeys only.** No passwords and no e-mail sign-in. Registration and sign-in use WebAuthn
  (SimpleWebAuthn); the relying-party ID is the hostname of `APP_ORIGIN`, which is why that address must not
  change after people sign up. See [ADR 0006](adr/0006-passkeys-simplewebauthn.md).
- **Invite-only.** The first account (the owner, who is admin) comes from a one-time invite created on the command
  line while the database is empty. Later accounts need an invite from the admin. These invite tokens are random, single use and expire
  after 7 days; only their hash is stored. Friend invites between existing users are a separate kind, derived with
  HMAC from `SHARE_LINK_SECRET`.
- **Sessions.** A random 32-byte token in an HttpOnly, Secure, SameSite=Lax cookie (named `lf_session`, a legacy name);
  D1 stores only its SHA-256. Sessions last 90 days, sliding. Requests that change something are refused when they come
  from another `Origin`, a second guard against cross-site requests.
- **Share links.** A link to one flight carries a token derived with HMAC-SHA256 from `SHARE_LINK_SECRET`; only its
  hash is stored, links can be ended one by one, and changing the secret ends all of them.
- **Secrets** (provider keys, the VAPID private key, the share-link secret) are Worker secrets, never in the
  repository or the config file. See [ADR 0013](adr/0013-secrets-and-environments.md).
- **Privacy.** Each deployment is separate; nothing is sent to the authors. Flight data goes to the providers you
  configure, map requests go from the browser to the map servers. The Worker identifies itself to providers with a
  user agent that names your `APP_ORIGIN`.

Report vulnerabilities as described in [SECURITY.md](../.github/SECURITY.md).
