# 0010: Testing: Vitest + Cloudflare Vitest plugin
Status: Accepted

## Decision
- `packages/core` (and `packages/push`): **plain Vitest 5.1** in Node, fixture-driven.
- Worker and D1 tests: **`@cloudflare/vitest-plugin`** (peer range `^4.1.0 || ^5.0.0`; it replaced `@cloudflare/vitest-pool-workers`).
- **No Playwright**: its WebKit is not real Safari, can't install a PWA or receive APNs push. Checks on a real iPhone are manual.

## Consequences
Fast pure tests; Worker tests run in workerd with a real D1 binding.

## Versions and API in use
The plugin's peer range accepts Vitest **5.1.0**, so the repo uses 5.1. Plugin API in use: `cloudflareTest()` and `readD1Migrations()` from `@cloudflare/vitest-plugin` (in `vitest.config.ts`), `applyD1Migrations()` from `cloudflare:test` (in `test/setup.ts`), and `env`/`exports` from `cloudflare:workers`. So the npm "deprecated" flag on `@cloudflare/vitest-pool-workers` means it was superseded by this plugin; the Worker and D1 tests run green in workerd with it.
