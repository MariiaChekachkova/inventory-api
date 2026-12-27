// npm run admin:create -- --email <email> --name <name>
// Creates an Employee with the Admin Role. The password comes from the first line of
// standard input; never from arguments or the environment, and it is never printed.
import { parseArgs } from "node:util";
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { createEmployee } from "../employees/employees.js";
import { readPassword } from "./read-password.js";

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

  const password = await readPassword({ input: process.stdin, output: process.stdout });

  const db = createDb(loadConfig().databaseUrl);
  try {
    const result = await createEmployee(db, {
      email: values.email,
      name: values.name,
      password,
      role: "admin",
    });
    if (!result.ok) {
      if (result.error === "email_taken") {
        console.error("An Employee with this email already exists.");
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
