# 0002: Shared TypeScript flight-logic module
Status: Accepted

## Context
Phases, countdowns, progress, connection risk, map extrapolation and stats must give the same answer on the server (alerts) and on the device (offline display, Passport).

## Decision
All of it lives in **`packages/core`** as pure TypeScript functions: no I/O, no clock access (time is passed in), no framework imports. Every threshold sits in one config object. It is driven by **fixtures** (recorded derived flight snapshots) in a fixture-driven test harness.

## Consequences
- One implementation, tested once; client and Worker import the same code.
- Fixtures store derived time snapshots only, never raw provider payloads (they are kept only briefly, see the retention rules).
- Anything needing the network or the database stays out of the package.

## Alternatives
Duplicate logic per side (drift risk); compute only on the server (breaks offline).
