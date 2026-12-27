# Contributing to Trackarr

Bug reports, translations and pull requests are welcome. For a vulnerability, follow [SECURITY.md](SECURITY.md) instead of opening an issue.

## Run it locally

With Docker, everything starts together (app, tracker, PostgreSQL and Redis):

```bash
git clone https://github.com/florianjs/trackarr.git && cd trackarr
cp .env.example .env
docker compose up -d
docker compose logs -f app
```

Open [http://localhost:3000](http://localhost:3000). PostgreSQL is published on `127.0.0.1:5432` only. Without `IP_HASH_SECRET`, development uses a random secret per process.

Outside Docker, you need **Node.js 26+** with **npm** for the app and **Rust 1.95+** for the tracker.

```bash
npm run dev         # Dev server with hot reload, without the tracker
npm run build       # Production build
npm run db:push     # Push schema changes, guarded SQL and triggers
npm run db:studio   # Database GUI
```

`npm run dev` does not start a tracker. Keep the `tracker` container from `docker compose up -d` (port 8080), or run it from source with `cd tracker && cargo run`. It needs `DATABASE_URL`, `REDIS_URL`, `REDIS_PASSWORD` and the same `TRACKER_INTERNAL_TOKEN` as the app. See [`tracker/README.md`](tracker/README.md).

## Test

```bash
npm test                        # Unit and security tests
npm run test:security           # Security tests only
cd tracker && cargo test        # Tracker
```

## Open a pull request

1. Fork the repository and create a branch from `main`.
2. Make the change, with tests for new logic.
3. Write commit messages as [Conventional Commits](https://www.conventionalcommits.org/), for example `fix(upload): accept empty descriptions`.
4. Open the pull request and describe what changes for users.

## Set the project links for a fork

`homepage` and `repository.url` in the root `package.json` identify the
documentation site and source repository. The web app, OAuth metadata, MCP,
CLI and documentation site use these links from the build. Keep the upstream
values for a tracker that uses upstream documentation. For a fork with its
own documentation, set the public HTTPS URLs in the package fields before
building. Keep the docs
site’s deployment path in the homepage and serve the same integration pages
and OpenAPI path.

The standalone shell installer runs before checkout. A fork can provide its
repository and documentation URLs through the installer’s `REPO_URL` and
`DOCS_URL` environment variables.

## Translate

Strings live in `i18n/locales/<code>/*.json` (en, fr, es, de, it, zh, ja, ru, ar). To add a language:

1. Copy `i18n/locales/en/` and translate it.
2. Declare the locale in `nuxt.config.ts` (`i18n.locales`).
3. If the language has more plural forms than English, add a rule in `i18n/plural.ts`. Russian and Arabic have one.
4. Run `npm test`. `tests/i18n-locales.test.ts` checks keys, placeholders and plural forms against English.

A right-to-left language sets `dir: 'rtl'` on its locale. In components, use logical Tailwind classes (`ms-`, `pe-`, `start-`, `text-end`) rather than `ml-`, `pr-`, `left-` or `text-right`.

## Populate a demo instance

Use a separate database and Redis instance. Set `TRACKARR_DEMO=true` in `.env`, start the stack and register the first administrator, then run the seed from the project root:

```bash
docker compose -f docker-compose.prod.yml up -d --build
# Preview the inserts in a transaction that rolls back
docker compose -f docker-compose.prod.yml exec app npm run seed:demo
# Apply them
docker compose -f docker-compose.prod.yml exec app npm run seed:demo -- --apply
```

The seed adds fictional profiles, releases, comments, forum threads, bounties and the cosmetics catalogue. The accounts cannot sign in, and releases contain metadata and simulated counts only. Running it again fills gaps and keeps existing prices, disabled items and balances.

Demo mode disables the shoutbox and blocks torrent downloads, including through Torznab. New accounts receive 5,000 points. Uploads and private messages stay live. Turning demo mode off leaves the seeded data in place.
