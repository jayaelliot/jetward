# 0001: PWA on Cloudflare Workers + D1
Status: Accepted

## Context
A self-hosted flight tracker for one person and a small group of friends, used mostly on phones, with no Apple Developer Program and a target of about €0 a month. It needs background polling, web push, offline use and a Mac Dock install.

## Decision
One installable **PWA** served by one **Cloudflare Worker**: static assets for the app, the same Worker for the API, **D1** (SQLite) for data and a **1-minute Cron Trigger** for polling (`next_poll_at` per flight). Workers Free to start; Workers Paid ($5/mo) is the escape hatch if CPU per tick exceeds the 10 ms cap (decided by measurement).

## Consequences
- €0 hosting at our scale. Static asset requests are free and unlimited.
- No native surfaces (Live Activities, widgets, Watch): accepted.
- Passkeys are bound to the domain, so no real passkey before the final domain is live.
- Workers-specific APIs mean moderate lock-in; D1 is SQLite so the data ports.

## Alternatives
Native app (needs the paid developer program); Supabase, Vercel, Deno Deploy, Fly, Render, a home server (cost, cron or pause rules).
