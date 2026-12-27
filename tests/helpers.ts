import { once } from "node:events";
import { Agent } from "node:http";
import type { Express } from "express";
import request from "supertest";
import { expect } from "vitest";
import { createApp } from "../src/app.js";
import type { HashParams } from "../src/auth/password.js";
import { createDb, runMigrations, type Database } from "../src/db/client.js";
import { createEmployee, type Employee, type Role } from "../src/employees/employees.js";

/** Light scrypt parameters. Tests only: production code never passes hashing parameters. */
export const LIGHT_HASH_PARAMS: HashParams = { N: 2 ** 10, r: 8, p: 1 };

/** A fresh in-memory database with the real migrations. */
export function createTestDb(): Database {
  const db = createDb(":memory:");
  runMigrations(db);
  return db;
}

/** A clock the test can move. Starts on a whole second so cookie `Expires` matches exactly. */
export function createTestClock(start = new Date("2026-03-01T10:00:00.000Z")) {
  let now = start.getTime();
  return {
    now: () => new Date(now),
    advance(ms: number) {
      now += ms;
    },
  };
}

export interface TestContext {
  db: Database;
  app: Express;
  clock: ReturnType<typeof createTestClock>;
}

export function createTestContext({ secure = false } = {}): TestContext {
  const db = createTestDb();
  const clock = createTestClock();
  const app = createApp({
    db,
    clock: clock.now,
    cookieSecure: secure,
    hashParams: LIGHT_HASH_PARAMS,
  });
  return { db, app, clock };
}

export const PASSWORD = "correct horse battery staple";

let emailCounter = 0;

/** Creates an Employee through the create function. */
export async function seedEmployee(
  ctx: TestContext,
  overrides: Partial<{ email: string; name: string; password: string; role: Role }> = {},
): Promise<Employee> {
  emailCounter += 1;
  const result = await createEmployee(
    ctx.db,
    {
      email: `employee${emailCounter}@shop.test`,
      name: "Test Employee",
      password: PASSWORD,
      role: "worker",
      ...overrides,
    },
    { clock: ctx.clock.now, hashParams: LIGHT_HASH_PARAMS },
  );
  if (!result.ok) throw new Error(`seedEmployee failed: ${JSON.stringify(result)}`);
  return result.employee;
}

/**
 * Creates an Employee with `role`, signs in through `POST /auth/login`
 * and returns the `Cookie` header value for later requests.
 */
export async function loginAs(
  ctx: TestContext,
  role: Role,
): Promise<{ employee: Employee; cookie: string }> {
  const employee = await seedEmployee(ctx, { role });
  const response = await request(ctx.app)
    .post("/auth/login")
    .send({ email: employee.email, password: PASSWORD });
  if (response.status !== 204) {
    throw new Error(`loginAs failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return { employee, cookie: cookieHeader(response) };
}

let skuCounter = 0;

/** Creates a Product through `POST /products` and returns its representation. */
export async function createProductViaApi(
  ctx: TestContext,
  cookie: string,
  body: { name?: string; sku?: string; unit: string },
): Promise<{ id: number; name: string; sku: string; unit: string; stockLevel: number }> {
  skuCounter += 1;
  const response = await request(ctx.app)
    .post("/products")
    .set("Cookie", cookie)
    .send({ name: "Test Product", sku: `SKU-${skuCounter}`, ...body });
  if (response.status !== 201) {
    throw new Error(`createProductViaApi failed: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return response.body;
}

/** Sends `POST /products/:id/receipts` with `body`, as the Employee of `cookie` (if any). */
export function postReceipt(
  ctx: TestContext,
  cookie: string | undefined,
  productId: number | string,
  body: unknown,
) {
  const req = request(ctx.app).post(`/products/${productId}/receipts`);
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(body as object);
}

/** A client that sends every request over one kept-alive TCP connection to one server. */
export interface OneConnectionClient {
  postReceipt(cookie: string, productId: number, body: unknown): request.Test;
  get(cookie: string, path: string): request.Test;
}

/**
 * Runs `fn` with one listening HTTP server for `ctx.app` and one keep-alive agent with a single
 * socket. A long series of requests then reuses one TCP connection, instead of opening a new
 * server and connection per request and leaving thousands of sockets in TIME_WAIT, which can
 * exhaust the local ports when the suite runs several times in a row (`EADDRNOTAVAIL`).
 * Checks that exactly one connection was used. Closes the agent and the server even when `fn`
 * throws.
 */
export async function withOneConnection(
  ctx: TestContext,
  fn: (client: OneConnectionClient) => Promise<void>,
) {
  const server = ctx.app.listen(0, "127.0.0.1");
  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  let connections = 0;
  server.on("connection", () => {
    connections += 1;
  });
  try {
    await once(server, "listening");
    await fn({
      postReceipt: (cookie, productId, body) =>
        request(server)
          .post(`/products/${productId}/receipts`)
          .agent(agent)
          .set("Cookie", cookie)
          .send(body as object),
      get: (cookie, path) => request(server).get(path).agent(agent).set("Cookie", cookie),
    });
    expect(connections).toBe(1);
  } finally {
    agent.destroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

export interface ParsedCookie {
  name: string;
  value: string;
  /** Attribute names lower-cased; flag attributes have the value `true`. */
  attributes: Record<string, string | true>;
}

/** Parses every `Set-Cookie` header of a response. */
export function parseSetCookie(response: { headers: Record<string, unknown> }): ParsedCookie[] {
  const raw = response.headers["set-cookie"];
  const headers = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
  return headers.map((header: string) => {
    const [pair, ...rest] = header.split(";").map((part) => part.trim());
    const eq = pair.indexOf("=");
    const attributes: Record<string, string | true> = {};
    for (const attribute of rest) {
      const i = attribute.indexOf("=");
      if (i === -1) attributes[attribute.toLowerCase()] = true;
      else attributes[attribute.slice(0, i).toLowerCase()] = attribute.slice(i + 1);
    }
    return { name: pair.slice(0, eq), value: pair.slice(eq + 1), attributes };
  });
}

/** The `Cookie` request header that sends back the cookie a response set. */
export function cookieHeader(response: { headers: Record<string, unknown> }): string {
  const [cookie] = parseSetCookie(response);
  if (!cookie) throw new Error("The response set no cookie");
  return `${cookie.name}=${cookie.value}`;
}
