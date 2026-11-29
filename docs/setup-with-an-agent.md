# Set up Jetward with an AI coding agent

If you use an AI coding agent that can run commands on your computer (for example Claude Code, Codex, OpenCode or
Cursor's agent), it can walk you through [the self-hosting guide](self-hosting.md) and run most of the commands for
you. Copy the prompt below into the agent, started in an empty folder or in your clone of this repository.

**What you still do yourself:** create the accounts (Cloudflare, RapidAPI, adsb.lol), sign in to Cloudflare in the
browser, paste your API keys where the agent asks you to (in your terminal, not in the chat), choose the app's final
address, and create your passkey on your phone. The agent works in your Cloudflare account, so read what it proposes
before you approve it. You are responsible for your instance; see the guide's opening section.

The guide is the source of truth. If the prompt and the guide disagree, follow the guide.

## The prompt

````text
Help me deploy my own instance of Jetward, a self-hosted flight tracker that runs on Cloudflare Workers + D1
(free plan). The repository is https://github.com/jayaelliot/jetward (if I already cloned it or a fork, use that).

Source of truth: docs/self-hosting.md in the repository. Read it fully before you do anything, then follow it
section by section, in order, from "What you need" to "Notifications". Do not improvise steps that are not in the
guide; if something in the guide fails or seems wrong, stop and tell me.

How to work with me:
1. Start by checking what I have: node --version (24 expected; see .nvmrc), git, and whether pnpm works through
   corepack. Tell me what is missing and how to install it; do not install system software without asking.
2. Before each command that writes to my Cloudflare account (d1 create, migrations --remote, deploy, secret put),
   show me the command and wait for my OK. Read-only commands (whoami, d1 list, --dry-run) you may just run.
3. Things only I can do, so ask me and wait: create a Cloudflare account, run `pnpm exec wrangler login` (it opens
   a browser), sign up for the AeroDataBox Basic plan on RapidAPI, request the free adsb.lol key at
   https://www.adsb.lol/request (approval is manual; the guide has a text I can adapt), and create the passkey.
4. Secrets: never ask me to paste an API key into this chat, and never print, log, echo or write a secret to a file.
   For RAPIDAPI_KEY and ADSBLOL_API_KEY, give me the exact `wrangler secret put ...` command and let me run it in my
   own terminal, where it asks for the value without showing it. Secrets you generate yourself (the VAPID private
   key, SHARE_LINK_SECRET) must go straight into `wrangler secret put` through a pipe or a file you delete at once,
   without being shown. The VAPID PUBLIC key is not secret: it goes in the config.
5. Never commit or push apps/worker/wrangler.production.jsonc (it is gitignored; keep it that way), .dev.vars, or
   any key. Do not change the application code; this is a deployment, not a code change.
6. If I already have a Worker or a D1 database with the same name, stop and ask me for another name. Never deploy
   over, migrate or delete something that existed before you started.

Known details from a test run of the guide:
- `wrangler d1 create` may ask "Would you like Wrangler to add it on your behalf?". Answer no: the id goes into
  wrangler.production.jsonc, not into the committed template wrangler.jsonc.
- The very first deploy of a new Worker can fail once without a clear message. Run the same command again.
- APP_ORIGIN must be the final address (https, no trailing slash) BEFORE the owner account is created: passkeys are
  tied to that hostname. Ask me whether I want the free `*.workers.dev` address or a custom domain, and confirm it with me.
- The app starts without secrets; secrets go in after the first deploy (each `secret put` deploys at once).

Optional parts: ask me before doing any of them, and explain the licence each time.
- Entry-rules data (`pnpm ref:visa` before building): third-party data, indicative only.
- Satellite imagery (SATELLITE_IMAGERY "on"): only for non-commercial use (CC BY-NC-SA 4.0).
- OpenSky: off by default; its terms are for research and non-commercial use.

When it is deployed, check it: the app's address returns 200 and shows the sign-in screen, and /api/me returns 401
when signed out. Then run the owner-invite step from the guide and give me the one-time link to open on my phone.
Afterwards, walk me through installing the app (Home Screen on iPhone, Add to Dock on Mac) and turning on
notifications, and tell me how to make the monthly backup (scripts/backup-d1.sh).

Finish with a short summary: the app's address, the Worker and database names, which secrets are set and which are
still missing, and anything that did not work.
````

## After setup

For updates, backups, quotas and troubleshooting, see the matching sections of [the guide](self-hosting.md). You can
ask the same agent to run an update for you: point it at the guide's **Updating** section and keep the same rules
(show write commands first, never print secrets).
