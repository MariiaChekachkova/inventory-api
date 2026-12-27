// npm run admin:create -- --email <email> --name <name>
// Creates an Employee with the Admin Role. In a terminal the password is typed twice with
// no echo; otherwise it is the first line of standard input. It never comes from arguments
// or the environment, and it is never printed.
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadConfig } from "../config.js";
import { createDb, hasPendingMigrations } from "../db/client.js";
import { createEmployee } from "../employees/employees.js";
import { readPassword } from "./read-password.js";

const MIGRATIONS_MISSING =
  "The database migrations have not been applied. Run `npm run db:migrate` first.";

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: { email: { type: "string" }, name: { type: "string" } },
    strict: true,
    allowPositionals: false,
  });
  for (const option of ["email", "name"] as const) {
    if (values[option] === undefined) {
      console.error(`Missing required argument --${option}.`);
      console.error("Usage: npm run admin:create -- --email <email> --name <name>");
      return 1;
    }
  }

  const { databaseUrl } = loadConfig();
  // Checked before opening, so a mistyped DATABASE_URL does not leave an empty database file.
  if (!existsSync(databaseUrl)) {
    console.error(`${MIGRATIONS_MISSING} (no database at ${databaseUrl})`);
    return 1;
  }

  const db = createDb(databaseUrl);
  try {
    if (hasPendingMigrations(db)) {
      console.error(MIGRATIONS_MISSING);
      return 1;
    }

    const password = await readPassword({
      input: process.stdin,
      // Prompts go to standard error, so standard output carries only the result.
      output: process.stderr,
    });
    const result = await createEmployee(db, {
      email: values.email,
      name: values.name,
      password,
      role: "admin",
    });
    if (!result.ok) {
      if (result.error === "email_taken") {
        console.error("The email is already taken by another Employee.");
      } else {
        for (const { field, message } of result.details) console.error(`Invalid ${field}: ${message}`);
      }
      return 1;
    }
    console.log(`Created Admin id=${result.employee.id} email=${result.employee.email}`);
    return 0;
  } finally {
    db.$client.close();
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
