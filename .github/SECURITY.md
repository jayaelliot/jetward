# Security policy

## Reporting a vulnerability

Please don't open a public issue for a security problem.

- Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose
  **Report a vulnerability**, or
- email **contact@jaya.be** with "Jetward security" in the subject.

Say what you found, how to reproduce it and what you think the impact is. Don't include real keys, cookies or other
people's data. This is a hobby project run by one person. I'll try to answer within a week and fix real problems as
time allows, but I can't promise a deadline, and there is no bounty.

## What is in scope

The code in this repository: the Worker (API, passkey sign-in, invites, share links, push), the web app and the
scripts. Everyone who deploys Jetward runs their own instance. A problem in your deployment (leaked keys, a public D1
database, an old version) is yours to fix. I can only fix the code.

## Good practice for your own deployment

- Keep API keys, the VAPID private key and `SHARE_LINK_SECRET` in Worker secrets (`wrangler secret put`). Never put
  them in the repository or in `wrangler.jsonc`. Keep your real config in a private repository or a gitignored file.
- Deploy tagged releases and update when a fix is published.
- Back up your D1 database (`scripts/backup-d1.sh`). See the [disclaimer in the README](../README.md#disclaimer).
