# 0012: CI: GitHub Actions, no deploy
Status: Accepted

## Decision
A GitHub Actions workflow runs install, `biome check`, `tsc --noEmit` and tests on pushes and PRs. **CI never deploys and holds no Cloudflare token**; the maintainer runs `wrangler deploy` from their own machine. The checks use only a few minutes per run, well inside the free allowance.

## Consequences
A leaked CI secret can't touch production. Deploys are manual and deliberate.

## Alternatives
Cloudflare Workers Builds (3,000 free minutes, 1 build at a time); no CI.
