# inventory-api

Inventory API for a small shop. It has Employee sign-in with database Sessions and a health check. Every endpoint except `GET /health` and `POST /auth/login` requires a signed-in Employee.

## Requirements

- Node.js 22.9 or later (developed on Node 24)
- npm

A clean install with `npm ci` and the test suite were verified on Node.js 24.21.0 (macOS, Apple Silicon). There, npm warns that the install scripts of `better-sqlite3`, `esbuild` and `fsevents` were skipped; the warnings do not stop the project from working on that platform. Other platforms and Node.js versions have not been verified.

## Getting started

```sh
npm install
cp .env.example .env   # optional: the defaults work without it
npm run db:migrate
printf '%s\n' "$PW" | npm run admin:create -- --email admin@shop.test --name "Anna Admin"
npm run dev
```

Set `PW` first without echo, for example with `read -rs PW`. See [Creating an Admin](#creating-an-admin).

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
| `npm run admin:create` | Creates an Employee with the Admin Role. See below.            |

## Configuration

Settings come from environment variables. `dev`, `start`, `db:migrate` and `admin:create` also load a `.env` file if one exists (Node's `--env-file-if-exists` flag, so there is no dotenv dependency). See `.env.example`.

| Variable       | Default               | Meaning                          |
| -------------- | --------------------- | -------------------------------- |
| `PORT`         | `3000`                | Port the HTTP server listens on. |
| `DATABASE_URL` | `./data/inventory.db` | Path to the SQLite database file. Its folder is created if missing. |
| `SESSION_COOKIE_SECURE` | `true` | `true` or `false`; any other value stops the server at startup. `true`: the session cookie is named `__Host-session` and has `Secure`. `false`: it is named `session` without `Secure`. Use `false` only for local HTTP (curl or an HTTP client), because clients may not send a `Secure` cookie over plain HTTP. `.env.example` sets `false`. |

`.env` and `data/` are git-ignored.

## Creating an Admin

There is no public registration. The operator creates an Admin from the command line, at any time:

```sh
read -rs PW   # type the password; it is not echoed and not stored in shell history
printf '%s\n' "$PW" | npm run admin:create -- --email admin@shop.test --name "Anna Admin"
```

- The password is read from the first line of standard input. It is never taken from arguments or environment variables and never printed.
- If standard input is a terminal, the script exits with `1` and asks you to pipe the password. Hidden terminal input is not implemented yet.
- The same rules as the API apply: email (trimmed, lower-cased, at most 254 characters), name (1 to 100 characters), password (15 to 128 characters after NFKC normalization), unique email.
- On success it prints the new Admin's id and email and exits with `0`. On any failure it prints the error and exits with `1`.
- It uses `DATABASE_URL`, like `db:migrate`. Run `npm run db:migrate` first.

## API

Every endpoint requires a valid Session, except `GET /health` and `POST /auth/login`. This is protection by default: a route is public only if it is mounted before the authentication middleware in `src/app.ts`. Without a valid Session, every other path answers `401 {"error":"unauthorized"}`, even a path that does not exist. With a valid Session, an unknown path answers `404`.

A Session lasts seven days from login. Using it does not extend it. An Employee may have several Sessions at once, for example on several devices. Logout ends only the Session of the device that signs out.

Error bodies:

- `400 {"error":"validation_error","details":[{"field":"email","message":"..."}]}`: an invalid body, including a body that is not JSON or is malformed JSON (`field` is `body` then).
- `401 {"error":"unauthorized"}`: no Session, an unknown Session, or an expired Session.
- `401 {"error":"invalid_credentials"}`: an unknown email or a wrong password; the same body for both.
- `413 {"error":"payload_too_large"}`: the JSON body is larger than the parser's limit (100 KB, the Express default).
- `415 {"error":"unsupported_media_type"}`: the JSON body declares a charset that is not a UTF charset (for example `latin1`), or a `Content-Encoding` the server cannot decode.

### `POST /auth/login`

Public. Body: `{"email": "...", "password": "..."}`, both non-empty strings, no other fields.

- The email is trimmed and lower-cased. The password is normalized to Unicode NFKC, as when it was set. A password longer than 1024 characters is refused without hashing.
- `204` with the session cookie set: `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, `Expires` seven days after login, and `Secure` when `SESSION_COOKIE_SECURE` is `true`.
- `400 validation_error` or `401 invalid_credentials` otherwise; `413` or `415` when the body cannot be read (see the error bodies above).
- Session replacement: if the request carries a valid session cookie and the credentials are correct, that Session is deleted before the new one is created. A failed login (`400` or `401`) touches no Session, so it does not sign the device out. Sessions on other devices are kept.
- A successful login also deletes all expired Sessions, of every Employee.

```sh
curl -i -c jar.txt -X POST http://localhost:3000/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@shop.test","password":"correct horse battery staple"}'
```

### `POST /auth/logout`

Requires a Session. Deletes the current Session and answers `204`. The response clears the session cookie: same name and attributes as when it was set, an empty value and an expiry in the past. Sessions on other devices are kept. Without a valid Session: `401 {"error":"unauthorized"}`.

```sh
curl -i -b jar.txt -c jar.txt -X POST http://localhost:3000/auth/logout
```

### `GET /auth/me`

Requires a Session. Answers `200` with the signed-in Employee: `{"id":1,"email":"admin@shop.test","name":"Anna Admin","role":"admin","createdAt":"2026-01-01T10:00:00.000Z"}`. `createdAt` is ISO 8601 in UTC. The Role is read from the database on every request.

```sh
curl -i -b jar.txt http://localhost:3000/auth/me
```

### `GET /health`

Reports whether the server and its database respond. It runs `select 1` against the database.

- `200 {"status":"ok"}`: the server and the database work.
- `503 {"status":"error"}`: the database query failed.

## Project layout

```
src/
  app.ts            createApp(deps): builds the Express app and its mount order, does not listen
  server.ts         reads config, opens the database, starts listening
  config.ts         reads PORT, DATABASE_URL and SESSION_COOKIE_SECURE
  validation.ts     turns zod errors into validation_error details
  auth/
    password.ts     scrypt password hashing and verification (ADR 0003)
    cookie.ts       session cookie name and attributes
    middleware.ts   authentication middleware: requires a valid Session
  employees/
    employees.ts    createEmployee (the single create function) and lookup by email
  sessions/
    sessions.ts     create, resolve and delete Sessions; delete expired Sessions
  cli/
    admin-create.ts entry point for npm run admin:create
    read-password.ts reads the password from standard input
  db/
    client.ts       createDb(url) and runMigrations(db)
    schema.ts       Drizzle table definitions: employees, sessions
    migrate.ts      entry point for npm run db:migrate
  routes/
    health.ts       GET /health
    auth.ts         POST /auth/login, POST /auth/logout, GET /auth/me
drizzle/            generated SQL migrations, committed to git; meta/_journal.json
                    is the drizzle-kit index the migrator reads
tests/              Vitest + Supertest tests
docs/adr/           architecture decision records
```

## Technical decisions

The storage and migration approach is recorded in [ADR 0001](docs/adr/0001-sqlite-storage-and-migrations.md), Sessions in [ADR 0002](docs/adr/0002-database-sessions-in-httponly-cookie.md) and password hashing in [ADR 0003](docs/adr/0003-scrypt-password-hashing.md). Smaller decisions, which are easy to change:

- **npm** is the package manager.
- **ESM** (`"type": "module"`). Relative imports in TypeScript use the `.js` extension, as `NodeNext` resolution requires.
- **tsx** runs TypeScript in development; **tsc** builds `dist/` for production.
- **Express 5**, the current stable major version.
- **The app is a factory.** `createApp({ db, clock, cookieSecure, hashParams })` takes its dependencies as parameters, so tests pass an in-memory database, a clock they can move and light hashing parameters. `server.ts` passes the file database and the real clock, and no hashing parameters, so production always uses the fixed scrypt parameters.
- **Request bodies are validated with zod**, with strict schemas: unknown fields fail. There is no app-wide JSON parser; each route that accepts a body attaches its own.
- **`/health` checks the database**, not only the process, and answers `503` when the database fails.
- **The server does not run migrations on start.** Run `npm run db:migrate` after pulling schema changes.
- **No ESLint, Prettier or CI yet.** Type safety comes from `npm run typecheck`.

## Tests

Tests live in `tests/` and call the app over HTTP with Supertest. Each test opens a fresh in-memory SQLite database (`:memory:`) and applies the same migrations as production, so no file database is touched. Tests use light scrypt parameters.

Files named `*.sequential.test.ts` hash with the production scrypt parameters (about 128 MB of memory each). They run in a separate Vitest project, one file at a time (see `vitest.config.ts`).

```sh
npm test
```
