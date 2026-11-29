<p><img src="docs/images/jetward-icon.svg" width="72" height="72" alt="Jetward icon: five routes fanning out from one airport"></p>

# Jetward

A self-hosted flight tracker for you and a few friends: live status and alerts for your flights, a lifetime log
of everywhere you have flown, and the aviation detail behind each trip. It runs on Cloudflare's free plan and
installs on your phone and computer like an app.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

![Jetward on a desktop browser, dark theme: the flight list beside a globe showing two flights in the air](docs/images/hero-desktop-dark.png)

## What it does

- **Track your flights.** Add a flight by its number and Jetward follows it: departure and arrival times, delays,
  terminals, gates, baggage belt, aircraft type and registration, and a countdown to take-off and landing.
- **Alerts on your phone.** Push notifications for delays, gate changes, take-off, landing and cancellations, each
  of which you can turn on or off, and quiet hours for your friends' flights.
- **Watch it fly.** The live position, altitude, speed, heading and vertical rate from ADS-B, the path flown so far
  on a 3D globe, and where your aircraft is coming from before it reaches your gate.
- **Your passport.** A lifetime log of every flight: routes on a globe, filtered by year, with distance and time in
  the air. Import past flights from a CSV file (including the export of another flight-logging app) and export your
  own at any time.
- **Where can I go.** For the passports you hold, which countries let you in without a visa, and for how long
  (optional data, see the guide).
- **Friends.** Invite a few people to your instance. Follow each other's flights, get alerts when a friend lands,
  and share a single flight with anyone through a link.
- **Works offline.** Your flights stay on the device; edits sync when you are back online.

| Flights | Flight | Passport | Routes | Friends |
|---|---|---|---|---|
| ![Flight list on a phone, light theme](docs/images/phone-flights-light.png) | ![Flight page on a phone, dark theme, with a flight in the air](docs/images/phone-flight-dark.png) | ![Passport cover on a phone](docs/images/phone-passport-light.png) | ![Lifetime routes on a globe, dark theme](docs/images/phone-passport-map-dark.png) | ![Friends list on a phone](docs/images/phone-friends-light.png) |

All screenshots show the built-in demo data: a fictional traveller and fictional friends.

## Free for small-scale personal use

Jetward runs on free tiers: the Cloudflare Workers Free plan (Workers, D1 database, one Cron Trigger), the free
AeroDataBox plan and a free adsb.lol key. That makes it **free for small-scale personal use**, not free without
limits. Read these before you start:

- **You bring your own keys.** Every deployment needs its own AeroDataBox key (through RapidAPI) and its own adsb.lol
  key. Never share yours or run a public instance on them.
- **AeroDataBox's free plan is non-commercial** and gives 400 units a month. That is roughly **14 tracked flights a
  month for the whole instance**. Past flights you import cost nothing. Beyond that you need a paid plan.
- **The adsb.lol key is required** in practice: without it adsb.lol allows 500 requests a day per IP address, and a
  Worker's outgoing addresses are probably shared with other Workers (our inference; Cloudflare does not say). The key
  is requested by hand, with a short explanation of how you respect the data's licence (ODbL).
- **Satellite imagery is optional and off by default.** It is licensed for non-commercial use only.
- **On iPhone and iPad, notifications need the Home Screen app** (iOS / iPadOS 16.4 or later).
- **Free-tier quotas apply.** When a daily Cloudflare limit runs out, the app (or the part that needs it) stops
  working until the limit resets at 00:00 UTC. The guide lists every limit and what happens.
- **There is no hosted version.** You run your own copy. There is no support promise and no roadmap promise.

## Quick start

You need a Cloudflare account, Node 24, git and the two keys above. The full, tested walk-through, with the config
file to create and what each step prints, is **[docs/self-hosting.md](docs/self-hosting.md)**. In short:

```sh
corepack enable && pnpm install --frozen-lockfile
cd apps/worker
pnpm exec wrangler login
pnpm exec wrangler d1 create jetward-db     # then write wrangler.production.jsonc (see the guide)
pnpm -w vapid:keys                          # public key into the config now, private key for a secret below
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc --env production
pnpm -w build && pnpm deploy:production     # prints the Worker's address
# set APP_ORIGIN in wrangler.production.jsonc to that address (final: passkeys are tied to it), then deploy again:
pnpm deploy:production
pnpm exec wrangler secret put VAPID_PRIVATE_KEY --config wrangler.production.jsonc --env production
# ...and the same for RAPIDAPI_KEY, ADSBLOL_API_KEY and SHARE_LINK_SECRET
node scripts/owner-invite.mjs production https://your-app-address
```

Secrets go in after the first deploy because `wrangler secret put` needs the Worker to exist; each one takes effect
at once. The last command prints a one-time link that creates your account.

To look around first without any account or key, run it locally with demo data: see
[CONTRIBUTING.md](CONTRIBUTING.md#try-it-locally-with-demo-data).

## Project status

Jetward is a hobby project, complete enough for its author's own use. Issues and small pull requests are welcome ([CONTRIBUTING.md](CONTRIBUTING.md)); replies may be slow. How it is
built: [docs/architecture.md](docs/architecture.md).

Jetward is inspired by commercial flight-tracker apps and is not affiliated with any of them. It is a hobby project
built with AI assistance.

Voluntary support is possible through the Sponsor button on this repository; nothing is unlocked by donating.

## Licence and credits

The code is MIT licensed ([LICENSE](LICENSE)). Some bundled data files keep their own licences and are **not** MIT:
see [DATA-LICENSES.md](DATA-LICENSES.md).

Jetward is built on data and services run by other people; [ATTRIBUTIONS.md](ATTRIBUTIONS.md) lists each one with its
terms, and the app shows the same credits under Settings, Data sources. In short: flight data from AeroDataBox
(via RapidAPI); aircraft positions from adsb.lol (ODbL) and, optionally, the OpenSky Network; map tiles from
OpenFreeMap with the OpenMapTiles schema and a copy of the Positron style (OpenMapTiles and MapTiler, derived from
CARTO), map data © OpenStreetMap contributors (ODbL); terrain from Terrain Tiles (Mapzen / AWS Open Data); optional
satellite imagery from EOX Sentinel-2 cloudless (CC BY-NC-SA 4.0, non-commercial) and NASA GIBS; the map drawn with
MapLibre GL JS; outline maps from Natural Earth; airports from OurAirports, time zones from mwgg/Airports, airlines
from OpenFlights (ODbL); entry rules, when installed, from visafreely.com via honru09/visa-requirements-dataset;
icons from Lucide; hosting on Cloudflare.

Security issues: please follow [SECURITY.md](SECURITY.md). Everyone taking part follows the
[Code of Conduct](CODE_OF_CONDUCT.md).
