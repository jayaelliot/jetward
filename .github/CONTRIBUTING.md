# Contributing

Jetward is a hobby project that I work on in my spare time. Issues and small pull requests are welcome. There's no
support promise and no roadmap: replies may be slow, and some good ideas will get a polite "no" because I want to keep
it small. A lot of the code was written with AI tools, so a pull request that fixes something I got wrong is
especially welcome.

## Before you start

- **Bugs:** open an issue using the bug template. Say what you did, what you expected and what happened. Do not paste
  API keys, your `wrangler` config, session cookies or real flight data.
- **Features:** open an issue first and describe the problem you want solved. Small, focused changes are much easier to
  accept than big ones.
- **Security problems:** do not open a public issue. See `SECURITY.md`.

## Setting up

You need Node 24 (the version in `.nvmrc`) and pnpm. The pnpm version is pinned in `package.json`; `corepack enable`
installs it. No accounts or API keys are needed for development.

```sh
corepack enable
pnpm install --frozen-lockfile
```

### Try it locally with demo data

The quickest way to see the app: build it once and run the Worker with a fake flight provider and a fictional
traveller (Ada, with 15 flights of her own and 1 she follows, and friends Bob and Cleo). Nothing leaves your machine except requests for the map.

```sh
pnpm build
pnpm --filter @jetward/worker db:migrate:local
pnpm demo:seed
pnpm --filter @jetward/worker dev:fake
```

Then open `http://localhost:8787/api/dev/login?name=Ada` (passkeys cannot be scripted, so this local-only route signs
you in). `pnpm demo:seed` only ever writes to the local database and refuses `--remote`, `--env` and `--config`;
run it through `pnpm` as shown (it needs the project's wrangler on the PATH). `pnpm demo:seed --print` shows the SQL
without running it.

### Working on the web app with hot reload

Run the fake Worker on port 8787 with the Vite origin, and Vite on 5173 (it forwards `/api` to 8787), in two
terminals:

```sh
pnpm --filter @jetward/worker dev:fake --port 8787 --var APP_ORIGIN:http://localhost:5173
pnpm dev:web
```

Sign in at `http://localhost:5173/api/dev/login?name=Ada`.

### Running the real Worker locally

`pnpm dev:worker` runs the real Worker (real providers) on 8787 for the Vite app on 5173. Copy
`apps/worker/.dev.vars.example` to `apps/worker/.dev.vars` (gitignored) and fill in only the keys you need; see
[docs/self-hosting.md](../docs/self-hosting.md#secrets) for where each one comes from. Never commit `.dev.vars`.

### Other useful commands

| Command | What it does |
|---|---|
| `pnpm ref:visa` | Downloads the entry-rules table (not in git; see `DATA-LICENSES.md`) |
| `pnpm ref:gates`, `pnpm ref:airport-detail`, `pnpm ref:shapes` | Rebuild bundled reference data from their sources |
| `pnpm vapid:keys` | Prints a new web push key pair |
| `pnpm --filter @jetward/worker fixtures:trace` | Regenerates the synthetic flight trace used by the tests |
| `node apps/web/scripts/make-icons.mjs` | Redraws the app icons |
| `pnpm format` | Formats everything with Biome |

## Before you open a pull request

Run the same checks CI runs. None of them need secrets or network access to external services.

```
pnpm lint
pnpm typecheck
pnpm build
pnpm test
```

Run `pnpm build` before `pnpm test`: the Worker's config points at the built web app (`apps/web/dist`). To run one package's tests:
`pnpm --filter @jetward/core test` (or `@jetward/web`, `@jetward/worker`, `@jetward/push`).

- Keep the change small and say in the description *why* it is needed.
- Add or update a test for behaviour you change.
- Use plain English in comments and UI text. Explain the why, not the what.
- Use only synthetic data in tests, fixtures and screenshots: no real flights, names, email addresses, keys or
  identifiers.
- Do not add a dependency without a good reason; check its licence first (no GPL or AGPL in anything that ships).
- Do not commit data you did not make or are not allowed to redistribute. Reference data has its own licences: see
  `DATA-LICENSES.md`.

## Licence

By contributing you agree that your contribution is licensed under the MIT licence of this repository (`LICENSE`).
Data files keep the licences listed in `DATA-LICENSES.md`.

Everyone taking part is expected to follow the `CODE_OF_CONDUCT.md`.
