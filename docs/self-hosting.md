# Self-hosting Jetward

This guide takes you from nothing to your own Jetward instance on Cloudflare's free plan, for you and a few
people you invite. Plan on about an hour, most of it waiting for the adsb.lol key.

Jetward has no hosted service and no support promise. You run your own copy, with your own accounts and keys, and
you are responsible for it. Every deployment uses its own keys: never share yours, and never run a public instance
on them.

Commands are run from the repository root unless a block starts with `cd apps/worker`. Lines starting with `#` are
comments. On 2026-11-29 the steps from **Create the database** to **Backups** were run end to end on a throwaway
Worker, from a fresh clone, with the free plan (without the AeroDataBox and adsb.lol keys). Anything still marked
**NOT VERIFIED** was not part of that run (it needs a phone, a first-time sign-in or a later release).

Using an AI coding agent? [setup-with-an-agent.md](setup-with-an-agent.md) has a prompt that makes it follow this
guide step by step, asking before anything that writes to your account.

Contents

1. [What you need](#what-you-need)
2. [Get the code](#get-the-code)
3. [Sign in to Cloudflare](#sign-in-to-cloudflare)
4. [Create the database](#create-the-database)
5. [Write your deployment config](#write-your-deployment-config)
6. [Build and deploy](#build-and-deploy)
7. [Secrets](#secrets)
8. [Entry-rules data (optional)](#entry-rules-data-optional)
9. [Satellite imagery (optional, non-commercial)](#satellite-imagery-optional-non-commercial)
10. [Create the first account](#create-the-first-account)
11. [Install the app on iPhone and Mac](#install-the-app-on-iphone-and-mac)
12. [Notifications](#notifications)
13. [Backups](#backups)
14. [Updating](#updating)
15. [Quotas and what happens when they run out](#quotas-and-what-happens-when-they-run-out)
16. [Troubleshooting](#troubleshooting)

## What you need

- **A Cloudflare account** (free): https://dash.cloudflare.com/sign-up . Jetward runs on Workers, D1 and one Cron
  Trigger, all on the Workers Free plan.
- **Node.js 24** (the version in `.nvmrc`; it is an LTS line: https://nodejs.org/en/about/previous-releases ).
  `package.json` allows Node 22 and up, but the helper scripts written in TypeScript rely on Node's built-in type
  stripping, and only Node 24 was tested. Running on Node 22: NOT VERIFIED.
- **pnpm**, the version pinned in `package.json` (`packageManager`). Corepack, which ships with Node, installs that
  exact version for you.
- **git**.
- **An AeroDataBox key** through RapidAPI (free Basic plan). See [AeroDataBox key](#aerodatabox-key).
- **A free adsb.lol API key.** Request it first: approval is manual. See [adsb.lol API key](#adsblol-api-key).
- For notifications on iPhone or iPad: **iOS / iPadOS 16.4 or later**, and the app added to the Home Screen
  (https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/).

Wrangler, Cloudflare's command-line tool, is installed with the project's dependencies (pinned in
`apps/worker/package.json`), so you do not install it separately.

## Get the code

Clone the repository (or your fork of it; GitHub's **Code** button gives the URL), then:

```sh
cd jetward        # the folder git just created (your fork's name, if you renamed it)
corepack enable
pnpm install --frozen-lockfile
```

If `corepack enable` fails with a permissions error, run it with `sudo` once, or install pnpm another way
(https://pnpm.io/installation) and make sure `pnpm --version` matches `packageManager` in `package.json`.

Optional, to see the app before you deploy anything: [CONTRIBUTING.md](../.github/CONTRIBUTING.md#try-it-locally-with-demo-data)
shows how to run it locally with fictional demo data.

## Sign in to Cloudflare

**NOT VERIFIED** for a first-time sign-in (opens a browser; the test install used an account that was already signed in):

```sh
cd apps/worker
pnpm exec wrangler login
pnpm exec wrangler whoami
```

`whoami` should print your account name. If you have more than one Cloudflare account, wrangler asks which one to
use on the first command that needs it.

## Create the database

Creates a real database in your account:

```sh
cd apps/worker
pnpm exec wrangler d1 create jetward-db
```

It prints a block with a `database_id` (a UUID). Copy that id: it goes into the config in the next step. If wrangler
asks **"Would you like Wrangler to add it on your behalf?"**, answer **no**: that would edit the committed template,
not your own config.
The database name `jetward-db` is only a label; any name works if you use the same one below.

## Write your deployment config

The committed `apps/worker/wrangler.jsonc` is a template with placeholders and is used for local development. Your
real values go in `apps/worker/wrangler.production.jsonc`, which `.gitignore` keeps out of git. Create it:

```sh
cd apps/worker
cat > wrangler.production.jsonc <<'EOF'
// Your deployment's real config. Gitignored: never commit it.
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "jetward",
  "main": "src/index.ts",
  "compatibility_date": "2026-11-01",
  "send_metrics": false,
  "minify": true,
  "observability": { "enabled": true },
  "assets": {
    "directory": "../web/dist",
    "binding": "ASSETS",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*", "/s/*"]
  },
  "env": {
    "production": {
      "name": "jetward",
      "vars": {
        "ENVIRONMENT": "production",
        "APP_ORIGIN": "https://jetward.YOUR-SUBDOMAIN.workers.dev",
        "VAPID_PUBLIC_KEY": "PASTE_YOUR_VAPID_PUBLIC_KEY",
        "SATELLITE_IMAGERY": "off"
      },
      "d1_databases": [
        {
          "binding": "DB",
          "database_name": "jetward-db",
          "database_id": "PASTE_YOUR_DATABASE_ID",
          "migrations_dir": "migrations"
        }
      ],
      "triggers": { "crons": ["* * * * *"] }
    }
  }
}
EOF
```

Then open the file in an editor and fill in:

- `database_id`: the id from the previous step.
- `VAPID_PUBLIC_KEY`: run `pnpm vapid:keys` from the repository root now and put the public value here. Keep that
  terminal open: the private value goes in as a secret in [Web push keys](#web-push-keys), after the first deploy.
- `APP_ORIGIN`: leave it for now; [Build and deploy](#build-and-deploy) tells you the value. Read
  [why it matters](#app_origin-must-be-final-before-anyone-signs-up) first.

Everything sits under `env.production` because wrangler does not copy bindings, variables or cron triggers from the
top level into an environment. The scripts in this repository (`deploy:production`, `scripts/backup-d1.sh`,
`owner-invite.mjs`) expect exactly this file name and the `production` environment. To check the file without
deploying anything (after `pnpm build`, see below):

```sh
cd apps/worker
pnpm exec wrangler deploy --dry-run --config wrangler.production.jsonc --env production
```

It lists the bindings: `env.DB`, `env.ASSETS` and the four variables.

### APP_ORIGIN must be final before anyone signs up

Jetward signs people in with passkeys only (no passwords). A passkey is bound to the **hostname** of `APP_ORIGIN`
(the WebAuthn "relying party ID"). If you change the hostname later, every passkey already created stops working
and nobody can sign in, including you. The API also refuses changes from any other origin (`bad_origin`).

So decide the final address before you create the first account: either the `*.workers.dev` address Cloudflare gives
the Worker, or a custom domain you attach to it. Write it exactly, with `https://` and no trailing slash, for
example `https://jetward.example.workers.dev`.

## Build and deploy

Apply the database schema, build the web app, deploy. Do this **before** setting secrets: `wrangler secret put`
works on a Worker that already exists. The app starts without secrets; flight lookups, notifications and share links
start working once you finish [Secrets](#secrets). Each `wrangler secret put` deploys a new version with the secret
at once, so no extra deploy is needed after it
(https://developers.cloudflare.com/workers/configuration/secrets/, read 2026-11-29).

These write to your account:

```sh
cd apps/worker
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc --env production
cd ../..
pnpm build
pnpm --filter @jetward/worker deploy:production
```

The deploy prints the Worker's address, for example `https://jetward.your-subdomain.workers.dev`. (The first time,
wrangler may ask you to pick your account's subdomain on `*.workers.dev`.)

Now set `APP_ORIGIN` in `wrangler.production.jsonc` to that exact address (or to your custom domain, if you attach
one in the Cloudflare dashboard), and deploy again:

```sh
pnpm --filter @jetward/worker deploy:production
```

Open the address in a browser: you should see the sign-in screen. Nobody can sign up yet; that needs an invite.

To watch the Worker's logs live (useful for the first day):

```sh
cd apps/worker
pnpm exec wrangler tail --config wrangler.production.jsonc --env production
```

## Secrets

Secrets are stored in Cloudflare, encrypted, and never in a file. Set each one with `wrangler secret put`; it asks
for the value and does not echo it. `VAPID_PRIVATE_KEY` and `SHARE_LINK_SECRET` were set this way on the test install; the provider keys and OpenSky were not.

| Secret | Needed? | What happens without it |
|---|---|---|
| `RAPIDAPI_KEY` | Yes | No flight status at all |
| `ADSBLOL_API_KEY` | Yes (see below) | 500 requests a day per IP address; a warning in the logs |
| `VAPID_PRIVATE_KEY` | For notifications | No push notifications |
| `SHARE_LINK_SECRET` | For share links and friend invites | Share links show "ended"; friend invites are off |
| `OPENSKY_CLIENT_ID`, `OPENSKY_CLIENT_SECRET` | No, off by default | The after-landing path uses adsb.lol only |

### AeroDataBox key

Flight status, times, gates and aircraft come from AeroDataBox through RapidAPI.

1. Create a RapidAPI account and subscribe to the AeroDataBox API on its **Basic** (free) plan:
   https://rapidapi.com/aedbx-aedbx/api/aerodatabox . (That page could not be read automatically when this guide was
   written, so the button names there are UNVERIFIED; the plan facts below come from AeroDataBox's own pricing page.)
2. Copy your RapidAPI key (the `X-RapidAPI-Key` value).

The free Basic plan gives **400 units a month**, at most 1 request a second and 1,000 an hour; **commercial use is
not allowed** and **attribution is required** (https://aerodatabox.com/pricing/). Jetward shows the required credit
("Flight data: AeroDataBox") on every flight page and under Settings, Data sources. Read the terms
(https://aerodatabox.com/terms/): you may not pass the data or your key on to others, and you should not commit API
responses to git. See [Quotas](#quotas-and-what-happens-when-they-run-out) for what 400 units buy.

```sh
cd apps/worker
pnpm exec wrangler secret put RAPIDAPI_KEY --config wrangler.production.jsonc --env production
```

### adsb.lol API key

Aircraft positions (take-off and landing alerts, the live position on the map, the flown path) come from adsb.lol's
official API, `api.adsb.lol`. Its data is under the Open Database License (ODbL 1.0).

Without a key adsb.lol allows **500 requests a day per IP address**; with a free key you get **1,000 a day**
(https://www.adsb.lol/docs/open-data/api). A Worker's outgoing addresses are probably shared with other Workers, so
the keyless allowance could be used up by someone else (my inference: UNVERIFIED, Cloudflare does not document it).
Treat the key as required.

1. Open https://www.adsb.lol/request and fill in the form. It asks for an e-mail address, what you will use the key
   for, and **how you comply with the ODbL 1.0**; that explanation is reviewed before a key is issued.
2. Verify your e-mail within 24 hours, or the request is not processed. The page states no approval time.

A text you can adapt for the two questions (it is accurate for an unmodified Jetward instance; change it if your
use differs):

> **What will you use it for?** A self-hosted, non-commercial flight tracker (Jetward) for me and a few invited
> friends. The server looks up the aircraft of flights we are booked on, well under 1,000 requests a day,
> and fetches each flight's trace once after landing.
>
> **How are you complying with the ODbL 1.0?** The data is shown only to the signed-in users of my instance, with
> the credit "adsb.lol data is licensed under ODbL 1.0" and a link to the licence on the app's Data sources page and
> on the live map. We do not publish, sell or redistribute the data or any database built from it. If we ever
> publish a derived database, it will be offered under the ODbL with the same credit.

When the key arrives:

```sh
cd apps/worker
pnpm exec wrangler secret put ADSBLOL_API_KEY --config wrangler.production.jsonc --env production
```

Jetward sends it as the `x-api-key` header. Until it is set, the Worker logs a warning that points here.

### Web push keys

Notifications use web push with a VAPID key pair, made by `pnpm vapid:keys` (the same code the Worker uses) when you
[wrote the config](#write-your-deployment-config). The `VAPID_PUBLIC_KEY` value is already in
`wrangler.production.jsonc`. Store the private one as a secret, pasting the `VAPID_PRIVATE_KEY` value when asked, and
do not keep it anywhere else:

```sh
cd apps/worker
pnpm exec wrangler secret put VAPID_PRIVATE_KEY --config wrangler.production.jsonc --env production
```

If you lost the private value, run `pnpm vapid:keys` again, put the new public value in the config, deploy again
and then store the new private value. If you change the pair later, every device has to turn notifications on again.

### Share-link secret

Share links (`/s/...`) and friend invites are signed with this secret. Any long random string works; this creates
one and stores it without showing it:

```sh
cd apps/worker
openssl rand -base64 32 | pnpm exec wrangler secret put SHARE_LINK_SECRET --config wrangler.production.jsonc --env production
```

Changing it later ends every share link and open friend invite already given out.

### OpenSky (optional, off by default)

With an OpenSky Network API client, the Worker fetches each flight's full path from OpenSky once after landing and
fills gaps in its own adsb.lol samples. It is **off by default**. OpenSky offers its API for **research and
non-commercial use** (https://openskynetwork.github.io/opensky-api/); their terms page
(https://opensky-network.org/about/terms-of-use) could not be read when this guide was written, so whether a
personal tracker qualifies is UNVERIFIED. Read it before you turn this on. To turn it on, create an API client in
your OpenSky account and set both values:

```sh
cd apps/worker
pnpm exec wrangler secret put OPENSKY_CLIENT_ID --config wrangler.production.jsonc --env production
pnpm exec wrangler secret put OPENSKY_CLIENT_SECRET --config wrangler.production.jsonc --env production
```

## Entry-rules data (optional)

The "Where can I go" screens show which countries a passport lets you enter. The table behind them is **not part of
this repository**: its upstream rights are unclear, so each deployment downloads its own copy. Without it the app
works normally and those screens say "Entry rules aren't installed on this server".

To install it, run this before every build you deploy (the file is gitignored, so a fresh clone does not have it):

```sh
pnpm ref:visa
```

It downloads the table from https://github.com/honru09/visa-requirements-dataset (data by visafreely.com:
verification layer CC BY 4.0, seed rows MIT), writes `apps/web/public/ref/visa-matrix.json`, and then prints a
cross-check against https://github.com/visualpharm/visa-free-dataset (only printed; nothing is changed). The
dataset's own upstream (Passport Index) has terms that could not be read: UNVERIFIED. Keep the credit that the
Data sources screen shows. Entry rules change; the data is indicative only. `pnpm ref:visa --help` lists the exact
URLs it downloads. Run it again monthly and before trips for fresher data, then build and deploy.

## Satellite imagery (optional, non-commercial)

The map has a Satellite style that shows EOX Sentinel-2 cloudless imagery close up and NASA's Blue Marble for the
whole globe. **It is off by default** because the EOX imagery is licensed **CC BY-NC-SA 4.0: non-commercial use
only** (https://cloudless.eox.at/license-non-commercial). Turn it on only if your use is non-commercial.

To turn it on, change one line in `apps/worker/wrangler.production.jsonc` and deploy again:

```jsonc
        "SATELLITE_IMAGERY": "on"
```

The app then shows the credit EOX requires, on the map and under Settings, Data sources:
"EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2025)",
licensed under CC BY-NC-SA 4.0, together with NASA's: "We acknowledge the use of imagery provided by services from
NASA's Global Imagery Browse Services (GIBS)." See [ATTRIBUTIONS.md](../ATTRIBUTIONS.md).

## Create the first account

The first account is the owner (admin). Create its one-time invite; this only works while the database has no users.

This writes the invite to your remote database:

```sh
cd apps/worker
node scripts/owner-invite.mjs production https://jetward.YOUR-SUBDOMAIN.workers.dev
```

Use your real `APP_ORIGIN` as the second argument. It prints a link `.../invite/<token>`, valid once, for 7 days.
Open it on the device you will use most, pick a name and create a passkey. Only a hash of the token is stored, so
if you lose the link, run the script again (it works as long as no user exists).

Everyone else joins through an invite you make in the app: **Settings, Admin, Invites**. Friends who already have an account
on your instance connect through **Settings, Friends, Invite a friend**.

## Install the app on iPhone and Mac

Jetward is a web app you install from the browser. **NOT VERIFIED** on a device while writing this guide; menu names
can differ between system versions.

- **iPhone / iPad:** open your address in Safari, tap **Share**, then **Add to Home Screen**. Open Jetward from the
  Home Screen icon from then on: notifications only work there.
- **Mac:** in Safari, **File, Add to Dock**; in Chrome, the install icon in the address bar.
- **Android and other desktops:** use the browser's **Install app** option.

## Notifications

In the app, open **Settings, Notifications** and turn notifications on; the system asks for permission. On iPhone and iPad
this only works in the Home Screen app, on iOS / iPadOS 16.4 or later
(https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/). Each device turns notifications on
separately. If nothing arrives, see [Troubleshooting](#troubleshooting).

## Backups

D1 keeps a point-in-time history: on the Workers Free plan you can restore the database to any minute in the last
7 days (https://developers.cloudflare.com/d1/reference/time-travel/). For a copy that lasts longer, export the
database to a file on your computer once a month.

Reads your remote database:

```sh
scripts/backup-d1.sh
```

It writes `~/jetward-backups/jetward-YYYY-MM.sql` (set `BACKUP_DIR` to change the folder) and refuses to
overwrite an existing file. The file contains everyone's flights and account data: keep it private. To restore into
an empty database, see `wrangler d1 execute --file` in Cloudflare's docs
(https://developers.cloudflare.com/d1/best-practices/import-export-data/).

## Updating

```sh
git pull
pnpm install --frozen-lockfile
pnpm ref:visa
```

(`pnpm ref:visa` only if you use entry rules.) Then apply any new migrations before deploying the new code.
**NOT VERIFIED** (no release has needed it yet; writes to your account):

```sh
cd apps/worker
pnpm exec wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc --env production
cd ../..
pnpm build
pnpm --filter @jetward/worker deploy:production
```

Your `wrangler.production.jsonc` and your secrets are not touched by an update. If a release changes the config
template (`apps/worker/wrangler.jsonc`), its notes say what to copy into your file.

## Quotas and what happens when they run out

The numbers below were read from the providers' pages on 2026-11-29. They change: check the linked pages.

| Limit | Free allowance | What Jetward uses | When it runs out |
|---|---|---|---|
| Workers requests | 100,000 a day ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | App use plus one cron run a minute (1,440 a day) | Cloudflare answers with error 1027 until 00:00 UTC |
| Workers CPU time | 10 ms per invocation ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | Kept small on purpose | That invocation is stopped with an error; the Workers Paid plan raises the limit |
| Cron Triggers | 5 per account ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | 1 | n/a |
| Subrequests | 50 per invocation ([limits](https://developers.cloudflare.com/workers/platform/limits/)) | Each cron run budgets its outgoing calls | Further calls wait for the next run |
| D1 | 5 million rows read and 100,000 written a day; 500 MB per database, 5 GB per account ([pricing](https://developers.cloudflare.com/d1/platform/pricing/), [limits](https://developers.cloudflare.com/d1/platform/limits/)) | Far below this for a few people | Queries fail until the daily reset |
| Workers Logs | 200,000 events a day, kept 3 days ([Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)) | A few lines per cron run | The app does not depend on logs; see Cloudflare's page for what happens to them |
| AeroDataBox Basic | 400 units a month ([pricing](https://aerodatabox.com/pricing/)) | About 28 units per tracked flight | See below |
| adsb.lol with key | 1,000 requests a day ([API](https://www.adsb.lol/docs/open-data/api)) | Lookups around take-off and landing, the live map, one trace per flight | `429` until 00:00 UTC; the live map pauses itself at 700 lookups a day |

**AeroDataBox is the tight one.** By the app's own schedule (`apps/worker/src/poll/schedule.ts`), a tracked flight
costs about 28 units (the add lookup, checks at 24, 6 and 3 hours before departure, every 20 minutes in the last two
hours, two after arrival, and the inbound aircraft). So 400 units cover **roughly 14 tracked flights a month for the
whole instance**. A flight several people follow is polled once. Past flights you import or add by hand cost
nothing. The app counts units per calendar month (UTC): at 90 % it polls less often, at 100 % it stops polling
except for flights leaving within 3 hours, and it never makes a call that would go over the limit. The owner gets a
notice at 80 %, and **Settings, Admin** shows the meter. If you move to a paid AeroDataBox plan, set the new monthly limit on
the Admin page.

## Troubleshooting

1. **"bad_origin", or creating a passkey fails.** `APP_ORIGIN` does not match the address in the browser exactly
   (scheme, hostname, no trailing slash). Fix it in `wrangler.production.jsonc` and deploy again. If passkeys already
   exist for the old hostname, switch back to it: they cannot be moved.
2. **The invite link says the invite is invalid or used.** Owner invites are single use and last 7 days, and the
   script only creates one while the database has no users. Run it again; for later accounts use Settings, Admin, Invites.
3. **The very first deploy of a new Worker fails** with no clear message. Run the same deploy command again; on the
   test install for this guide the second try worked.
4. **Deploy or migrations fail with a database error.** `database_id` is still the placeholder, or the database name
   in the config does not match. `pnpm exec wrangler d1 list` (from `apps/worker`) shows your databases.
5. **Flights never update.** `RAPIDAPI_KEY` is missing or wrong, the RapidAPI account is not subscribed to the
   AeroDataBox Basic plan, or the month's units are used up (Admin shows the meter). `wrangler tail` shows the error.
6. **No take-off or landing alerts, no live position.** `ADSBLOL_API_KEY` is missing (the logs say so and link to
   [adsb.lol API key](#adsblol-api-key)) or the day's quota is used up (`429`). Alerts from AeroDataBox still arrive.
7. **No notifications on iPhone.** The app must be opened from the Home Screen icon (not a Safari tab), on iOS 16.4
   or later, with notifications turned on in Settings, Notifications. Check that `VAPID_PUBLIC_KEY` and the
   `VAPID_PRIVATE_KEY` secret are from the same pair; after changing them, turn notifications off and on again.
8. **"Entry rules aren't installed on this server".** Run `pnpm ref:visa`, then `pnpm build` and deploy. The data is
   not in git, so this is needed after every fresh clone.
9. **Share links show "ended", friend invites are unavailable.** `SHARE_LINK_SECRET` is not set, or it was changed
   (which ends all existing links).

Also useful: Cloudflare error **1027** means the day's Workers requests are used up; it clears at 00:00 UTC. The
map draws a simple outline map when the tile server cannot be reached; that is expected offline.

Found a bug in the code (not in your deployment)? See [CONTRIBUTING.md](../.github/CONTRIBUTING.md). Security problems:
[SECURITY.md](../.github/SECURITY.md).
