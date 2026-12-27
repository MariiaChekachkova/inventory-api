import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDb, runMigrations, type Database } from "../src/db/client.js";

describe("GET /health", () => {
  let db: Database;

  beforeEach(() => {
    db = createDb(":memory:");
    runMigrations(db);
  });

  afterEach(() => {
    db.$client.close();
  });

  it("responds 200 with status ok when the database is reachable", async () => {
    const response = await request(createApp({ db, clock: () => new Date(), cookieSecure: false })).get("/health");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
  });

  it("responds 503 with status error when the database is unreachable", async () => {
    db.$client.close();

    const response = await request(createApp({ db, clock: () => new Date(), cookieSecure: false })).get("/health");

    expect(response.status).toBe(503);
    expect(response.body).toEqual({ status: "error" });
  });
});
