# 0005: D1 access: thin typed helper, no ORM
Status: Accepted

## Context
About a dozen tables, queries we want to see, and multi-row writes that must be atomic.

## Decision
A **small typed helper over raw D1 prepared statements**, with atomic writes through `db.batch()` (one transaction, rolled back on any failure, counted as one query). Migrations are plain SQL files applied with `wrangler d1 migrations apply`.

## Consequences
- No ORM dependency or build step; SQL stays readable.
- Row types are written by hand next to the queries.
- Drizzle is the upgrade path once 1.0 is stable. Its `db.transaction()` on D1 has an open bug, so we would use `batch()` anyway.

## Alternatives
Drizzle (stable is 0.45; docs point to a 1.0 release candidate); Kysely + kysely-d1 (stale since April 2025, no transactions).
