# 0013: Secrets and environments
Status: Accepted

## Decision
`apps/worker/wrangler.jsonc` is the committed template: placeholders only (`REPLACE_WITH_*`). A deployment keeps its real values in a gitignored `apps/worker/wrangler.production.jsonc` with `env.staging` and `env.production`, each with **its own D1 database** and cron trigger. Wrangler bindings, vars and secrets are not inherited between environments, so each is declared per environment. Local development uses `wrangler dev` with a local D1.

Secrets (VAPID private key, RapidAPI key) are **Worker secrets** per environment (`wrangler secret put --env <name>`). Locally they come from `apps/worker/.dev.vars` (gitignored) with a committed `.dev.vars.example` of placeholders. The VAPID public key is not secret and lives in config. Sessions live in D1, so there is no signing secret. The repo never contains a real value.

## Consequences
Staging can't damage production data. `wrangler deploy --dry-run --config wrangler.production.jsonc --env staging|production` shows each environment with its own D1 binding and variables. Migrations are named `NNNN_name.sql`, applied with `wrangler d1 migrations apply DB` (add `--local` for the local database). The committed config holds placeholder `database_id` values.
