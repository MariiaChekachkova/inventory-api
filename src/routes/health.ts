import { Router } from "express";
import { sql } from "drizzle-orm";
import type { Database } from "../db/client.js";

/** GET /health: reports whether the server and its database respond. */
export function healthRouter(db: Database): Router {
  const router = Router();

  router.get("/health", (_req, res) => {
    try {
      db.get(sql`select 1`);
    } catch {
      res.status(503).json({ status: "error" });
      return;
    }
    res.status(200).json({ status: "ok" });
  });

  return router;
}
