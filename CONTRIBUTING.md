# Contributing to Trackarr

For a bug or feature idea, [open an issue](https://github.com/florianjs/trackarr/issues/new/choose). For a security problem, use [private reporting](SECURITY.md).

## Run a development instance

Use Docker Compose on a development machine. The development stack uses local credentials and publishes the website and tracker ports. For a public server, follow the [installation guide](https://florianjs.github.io/trackarr/guide/getting-started.html).

From a fresh checkout of your fork, copy the example configuration and start the services.

```bash
cp .env.example .env
docker compose up -d
docker compose logs -f app
```

Once the app has installed its dependencies, open another terminal in the same directory and initialise the development database.

```bash
docker compose exec app npm run db:push
```

Open [localhost:3000](http://localhost:3000) and create the first administrator. Stop the stack with `docker compose down`.

## Make a change

Create a branch from `main`. Keep the change focused, add a regression test for a bug and describe how you verified it in your pull request. For UI changes, include a screenshot of the affected page.

For the web app, use Node.js 26 and npm. Run the same tests and production build as CI from the repository root.

```bash
npm ci
npm test -- run
npm run build
```

`npm run dev` starts the web app alone. Keep the tracker container running or follow the [Rust development guide](tracker/README.md#development). The app and tracker need the same database, Redis instance and `TRACKER_INTERNAL_TOKEN`.

### Translations

Edit the relevant file in `i18n/locales/<code>/`. For a new language, copy `i18n/locales/en/`, translate it and register the locale in `nuxt.config.ts`. Check the plural rules in `i18n/plural.ts` and set `dir: 'rtl'` for right-to-left languages. Use logical styles such as `ms-`, `pe-` and `text-end` so the layout follows the language.

Run `npm test -- run tests/i18n-locales.test.ts` to check keys, placeholders and plural forms.

### Sample catalogue

Use a separate test installation with its own PostgreSQL and Redis. The seed data stays in the database even after you turn demo mode off. With the production Compose setup, set `TRACKARR_DEMO=true` in the test instance’s `.env`, recreate the app and register the first administrator.

```bash
docker compose -f docker-compose.prod.yml up -d --build
# Preview the inserts and roll them back.
docker compose -f docker-compose.prod.yml exec app npm run seed:demo
# Apply them after reviewing the preview.
docker compose -f docker-compose.prod.yml exec app npm run seed:demo -- --apply
```

The seed creates fictional profiles and releases, artwork, forum threads and shop items. Demo mode disables downloads and the shoutbox. Uploads and private messages remain live.
