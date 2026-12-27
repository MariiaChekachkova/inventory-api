import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";

const config = loadConfig();
const db = createDb(config.databaseUrl);

createApp({
  db,
  clock: () => new Date(),
  cookieSecure: config.sessionCookieSecure,
}).listen(config.port, () => {
  console.log(`inventory-api listening on port ${config.port}`);
});
