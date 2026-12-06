# 0004: Worker router: Hono 4
Status: Accepted

## Context
A small JSON API, a cron handler and a few server-rendered pages on one Worker.

## Decision
**Hono ^4, at least 4.13.16** (the 2026-11-01 releases were security fixes), with `@hono/zod-validator` for input validation. Ignore the v5 release candidate until it is stable.

## Consequences
Zero dependencies and good Workers support. Routes and the cron handler share one `env` type. Upgrading to v5 is a deliberate later task.

## Alternatives
itty-router; a plain fetch handler (more code for routing and validation).
