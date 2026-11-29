# 0011: Lint and format: Biome
Status: Accepted

## Decision
**Biome** for both linting and formatting, one config. Type checking is a separate `tsc --noEmit` step in CI.

## Consequences
Fast, one tool. The config must use `linter.rules.preset: "recommended"`: during scaffolding, `biome migrate` rewrote the deprecated `recommended: true` to `preset: "none"`, silently disabling every rule (a probe file confirms the rules fire). Biome's type-aware lint coverage is unconfirmed; `tsc` covers type errors. If we later need typescript-eslint rules, add ESLint for those rules only.

## Alternatives
ESLint + Prettier (two tools; typescript-eslint would also hold us back from TypeScript 7 until it supports it); oxlint/oxfmt (formatter still pre-1.0).
