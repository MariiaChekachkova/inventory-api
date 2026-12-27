import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { readMigrationFiles } from "drizzle-orm/migrator";

export type Database = ReturnType<typeof createDb>;

const migrationsFolder = fileURLToPath(
  new URL("../../drizzle", import.meta.url),
);

/**
 * Opens the SQLite database at `url` (a file path or ":memory:").
 * Creates the parent folder of a file path if it is missing.
 */
export function createDb(url: string) {
  if (url !== ":memory:") {
    mkdirSync(dirname(url), { recursive: true });
  }
  return drizzle({ client: new BetterSqlite3(url) });
}

/** Applies the SQL migrations committed under `drizzle/`. */
export function runMigrations(db: Database): void {
  migrate(db, { migrationsFolder });
}

/**
 * Whether a migration under `drizzle/` has not been applied to `db` yet.
 * Uses the same rule as drizzle's migrator: a migration is pending when it is newer
 * than the latest row in `__drizzle_migrations` (or that table does not exist).
 */
export function hasPendingMigrations(db: Database): boolean {
  const migrations = readMigrationFiles({ migrationsFolder });
  const table = db.$client
    .prepare("select 1 from sqlite_master where type = 'table' and name = '__drizzle_migrations'")
    .get();
  if (!table) return migrations.length > 0;
  const row = db.$client
    .prepare("select max(created_at) as last from __drizzle_migrations")
    .get() as { last: number | null };
  const last = row.last === null ? -Infinity : Number(row.last);
  return migrations.some((migration) => migration.folderMillis > last);
}
