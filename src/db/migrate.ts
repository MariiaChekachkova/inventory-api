import { loadConfig } from "../config.js";
import { createDb, runMigrations } from "./client.js";

const { databaseUrl } = loadConfig();
const db = createDb(databaseUrl);
runMigrations(db);
db.$client.close();
console.log(`Migrations applied to ${databaseUrl}`);
