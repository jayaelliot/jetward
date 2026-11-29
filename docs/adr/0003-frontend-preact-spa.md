# 0003: Front-end: Preact SPA on Vite
Status: Accepted

## Context
An installable SPA with a service worker, IndexedDB and a MapLibre map for a small group of users. No SSR need; the share-link preview page is server-rendered by the Worker.

## Decision
**Vite 8 + Preact** (pinned; v11 is new), **vite-plugin-pwa** in injectManifest mode (Workbox). Built to `apps/web/dist`, served by the Worker as static assets with `run_worker_first = ["/api/*", "/s/*"]` and SPA fallback for other paths. `@cloudflare/vite-plugin` is skipped at first.

## Consequences
- Smallest runtime; React-compat keeps React libraries usable.
- Preact 11 is young: pin the version, watch for regressions.
- We write the service worker ourselves (push, caching), which we need anyway.

## Alternatives
Solid (2.0 still a release candidate, so a migration is coming); React (heavier); SvelteKit (SSR and two service-worker systems we don't need).
