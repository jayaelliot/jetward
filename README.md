<div align="center">

<img src="docs/images/jetward-icon.svg" width="80" height="80" alt="Jetward icon: five routes fanning out from one airport">

# Jetward

**A flight tracker you host yourself.**<br>
Live status and alerts for your flights, a passport of everywhere you've been,<br>
and the aircraft data behind every trip. Free on Cloudflare, installs like an app.

[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Runs on Cloudflare Workers](https://img.shields.io/badge/runs%20on-Cloudflare%20Workers-f38020.svg)](docs/self-hosting.md)
[![Installable web app](https://img.shields.io/badge/installs%20as-PWA-5a0fc8.svg)](#everything-else)

[Features](#what-it-does) · [Is it free?](#free-for-small-scale-personal-use) · [Quick start](#quick-start) ·
[Self-hosting guide](docs/self-hosting.md) · [Disclaimer](#disclaimer)

</div>

![Jetward on a desktop browser, dark theme: the flight list beside a globe showing two flights in the air](docs/images/hero-desktop-dark.png)

I built Jetward because I like planes and wanted something that tracks my flights, keeps a log of everywhere I've
been, and lets me poke at the aircraft data behind each trip.

- **Track your flights.** Times, gates, delays and baggage belts, with push alerts when anything changes.
- **Watch it fly.** The aircraft's real position from ADS-B on a 3D globe, with altitude, speed and squawk.
- **Your passport.** Every flight you've taken as a lifetime log: stats, stamps, records and a route map.
- **Where can I go.** For the passports you hold, which countries let you in without a visa.
- **Friends.** Invite a few people, follow each other's flights, share one flight with anyone through a link.
- **Yours.** Your own server and database, passkey sign-in, CSV import and export. No accounts with me.

<p align="center">
  <img src="docs/images/phone-flights-light.png" width="190" alt="Flight list on a phone, light theme, with two flights in the air">
  <img src="docs/images/phone-flight-dark.png" width="190" alt="Flight page on a phone, dark theme: London to Singapore, in the air">
  <img src="docs/images/phone-passport-stats-light.png" width="190" alt="The passport's front page: total distance, flights, flight time, airports, countries, airlines and longest flight">
  <img src="docs/images/phone-where-light.png" width="190" alt="Where can I go: 132 countries without a visa, with a world map coloured by entry rule">
</p>

<p align="center"><sub>All screenshots show demo data. Ada, her friends, her flights and the aircraft registrations are made up.</sub></p>

## About this project

This is a hobby project. I'm one person, building it in my spare time because it's fun.

I'm not a senior developer and I'm not trying to look like one. A lot of this code was written with AI coding tools
(mostly Claude Code). I decide what gets built, I use the app myself, and I test it, but I did not write every line
and I can't promise I understand every corner of it. There will be bugs. If you find a dumb one, open an issue.

It is not a company, a product or a service. There's no hosted version, no support promise and no roadmap. Read the
[disclaimer](#disclaimer) before you put anything you care about in it.

## What it does

### Tracking flights

- Add a flight by its number and date. If more than one flight matches, you pick the right one. It warns you about
  duplicates and dates in the past, and you can say whether you're on the flight or just following it.
- Add a flight by hand if the provider doesn't know it: airports, local times, optional aircraft and tail number.
  Works offline and syncs later.
- Booking details on the back of each flight: seat, cabin, booking reference, trip, notes.
- Connection warnings between legs on the same day: *Risky* under 45 minutes, *Tight* under 75, *Long* over 8 hours,
  *Missed* when the first leg lands too late.
- **Check now** for a fresh status, from 6 hours before departure until 1 hour after arrival, at most every
  15 minutes (it protects your API quota).

### The flight page

Scheduled and latest times side by side, a countdown through five phases (scheduled, left gate, took off, landed,
at gate), and while you're in the air, a **live card** with altitude, ground speed, vertical rate, heading, Mach
number and squawk code.

<details>
<summary>Everything on the flight page</summary>

- Scheduled and latest times for departure, take-off, landing and arrival, with the old time struck through when it
  moved.
- Terminal, gate, seat, baggage belt, aircraft type and registration, flight distance and time.
- Banners for cancelled and diverted flights.
- Emergency squawks (7500, 7600, 7700) get their own warning style on the live card.
- **Inbound plane**: where the aircraft for your flight is coming from, and a knock-on warning when its late arrival
  will probably delay your departure.
- Altitude chart of the flight with a replay.
- Update history: every time the provider changed something about your flight.
- An entry-rules row for the destination, if you've installed the visa data.

</details>

### The live map

![A flight from London to Singapore over the Middle East on a satellite globe, dark theme](docs/images/desktop-satellite-dark.jpg)

<p align="center"><sub>Satellite mode, which is off by default. See <a href="#satellite-imagery">Satellite imagery</a>.</sub></p>

- A 3D globe or a flat map, your choice. Night shading shows where it's dark right now. The satellite style uses NASA
  Blue Marble for the whole globe and switches to Sentinel-2 imagery as you zoom in.
- Your aircraft's real position from ADS-B, refreshed every 15 seconds, with the recorded track drawn behind it
  (dashed where the signal dropped out). A follow button keeps it centred.
- Airport detail you can switch on or off: airport codes, runways, VOR and NDB/TACAN beacons, gate names, and your
  own gate highlighted.
- Tilt the camera up to 60 degrees. Works offline with a basic outline map.

### Alerts

Push notifications, in three groups you can switch on and off:

| Group | What you get |
|---|---|
| **Basics** | Delays, schedule changes of 5 minutes or more, cancellations, diversions, take-off |
| **Arrival** | Landed, baggage belt, 1 hour before arrival |
| **Extras** | Gate or terminal changes, and when your inbound plane is running late |

At most 6 pushes per flight per day (cancellations and diversions always go through), and the in-app alert log keeps
everything. Quiet hours (23:00 to 07:00 by default, in your home airport's time) apply to friends' flights only.
Landed, cancelled and diverted alerts ignore quiet hours. On iPhone and iPad, push needs the Home Screen app
(iOS / iPadOS 16.4 or later).

### Passport

The part I like most. Every flight you've taken, as a lifetime log that opens like a passport booklet.

<p align="center">
  <img src="docs/images/phone-passport-records-light.png" width="250" alt="Records page: longest flight, compass extremes, habits, punctuality">
  <img src="docs/images/phone-passport-top-light.png" width="250" alt="Top lists page: top aircraft and individual tail numbers flown more than once">
  <img src="docs/images/phone-passport-map-dark.png" width="250" alt="Every route flown on a dark globe, filterable by year">
</p>

- **Front page:** total distance (and how many times around the Earth, or how far to the Moon), flights, flight time,
  airports, countries, airlines and your longest flight.
- **Stamps:** one per country, grouped by year, with a "biggest year" tag.
- **Records:** longest and shortest flight, furthest from home, your biggest year; your northernmost, southernmost,
  easternmost and westernmost airports; busiest month, favourite day of the week, red-eyes; and how often your
  flights were on time.
- **Top lists:** most-flown routes, airports, airlines, aircraft types, and individual aircraft you've flown more
  than once.
- **Route map** of every flight on a globe, filterable by year.
- **Year card:** a shareable 1080 x 1350 image of one year.
- On a wide screen the booklet sits on the left and the map stays on the right.

### Where can I go

Pick up to three passports and Jetward tells you which countries you can enter without a visa, which need an eTA,
visa on arrival or eVisa, and which need a visa in advance. Where you hold more than one passport it uses the best
one for each country and tells you which it was.

<p align="center">
  <img src="docs/images/phone-where-list-light.png" width="180" alt="List view with a search box and filter chips for visa-free, eTA, visa on arrival, eVisa and visa required">
  <img src="docs/images/desktop-where-map-dark.png" width="624" alt="A globe with every country coloured by entry rule, and filter chips along the top with the number of countries in each">
</p>

- Map view with four colours (visa-free, easy visa, visa required, no entry), or a full-screen globe on wide screens.
- List view with search and filter chips. Tap a country for the length of stay allowed, the eTA fee and a link to
  the official source.
- Every entry carries the date of the data and a reminder that rules change. **Check the official source before you
  travel.**

> [!NOTE]
> The entry data is **not included in the repository**. You download it once with `pnpm ref:visa` (see
> [DATA-LICENSES.md](DATA-LICENSES.md) for why). Until you do, this screen shows a short "not installed" message and
> the rest of the app works as normal.

### Friends

- Invite friends to your instance with a single-use link that expires after 7 days.
- Friends see your flights from upcoming until 6 hours after landing. You can hide a single flight.
- Pick how much you hear about each friend's flights: nothing, only when they land, the basics, or everything. You can
  override that for one flight.
- **Share links** let you send one flight to someone who doesn't have the app. The page ends 24 hours after landing
  and never shows your seat, notes or booking reference.

### Your data

- **Import** a CSV of past flights. It reads Jetward's own format and the CSV export of one popular flight-tracking
  app (your own data; the Import screen names it, and this project is not affiliated with it). The preview runs on
  your device, duplicates are skipped, and each import can be undone as a batch. Limit: 1 MiB and 500 rows per file.
  Imported past flights don't use any API quota.
- **Export** all your travelled flights as a CSV (27 columns) whenever you want.
- A script, `scripts/backup-d1.sh`, backs up the whole database.

### Everything else

- A web app that installs to your Home Screen or Dock, with an offline flight list, an offline map outline and a queue
  for changes you make without a connection.
- Light and dark themes. Distances in km, miles or nautical miles; speed in km/h, knots or mph; altitude in metres or
  feet. Times in the airport's time zone, yours, or both.
- Sign-in with passkeys only (Face ID, Touch ID, a security key). There are no passwords to leak.

<details>
<summary>What's in Settings</summary>
<br>

<img src="docs/images/phone-settings-light.png" width="260" align="right" alt="The settings page on a phone, listing friends, share links, notifications, devices, display, map detail, units, passports, passkeys, your data, data sources and admin">

- **Friends:** your friends, invites, quiet hours and how much you hear about each friend's flights.
- **Share links:** the links you've made.
- **Notifications:** the three alert groups, switched on or off.
- **Devices:** the devices that get your pushes.
- **Display:** light, dark or match the device, and which time zone times show in.
- **Map detail:** which airport layers to draw (on this device only).
- **Units:** distance, speed and altitude.
- **Passports:** the passports you hold, plus your home airport (automatic, or pick one).
- **Passkeys:** add or remove the passkeys you sign in with.
- **Your data:** import and export.
- **Data sources:** every provider and licence the app uses, with links.
- **Admin** (owner only): pause polling, see your AeroDataBox unit budget and adsb.lol health, create invites, and
  look at devices, push subscriptions, recent polls and errors.

<br clear="right">
</details>

### What it doesn't do

- It's not a public service. Nobody can sign up on your instance without an invite from you.
- It doesn't book anything, and it isn't a trip planner.
- No App Store or Play Store app. It's a web app, and I haven't tested it in every browser.
- It tracks flights through the free tier of a third-party provider, so coverage and accuracy are whatever they are.
  Some flights have no gate information, some have no live position, some are late by minutes in the data.

## Free for small-scale personal use

Jetward runs on free tiers: Cloudflare Workers Free (Workers, D1 database, one cron trigger), the free AeroDataBox plan
and a free adsb.lol key. That makes it free **for small-scale personal use**. It's not free without limits:

- **You bring your own keys.** Every instance needs its own AeroDataBox key (through RapidAPI) and its own adsb.lol
  key. Don't share yours, and don't run a public instance on them.
- **AeroDataBox's free plan is non-commercial** and gives 400 units a month. That works out at roughly **14 tracked
  flights a month for the whole instance**. Past flights you import cost nothing. More than that needs a paid plan.
- **You need the adsb.lol key in practice.** Without one, adsb.lol allows 500 requests a day per IP address, and a
  Worker's outgoing addresses are probably shared with other Workers (my inference; Cloudflare doesn't say). The key is
  requested by hand with a short explanation of how you respect the data's licence (ODbL). The setup guide has text
  you can adapt.
- **On iPhone and iPad, notifications need the Home Screen app** (iOS / iPadOS 16.4 or later).
- **Free-tier quotas apply.** When a daily Cloudflare limit runs out, the app (or the part that needs it) stops until
  the limit resets at 00:00 UTC. The guide lists every limit and what happens.

### Satellite imagery

The satellite map style uses EOX Sentinel-2 cloudless imagery, which is licensed **for non-commercial use only**
(CC BY-NC-SA 4.0). It is off by default. To turn it on, set `SATELLITE_IMAGERY` to `on` in your Worker config. The
guide has the details and the credit text you have to show.

## Quick start

> [!TIP]
> **Just want to look around?** Run it locally with demo data: no account and no keys, a fake flight provider and
> the made-up person from the screenshots. See [CONTRIBUTING.md](.github/CONTRIBUTING.md#try-it-locally-with-demo-data).

You need a Cloudflare account, Node 24, git and the two keys above. The full walk-through, with the config file to
create and what each step prints, is **[docs/self-hosting.md](docs/self-hosting.md)**. In short:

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

Secrets go in after the first deploy because `wrangler secret put` needs the Worker to exist. Each one takes effect
straight away. The last command prints a one-time link that creates your account.

Optional: `pnpm ref:visa` for the visa data, and `SATELLITE_IMAGERY` for satellite.

**Rather not type it all yourself?** Give an AI coding agent the prompt in
[docs/setup-with-an-agent.md](docs/setup-with-an-agent.md) and it runs the commands with you. You still create the
accounts and handle the keys yourself.

## How it's built

| Part | Built with |
|---|---|
| **Backend** | A Cloudflare Worker (TypeScript, Hono) with a D1 (SQLite) database and a cron trigger that polls flights and sends pushes |
| **Frontend** | A Preact web app built with Vite, installable as a PWA, with a service worker for offline use |
| **Maps** | MapLibre GL JS with OpenFreeMap vector tiles, optional satellite imagery, and my own layers for airports, routes and live aircraft |
| **Sign-in and push** | WebAuthn passkeys; Web Push with VAPID keys |
| **Data** | AeroDataBox for schedules and status, adsb.lol for live positions, bundled airport, runway, navaid and airline data |
| **Repo** | A pnpm monorepo with shared code in `packages/core` and the push sender in `packages/push`; Vitest for tests, Biome for linting |

More in [docs/architecture.md](docs/architecture.md).

## Disclaimer

This is a hobby project, provided as is. The [MIT licence](LICENSE) says that, and this is the same thing in plain
English. If anything here and the licence disagree, the licence wins.

- **No warranty.** It may be wrong, broken or unavailable. I don't promise it works or that it will keep working.
- **I'm not liable for your use of it.** That includes anything other people do with the code, with their own copy, or
  with a copy they got from you. If you run it, share it or change it, what you do with it is on you.
- **Back up your data.** You host your own database. If it's lost, corrupted, deleted or leaked, that's your problem
  and I'm not responsible. Use `scripts/backup-d1.sh` and use it regularly.
- **Don't depend on it to catch a flight.** Times, gates, delays and alerts can be wrong, late or missing. Check the
  airline, the airport boards and your booking. I'm not responsible for missed flights, missed connections, trips,
  money or anything else that follows from relying on it.
- **Visa and entry information can be wrong or out of date.** It comes from a third-party dataset. Always check the
  official government source before you travel.
- **You are responsible for your accounts and keys.** You agree to the terms of AeroDataBox, RapidAPI, adsb.lol,
  Cloudflare and any other service you connect. If a provider limits or bans your account, or you go over a quota and get
  a bill, that's between you and them. Keep your keys secret.
- **You are responsible for your instance's security.** Keep it updated, and don't run it for people you don't know.
- **Other people's data.** If you invite friends or share flights, you're responsible for what you collect and how you
  handle it, including whatever privacy rules apply to you.

Some countries don't allow every limit of liability, and I can't override that. This section isn't legal advice
either.

## Contributing and support

Issues and small pull requests are welcome ([CONTRIBUTING.md](.github/CONTRIBUTING.md)). I do this in my spare time,
so replies can be slow, and sometimes the answer will be "no, I'd like to keep this small". I can't help with setting
up your own Cloudflare account, but the guide and the agent prompt should get you most of the way.

The [code of conduct](.github/CODE_OF_CONDUCT.md) is short. Security problems: see [SECURITY.md](.github/SECURITY.md).

Jetward is inspired by commercial flight-tracker apps and isn't affiliated with any of them. If you want to chip in
anyway, there's a Sponsor button on the repository. It's voluntary and nothing is unlocked by donating.

## Licence and credits

The code is MIT licensed ([LICENSE](LICENSE)). Some bundled data files keep their own licences and are **not** MIT:
see [DATA-LICENSES.md](DATA-LICENSES.md).

Jetward is built on data and services run by other people. [ATTRIBUTIONS.md](ATTRIBUTIONS.md) lists each one with its
terms, and the app shows the same credits under Settings, Data sources.

<details>
<summary>Credits in short</summary>
<br>

Flight data from AeroDataBox (via RapidAPI); aircraft positions from adsb.lol (ODbL) and, optionally, the OpenSky
Network; map tiles from OpenFreeMap with the OpenMapTiles schema and a copy of the Positron style (OpenMapTiles and
MapTiler, derived from CARTO), map data © OpenStreetMap contributors (ODbL); terrain from Terrain Tiles (Mapzen / AWS
Open Data); optional satellite imagery from EOX Sentinel-2 cloudless (CC BY-NC-SA 4.0, non-commercial) and NASA GIBS;
the map drawn with MapLibre GL JS; outline maps from Natural Earth; airports from OurAirports, time zones from
mwgg/Airports, airlines from OpenFlights (ODbL); entry rules, when installed, from visafreely.com via
honru09/visa-requirements-dataset; icons from Lucide; hosting on Cloudflare.

</details>
