# 0009: Monorepo: pnpm workspaces, TypeScript 6
Status: Accepted

## Decision
**pnpm workspaces**, no Turborepo or Nx (a few small packages). **TypeScript 6.x pinned**: `typescript-eslint` can't install alongside TypeScript 7 yet, and we want freedom to add it. Layout:
- `apps/web`: Vite SPA
- `apps/worker`: the only deployable (Hono API, cron, wrangler config, serves `../web/dist`)
- `packages/core`: shared flight logic (ADR 0002)
- `packages/push`: push sender (ADR 0007)

## Consequences
- Plain `pnpm -r` scripts are enough.
- **Supply chain:** pnpm refuses packages published less than 24 hours ago (`minimumReleaseAge: 1440`, set explicitly in `pnpm-workspace.yaml`), and only `esbuild` and `workerd` may run install scripts (`allowBuilds`). Keep both. Never add `minimumReleaseAgeExclude`; pin the previous release instead.
- pnpm runs via corepack locally (`corepack enable`, or `corepack pnpm …`) and via `pnpm/action-setup` in CI; the version is pinned in `packageManager`. - Revisit a task runner only if builds get slow.

## Alternatives
npm workspaces, bun; Turborepo/Nx.
