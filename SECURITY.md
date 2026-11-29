# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

- Use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose
  **Report a vulnerability** (a private security advisory), or
- email **contact@jaya.be** with "Jetward security" in the subject.

Tell us what you found, how to reproduce it and what you think the impact is. Do not include real keys, cookies or other
people's data. This is a hobby project: we will try to answer within a week and fix real problems as time allows, but
we cannot promise a deadline or a bounty.

## What is in scope

The code in this repository: the Worker (API, sign-in with passkeys, invites, share links, push), the web app and the
scripts. Each person who self-hosts runs their own instance, so a problem in *your* deployment (leaked keys, a public
D1 database, an old version) is yours to fix; we can only fix the code.

## Good practice for your own deployment

- Keep API keys, the VAPID private key and `SHARE_LINK_SECRET` in Worker secrets (`wrangler secret put`), never in the
  repository or in `wrangler.jsonc`. Keep your real config in a private repository or a gitignored file.
- Deploy tagged releases and update when a fix is published.
