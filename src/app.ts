import express, { type Express } from "express";
import type { Database } from "./db/client.js";
import { healthRouter } from "./routes/health.js";

export interface AppDeps {
  db: Database;
}

/** Builds the Express app. Does not listen: `server.ts` does that. */
export function createApp({ db }: AppDeps): Express {
  const app = express();
  app.use(express.json());
  app.use(healthRouter(db));
  return app;
}
