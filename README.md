# inventory-api

Inventory API for a small shop. This is the project skeleton: it has the structure, the database setup, automated tests and a health check. It has no business tables or endpoints yet.

## Requirements

- Node.js 22.9 or later (developed on Node 24)
- npm

A clean install with `npm ci` and the test suite were verified on Node.js 24.21.0 (macOS, Apple Silicon). There, npm warns that the install scripts of `better-sqlite3`, `esbuild` and `fsevents` were skipped; the warnings do not stop the project from working on that platform. Other platforms and Node.js versions have not been verified.

## Getting started

```sh
npm install
cp .env.example .env   # optional: the defaults work without it
npm run db:migrate
npm run dev
```

Then check that the server is up:

```sh
curl -i http://localhost:3000/health
```

## Scripts

| Script                | What it does                                                    |
| --------------------- | --------------------------------------------------------------- |
| `npm run dev`         | Starts the server with `tsx watch`; restarts on file changes.   |
| `npm run build`       | Compiles `src/` to `dist/` with `tsc`.                          |
| `npm start`           | Runs the compiled server from `dist/`.                          |
| `npm run typecheck`   | Type-checks the whole project with `tsc --noEmit`.              |
| `npm test`            | Runs the test suite once with Vitest.                           |
| `npm run test:watch`  | Runs Vitest in watch mode.                                      |
| `npm run db:generate` | Generates a SQL migration from `src/db/schema.ts` (drizzle-kit). |
| `npm run db:migrate`  | Applies the migrations in `drizzle/` to `DATABASE_URL`.         |

## Configuration

Settings come from environment variables. `dev`, `start` and `db:migrate` also load a `.env` file if one exists (Node's `--env-file-if-exists` flag, so there is no dotenv dependency). See `.env.example`.

| Variable       | Default               | Meaning                          |
| -------------- | --------------------- | -------------------------------- |
| `PORT`         | `3000`                | Port the HTTP server listens on. |
| `DATABASE_URL` | `./data/inventory.db` | Path to the SQLite database file. Its folder is created if missing. |

`.env` and `data/` are git-ignored.

## API

### `GET /health`

Reports whether the server and its database respond. It runs `select 1` against the database.

- `200 {"status":"ok"}`: the server and the database work.
- `503 {"status":"error"}`: the database query failed.

## Project layout

```
src/
  app.ts            createApp({ db }): builds the Express app, does not listen
  server.ts         reads config, opens the database, starts listening
  config.ts         reads PORT and DATABASE_URL
  db/
    client.ts       createDb(url) and runMigrations(db)
    schema.ts       Drizzle table definitions (none yet)
    migrate.ts      entry point for npm run db:migrate
  routes/
    health.ts       GET /health
drizzle/            generated SQL migrations, committed to git; meta/_journal.json
                    is the drizzle-kit index the migrator reads (empty for now)
tests/              Vitest + Supertest tests
docs/adr/           architecture decision records
```

## Technical decisions

The storage and migration approach is recorded in [ADR 0001](docs/adr/0001-sqlite-storage-and-migrations.md). Smaller decisions, which are easy to change:

- **npm** is the package manager.
- **ESM** (`"type": "module"`). Relative imports in TypeScript use the `.js` extension, as `NodeNext` resolution requires.
- **tsx** runs TypeScript in development; **tsc** builds `dist/` for production.
- **Express 5**, the current stable major version.
- **The app is a factory.** `createApp({ db })` takes its database as a parameter, so tests pass an in-memory database and `server.ts` passes the file database.
- **`/health` checks the database**, not only the process, and answers `503` when the database fails.
- **The server does not run migrations on start.** Run `npm run db:migrate` after pulling schema changes.
- **No ESLint, Prettier or CI yet.** Type safety comes from `npm run typecheck`.

## Tests

Tests live in `tests/` and call the app over HTTP with Supertest. Each test opens a fresh in-memory SQLite database (`:memory:`) and applies the same migrations as production, so no file database is touched.

```sh
npm test
```
