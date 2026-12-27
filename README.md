# inventory-api

Inventory API for a small shop. It has Employee sign-in with database Sessions, creation of Employees by an Admin, Products with their current Stock Levels (an Admin creates and edits them; every Employee can read them), Receipts and Write-offs recorded by Admins and Workers, the history of each Product's Stock Movements in pages, newest first, and a health check. Every endpoint except `GET /health` and `POST /auth/login` requires a signed-in Employee.

## Requirements

- Node.js 22.9 or later (developed on Node 24)
- npm

A clean install with `npm ci` and the test suite were verified on Node.js 24.21.0 (macOS, Apple Silicon). There, npm warns that the install scripts of `better-sqlite3`, `esbuild` and `fsevents` were skipped; the warnings do not stop the project from working on that platform. Other platforms and Node.js versions have not been verified.

## Getting started

```sh
npm install
cp .env.example .env   # optional: the defaults work without it
npm run db:migrate
npm run admin:create -- --email admin@shop.test --name "Anna Admin"   # asks for the password twice
npm run dev
```

See [Creating an Admin](#creating-an-admin).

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

In a production deployment, also set `NODE_ENV=production`. The app does not read it, but Express does: it switches Express to production mode. For example, any error that reaches Express's own default handler then gets a response without a stack trace.

## Creating an Admin

There is no public registration. The operator creates an Admin from the command line, at any time, also when Admins exist (for example, to recover access):

```sh
npm run admin:create -- --email admin@shop.test --name "Anna Admin"
```

Run `npm run db:migrate` first. The script uses `DATABASE_URL`, like `db:migrate`.

**Terminal mode.** When standard input is a terminal, the script asks for the password, then asks again to confirm. Nothing is echoed while you type. Backspace deletes the last character; Ctrl+C cancels. If the two entries differ, no Admin is created. The prompts go to standard error, so standard output carries only the result line.

**Piped mode.** When standard input is not a terminal, the password is the first line of standard input, without its line ending. Use this in provisioning scripts:

```sh
read -rs PW   # type the password; it is not echoed and not stored in shell history
printf '%s\n' "$PW" | npm run admin:create -- --email admin@shop.test --name "Anna Admin"
unset PW
```

**Rules.**

- The password is never taken from arguments or environment variables and never printed.
- The same rules as `POST /employees` apply: email (trimmed, lower-cased, at most 254 characters), name (1 to 100 characters), password (15 to 128 characters after NFKC normalization), unique email in any letter case.
- The new Employee always has the Admin Role. The password is hashed with the production scrypt parameters (see ADR 0003).

**Output and exit codes.**

| Exit code | When | Output |
| --------- | ---- | ------ |
| `0` | The Admin was created. | `Created Admin id=<id> email=<email>` on standard output. |
| `1` | `--email` or `--name` is missing, or an unknown argument is given. | The missing argument and the usage line, on standard error. |
| `1` | The migrations have not been applied, or the database file does not exist. | A message to run `npm run db:migrate`. |
| `1` | Invalid data. | `Invalid <field>: <reason>` for each invalid field. |
| `1` | The email is taken. | `The email is already taken by another Employee.` |
| `1` | The two passwords differ (terminal mode), input is cancelled, or there is no password on standard input. | The reason. |

No Employee is created when the exit code is `1`.

## API

Every endpoint requires a valid Session, except `GET /health` and `POST /auth/login`. This is protection by default: a route is public only if it is mounted before the authentication middleware in `src/app.ts`. Without a valid Session, every other path answers `401 {"error":"unauthorized"}`, even a path that does not exist. With a valid Session, an unknown path answers `404`.

A Session lasts seven days from login. Using it does not extend it. An Employee may have several Sessions at once, for example on several devices. Logout ends only the Session of the device that signs out.

Error bodies:

- `400 {"error":"validation_error","details":[{"field":"email","message":"..."}]}`: an invalid body, including a body that is not JSON or is malformed JSON (`field` is `body` then), or invalid query parameters of the history (`field` is the parameter name).
- `401 {"error":"unauthorized"}`: no Session, an unknown Session, or an expired Session.
- `401 {"error":"invalid_credentials"}`: an unknown email or a wrong password; the same body for both.
- `403 {"error":"forbidden"}`: signed in, but the Role is not allowed.
- `404 {"error":"not_found"}`: the Product does not exist.
- `409 {"error":"email_taken"}`: another Employee already has this email, in any letter case.
- `409 {"error":"sku_taken"}`: another Product already has this SKU, in any letter case.
- `409 {"error":"unit_locked"}`: the Unit change is refused because the Product has Stock Movements.
- `409 {"error":"stock_limit_exceeded","stockLevel":999999999.5}`: the Receipt would make the Stock Level greater than 1,000,000,000; `stockLevel` is the current Stock Level.
- `409 {"error":"insufficient_stock","stockLevel":3.5}`: the Write-off is greater than the current Stock Level, which is given.
- `413 {"error":"payload_too_large"}`: the JSON body is larger than the parser's limit (100 KB, the Express default).
- `415 {"error":"unsupported_media_type"}`: the JSON body declares a charset that is not a UTF charset (for example `latin1`), or a `Content-Encoding` the server cannot decode.
- `500 {"error":"internal_error"}`: an unexpected server error, for example a database failure. The response has no error message and no stack trace; the full error is written to the server log (standard error).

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

### `POST /employees`

Requires a Session and the Admin Role. An Admin creates a Worker or another Admin. Body: `{"email": "...", "name": "...", "password": "...", "role": "worker"}`, all required, no other fields.

- Email: trimmed and lower-cased, at most 254 characters, a simple format check (one `@`, a dot in the domain, no whitespace).
- Name: trimmed, 1 to 100 characters.
- Password: normalized to Unicode NFKC and not trimmed; 15 to 128 characters, counted as code points after normalization. No character-class rules.
- Role: `admin` or `worker`.

The checks run in this order, and the first failure answers:

1. Session: `401 {"error":"unauthorized"}`.
2. Role: `403 {"error":"forbidden"}` when the signed-in Employee is not an Admin, for example a Worker.
3. Body: `400 validation_error`, with each failing field in `details`. A malformed JSON body is a `400` too, but only at this step: an anonymous request gets `401` and a Worker gets `403`, whatever the body.
4. Uniqueness: `409 {"error":"email_taken"}`. The unique index on the email decides, so of two simultaneous requests with the same email, one gets `201` and the other `409`.

On success: `201` with the new Employee, without password data: `{"id":2,"email":"w@shop.test","name":"Will Worker","role":"worker","createdAt":"2026-01-01T10:00:00.000Z"}`.

```sh
curl -i -b jar.txt -X POST http://localhost:3000/employees \
  -H 'Content-Type: application/json' \
  -d '{"email":"w@shop.test","name":"Will Worker","password":"correct horse battery staple","role":"worker"}'
```

**Role rule.** A route that needs a Role uses the Role guard `requireRole(role)` from `src/auth/require-role.ts`. It goes after the authentication middleware and before the route's JSON parser, so an invalid body never turns a `403` into a `400`.

### Products

The Product representation:

```json
{"id":1,"name":"Sugar","sku":"SUG-1","unit":"kg","stockLevel":0,"createdAt":"2026-03-01T10:00:00.000Z"}
```

- `sku` is the SKU as it was entered, after trimming, in its original letter case.
- `stockLevel` is the current Stock Level, a JSON number in the Product's Unit: the Stock Level after the Product's latest Stock Movement ([ADR 0005](docs/adr/0005-stock-level-from-latest-stock-movement.md)). A new Product has a Stock Level of 0.
- `createdAt` is ISO 8601 in UTC.

A Product id in the path is a positive integer in decimal digits. Any other value (for example `abc`, `0`, `-1`, `1.5` or `01`) answers `404 {"error":"not_found"}`, like an id that does not exist. The Product endpoints ignore the query string, except `GET /products/:id/movements`.

#### `POST /products`

Requires a Session and the Admin Role. Body: `{"name": "...", "sku": "...", "unit": "kg"}`, all required, no other fields.

- Name: a string, trimmed, 1 to 200 characters. Not unique: two Products may have the same name.
- SKU: a string, trimmed, 1 to 64 characters. Unique among all Products, ignoring letter case in any script (`SUG-1` and `sug-1`, `АБВ-1` and `абв-1` are the same SKU).
- Unit: one of `pcs`, `kg`, `g`, `l`, `ml`, `m`, `pack`, in exactly this lower case.
- Lengths are counted in Unicode code points after trimming.

The checks run in this order, and the first failure answers:

1. Session: `401 {"error":"unauthorized"}`.
2. Role: `403 {"error":"forbidden"}` for a Worker, whatever the body.
3. Body: `400 validation_error`, with each failing field in `details` (`"Unknown field"` for unknown ones). A malformed JSON body answers `400` with `field` `body`.
4. Uniqueness: `409 {"error":"sku_taken"}`. The unique index on the lower-cased SKU decides, so of two simultaneous requests with the same SKU, one gets `201` and the other `409`.

On success: `201` with the Product representation, with `stockLevel` 0.

```sh
curl -i -b jar.txt -X POST http://localhost:3000/products \
  -H 'Content-Type: application/json' \
  -d '{"name":"Sugar","sku":"SUG-1","unit":"kg"}'
```

#### `PATCH /products/:id`

Requires a Session and the Admin Role. Body: any of `name`, `sku`, `unit`, at least one, no other fields, with the same rules as `POST /products`. Fields that are not in the body stay as they are. An edit applies all its fields or none.

- SKU: the Product's own SKU in another letter case is not a conflict; it changes how the SKU is written (`Sug-1` to `SUG-1`). The SKU stays taken in every letter case.
- Unit: it can change only while the Product has no Stock Movements, so the quantities in its history never change meaning. A Unit equal to the current Unit is not a change, so a form that sends all fields also works for a Product with Stock Movements.
- A rename or a SKU change does not change the Product's history or its Stock Level.

The checks run in this order, and the first failure answers:

1. Session: `401 {"error":"unauthorized"}`.
2. Role: `403 {"error":"forbidden"}` for a Worker, whatever the body and the Product id.
3. Product: `404 {"error":"not_found"}`, whatever the body.
4. Body: `400 validation_error`, with each failing field in `details` (`"Unknown field"` for unknown ones). An empty object answers `400` with `field` `body`; so does a malformed JSON body.
5. Conflicts: `409 {"error":"sku_taken"}` when another Product has the SKU, in any letter case; then `409 {"error":"unit_locked"}` when the Unit changes and the Product has Stock Movements. If both apply, `sku_taken` answers.

On any error nothing changes. The checks of the Product, the SKU and the Stock Movements and the update run in one `BEGIN IMMEDIATE` transaction ([ADR 0005](docs/adr/0005-stock-level-from-latest-stock-movement.md)), so a Stock Movement recorded at the same moment cannot slip in between the check and the Unit change.

On success: `200` with the Product representation.

```sh
curl -i -b jar.txt -X PATCH http://localhost:3000/products/1 \
  -H 'Content-Type: application/json' \
  -d '{"name":"Brown sugar","sku":"SUG-2"}'
```

#### `GET /products`

Requires a Session; Admin and Worker. Answers `200` with a JSON array of all Products, including Products with a Stock Level of 0, or `[]`. Sorted by name, ignoring letter case for ASCII letters only (`apple`, `Banana`, `cherry`), then by the lower-cased SKU, then by id. No paging, search or filters.

```sh
curl -i -b jar.txt http://localhost:3000/products
```

#### `GET /products/:id`

Requires a Session; Admin and Worker. Answers `200` with the Product representation, or `404 {"error":"not_found"}`.

```sh
curl -i -b jar.txt http://localhost:3000/products/1
```

### Stock Movements

A Stock Movement is a Receipt or a Write-off of one Product. It is never changed or deleted; a mistake is corrected with an opposite Stock Movement. There is no endpoint to change or delete a Stock Movement, and none to delete a Product: with a Session, `PATCH`, `PUT` or `DELETE` on `/products/:id/movements/:movementId` and `DELETE /products/:id` answer `404` like any unknown path. The Stock Movement representation:

```json
{"id":7,"productId":1,"type":"receipt","quantity":2.5,"stockLevelAfter":12.5,"note":null,"recordedAt":"2026-03-01T10:00:00.000Z","recordedBy":{"id":2,"name":"Will Worker"}}
```

- `type` is `receipt` or `write_off`.
- `quantity` and `stockLevelAfter` (the Stock Level right after this Stock Movement) are JSON numbers in the Product's Unit.
- `recordedBy` is the Employee of the Session that recorded it, with the Employee's current name. `recordedAt` is the server's time of recording, ISO 8601 in UTC. A request body cannot set either of them.

**Quantity rules.** A quantity is a JSON number (a string such as `"5"` is refused), greater than 0 and at most 1,000,000. In `pcs` and `pack` it is a whole number; in `kg`, `g`, `l`, `ml` and `m` it has at most three decimal places. A quantity with more decimal places is refused, never rounded. Quantities are stored as integer thousandths, so sums are exact: `0.1` + `0.2` gives a Stock Level of `0.3` ([ADR 0004](docs/adr/0004-quantities-stored-as-integer-thousandths.md)).

**Stock Level limit.** The Stock Level is never greater than 1,000,000,000. A Receipt that brings it to exactly 1,000,000,000 is accepted.

**Stock Level never negative.** A Write-off for more than the current Stock Level is refused. A Write-off equal to it is accepted and leaves 0.

#### `POST /products/:id/receipts`

Requires a Session; Admin and Worker. Records a Receipt. Body: `{"quantity": 2.5, "note": "..."}`; `quantity` is required, no other fields.

- Quantity: see the quantity rules above.
- Note: optional, a string or `null`. Trimmed; an empty or whitespace-only note, `null` and a missing note all give `"note": null`. At most 500 characters, counted as Unicode code points after trimming.

The checks run in this order, and the first failure answers:

1. Session: `401 {"error":"unauthorized"}`.
2. Product exists: `404 {"error":"not_found"}`, whatever the body.
3. Body: `400 validation_error`, with each failing field in `details` (`"Unknown field"` for unknown ones, for example `recordedBy`, `recordedAt` or `stockLevelAfter`). A malformed JSON body, a missing body or a body that is not a JSON object answers `400` with `field` `body`.
4. Limit: `409 {"error":"stock_limit_exceeded","stockLevel":...}` when the Receipt would make the Stock Level greater than 1,000,000,000.

A refused Receipt changes nothing. Reading the Product with its current Unit, checking the quantity against that Unit, reading the current Stock Level, checking the limit and inserting the Stock Movement run in one SQLite transaction started with `BEGIN IMMEDIATE`, which takes the write lock before the first read (ADR 0005).

On success: `201` with the Stock Movement representation.

```sh
curl -i -b jar.txt -X POST http://localhost:3000/products/1/receipts \
  -H 'Content-Type: application/json' \
  -d '{"quantity":2.5,"note":"from supplier"}'
```

#### `POST /products/:id/write-offs`

Requires a Session; Admin and Worker. Records a Write-off. Body: `{"quantity": 1.5, "note": "..."}`, with the same quantity and note rules as a Receipt.

The checks run in this order, and the first failure answers:

1. Session: `401 {"error":"unauthorized"}`.
2. Product exists: `404 {"error":"not_found"}`, whatever the body.
3. Body: `400 validation_error`, as for a Receipt.
4. Stock Level: `409 {"error":"insufficient_stock","stockLevel":...}` when the quantity is greater than the current Stock Level, which is given in the Product's Unit.

A refused Write-off changes nothing. As for a Receipt, reading the Product, checking the quantity, reading the current Stock Level, checking it and inserting the Stock Movement run in one SQLite transaction started with `BEGIN IMMEDIATE` (ADR 0005). So Write-offs recorded at the same moment, also through other connections to the same database file, never take the Stock Level below zero together.

On success: `201` with the Stock Movement representation, `type` `write_off`.

```sh
curl -i -b jar.txt -X POST http://localhost:3000/products/1/write-offs \
  -H 'Content-Type: application/json' \
  -d '{"quantity":1.5,"note":"damaged"}'
```

#### `GET /products/:id/movements`

Requires a Session; Admin and Worker. Reads the history of one Product's Stock Movements, newest first, one page at a time.

Query parameters:

- `limit`: the most items on the page, an integer from 1 to 200. Default 50.
- `before`: optional, a positive integer. Only Stock Movements with an id less than `before` are returned. Pass the `nextCursor` of the previous page. A `before` that is not the id of a Stock Movement of this Product is not an error; it is only the upper bound.

Both are written in decimal digits without a leading zero, as the Product id in the path: `limit=050` and `before=01` are refused. A `before` greater than `Number.MAX_SAFE_INTEGER` (9007199254740991) is valid and works as that value: every Stock Movement id is smaller, so all Stock Movements of the Product are returned.

Any other value (for example `limit=0`, `limit=201`, `limit=1.5`, `before=0` or `before=abc`), a repeated parameter (`limit=1&limit=2`) or an unknown parameter answers `400 validation_error`, with the parameter name as `field` for each one.

The checks run in this order, and the first failure answers:

1. Session: `401 {"error":"unauthorized"}`.
2. Product exists: `404 {"error":"not_found"}`, whatever the query.
3. Query: `400 validation_error`.

On success: `200` with the page.

```json
{"items":[{"id":9,"productId":1,"type":"receipt","quantity":1,"stockLevelAfter":13.5,"note":null,"recordedAt":"2026-03-01T10:05:00.000Z","recordedBy":{"id":2,"name":"Will Worker"}}],"nextCursor":9}
```

- `items` are Stock Movement representations, sorted by id descending (newest first), at most `limit`. The `stockLevelAfter` of each item is the next older item's `stockLevelAfter` plus its quantity.
- `nextCursor` is the id of the last item when older Stock Movements exist, otherwise `null`. A Product with no Stock Movements answers `{"items":[],"nextCursor":null}`.

Pages are bounded by id, not by position. Following `nextCursor` as `before` returns every Stock Movement exactly once, and Stock Movements recorded while you page get higher ids, so they do not appear on later pages and do not shift them. To see them, start again without `before`.

```sh
curl -i -b jar.txt 'http://localhost:3000/products/1/movements?limit=20'
curl -i -b jar.txt 'http://localhost:3000/products/1/movements?limit=20&before=9'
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
    require-role.ts Role guard: requireRole(role) answers 403 for another Role
  employees/
    employees.ts    createEmployee (the single create function) and lookup by email
  products/
    products.ts     create, update, find and list Products with their Stock Level; validation
                    and the Product representation; Unit changes in a BEGIN IMMEDIATE
                    transaction (ADR 0005)
  stock/
    quantity.ts     exact conversion of API quantities to integer thousandths and back; Unit
                    decimal places and the quantity and Stock Level limits (ADR 0004)
    stock.ts        records Receipts and Write-offs in a BEGIN IMMEDIATE transaction (ADR 0005); body
                    validation; reads one page of a Product's history and validates its
                    query parameters; the Stock Movement representation
  sessions/
    sessions.ts     create, resolve and delete Sessions; delete expired Sessions
  cli/
    admin-create.ts entry point for npm run admin:create
    read-password.ts reads the password: hidden terminal input or standard input
  db/
    client.ts       createDb(url), runMigrations(db) and hasPendingMigrations(db)
    schema.ts       Drizzle table definitions: employees, sessions, products, stock_movements
    migrate.ts      entry point for npm run db:migrate
  routes/
    health.ts       GET /health
    auth.ts         POST /auth/login, POST /auth/logout, GET /auth/me
    employees.ts    POST /employees
    products.ts     POST /products, GET /products, GET /products/:id, PATCH /products/:id,
                    POST /products/:id/receipts, POST /products/:id/write-offs,
                    GET /products/:id/movements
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

Tests live in `tests/` and call the app over HTTP with Supertest. Test databases:

- Most tests open a fresh in-memory SQLite database (`:memory:`) per test and apply the same migrations as production.
- `admin-cli.sequential.test.ts` runs the `admin:create` script as a separate process. Each of its tests creates a temporary SQLite file in the system temp folder and removes it afterwards.
- The two-connection tests in `write-offs-api.test.ts` and `edit-products-api.test.ts` build two apps, each with its own connection, on one temporary SQLite file in the system temp folder, and remove it afterwards.

The concurrency tests do not prove protection against a real race between separate processes. better-sqlite3 is synchronous, so in one process two transactions never interleave, and the requests of the two-connection test do not overlap in time. That protection rests on `BEGIN IMMEDIATE` (ADR 0005).

No test touches the working database (`DATABASE_URL`).

Tests that build the app pass light scrypt parameters. Files named `*.sequential.test.ts` hash with the production scrypt parameters (about 128 MB of memory each). They run in a separate Vitest project, one file at a time (see `vitest.config.ts`). Hidden terminal input is checked by hand.

```sh
npm test
```
