import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import BetterSqlite3 from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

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
