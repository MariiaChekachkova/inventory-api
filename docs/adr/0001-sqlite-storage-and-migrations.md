---
status: accepted
---

# SQLite file storage via better-sqlite3, with committed SQL migrations

The API serves one small shop, so we store data in a single SQLite file (path from `DATABASE_URL`) and access it through Drizzle ORM with the `better-sqlite3` driver. Schema changes are generated as SQL files with `drizzle-kit generate`, committed to git under `drizzle/`, and applied by a `db:migrate` script. Tests run against an in-memory SQLite database (`:memory:`) with the same migrations applied, so tests and production share one schema history.

## Considered Options

- **`@libsql/client`**: async API and remote/Turso support we do not need; rejected to keep a synchronous, local-only driver.
- **Built-in `node:sqlite`**: avoids a native dependency, but we preferred the driver with the longest-standing Drizzle support.
- **`drizzle-kit push`**: changes the database without migration files; rejected because it leaves no reviewable schema history in git.

## Consequences

- `better-sqlite3` is a native module: installs need a prebuilt binary for the Node version in use, or a build toolchain.
- SQLite allows one writer at a time. Moving to a multi-instance deployment or a server database later means changing the driver and reviewing the migrations.
