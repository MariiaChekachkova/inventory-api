import { eq } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { employees, sessions } from "../src/db/schema.js";
import {
  cookieHeader,
  createTestContext,
  loginAs,
  parseSetCookie,
  PASSWORD,
  seedEmployee,
  type TestContext,
} from "./helpers.js";

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function login(ctx: TestContext, body: unknown) {
  return request(ctx.app).post("/auth/login").send(body as object);
}

describe("authentication", () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.db.$client.close();
  });

  describe("protection by default", () => {
    it("answers GET /health without a Session", async () => {
      const response = await request(ctx.app).get("/health");
      expect(response.status).toBe(200);
    });

    it.each(["/auth/me", "/no-such-route"])("answers 401 for GET %s without a Session", async (path) => {
      const response = await request(ctx.app).get(path);
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthorized" });
    });

    it("answers 401 for an unknown token", async () => {
      const response = await request(ctx.app).get("/auth/me").set("Cookie", "session=not-a-real-token");
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthorized" });
    });

    it("answers 404 for an unknown path with a valid Session", async () => {
      const { cookie } = await loginAs(ctx, "worker");
      const response = await request(ctx.app).get("/no-such-route").set("Cookie", cookie);
      expect(response.status).toBe(404);
    });
  });

  describe("POST /auth/login", () => {
    it.each([
      [false, "session"],
      [true, "__Host-session"],
    ])("with secure=%s answers 204 and sets the %s cookie with the expected attributes", async (secure, name) => {
      ctx.db.$client.close();
      ctx = createTestContext({ secure });
      const employee = await seedEmployee(ctx);

      const response = await login(ctx, { email: employee.email, password: PASSWORD });

      expect(response.status).toBe(204);
      const cookies = parseSetCookie(response);
      expect(cookies).toHaveLength(1);
      const [cookie] = cookies;
      expect(cookie.name).toBe(name);
      expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(cookie.attributes.httponly).toBe(true);
      expect(cookie.attributes.samesite).toBe("Strict");
      expect(cookie.attributes.path).toBe("/");
      expect(cookie.attributes.domain).toBeUndefined();
      expect(cookie.attributes.secure).toBe(secure ? true : undefined);
    });

    it("sets the cookie Expires to the Session's expiry, seven days after login", async () => {
      const employee = await seedEmployee(ctx);

      const response = await login(ctx, { email: employee.email, password: PASSWORD });

      const [cookie] = parseSetCookie(response);
      const expected = new Date(ctx.clock.now().getTime() + SEVEN_DAYS_MS);
      expect(new Date(cookie.attributes.expires as string).getTime()).toBe(expected.getTime());
      const [row] = ctx.db.select().from(sessions).all();
      expect(row.expiresAt.getTime()).toBe(expected.getTime());
    });

    it("ignores email case and surrounding spaces", async () => {
      await seedEmployee(ctx, { email: "anna@shop.test" });
      const response = await login(ctx, { email: "  Anna@Shop.TEST ", password: PASSWORD });
      expect(response.status).toBe(204);
    });

    it("accepts a password typed in another Unicode normalization form", async () => {
      const nfc = "café crème brûlée ok".normalize("NFC");
      const employee = await seedEmployee(ctx, { password: nfc });

      const response = await login(ctx, { email: employee.email, password: nfc.normalize("NFD") });

      expect(nfc.normalize("NFD")).not.toBe(nfc);
      expect(response.status).toBe(204);
    });

    it("answers the same 401 for an unknown email and a wrong password, without a cookie", async () => {
      const employee = await seedEmployee(ctx);

      const wrongPassword = await login(ctx, { email: employee.email, password: "wrong password here" });
      const unknownEmail = await login(ctx, { email: "nobody@shop.test", password: PASSWORD });

      for (const response of [wrongPassword, unknownEmail]) {
        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: "invalid_credentials" });
        expect(parseSetCookie(response)).toEqual([]);
      }
    });

    it("answers 401 invalid_credentials for a password longer than 1024 characters", async () => {
      const employee = await seedEmployee(ctx);
      const response = await login(ctx, { email: employee.email, password: "x".repeat(1025) });
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "invalid_credentials" });
    });

    it.each([
      ["a missing email", { password: PASSWORD }, ["email"]],
      ["a missing password", { email: "a@shop.test" }, ["password"]],
      ["an empty email", { email: "", password: PASSWORD }, ["email"]],
      ["an empty password", { email: "a@shop.test", password: "" }, ["password"]],
      ["a non-string email", { email: 42, password: PASSWORD }, ["email"]],
      ["a non-string password", { email: "a@shop.test", password: ["x"] }, ["password"]],
      ["an extra field", { email: "a@shop.test", password: PASSWORD, role: "admin" }, ["role"]],
      ["a JSON array", [], ["body"]],
    ])("answers 400 validation_error for %s", async (_label, body, fields) => {
      const response = await login(ctx, body);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("validation_error");
      expect(response.body.details.map((d: { field: string }) => d.field)).toEqual(fields);
      for (const detail of response.body.details) expect(typeof detail.message).toBe("string");
    });

    it("answers 400 validation_error for a body that is not JSON", async () => {
      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Content-Type", "text/plain")
        .send("email=a@shop.test&password=x");

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: "validation_error", details: [{ field: "body" }] });
    });

    it("answers 400 validation_error for malformed JSON", async () => {
      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .send('{"email":"admin@shop.test"');

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({ error: "validation_error", details: [{ field: "body" }] });
    });

    it("answers 413 with a JSON body for a body that is too large", async () => {
      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .send(JSON.stringify({ email: "a@shop.test", password: "x".repeat(200 * 1024) }));

      expect(response.status).toBe(413);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(response.body).toEqual({ error: "payload_too_large" });
    });

    it("answers 415 with a JSON body for an unsupported charset", async () => {
      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Content-Type", "application/json; charset=latin1")
        .send(JSON.stringify({ email: "a@shop.test", password: PASSWORD }));

      expect(response.status).toBe(415);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(response.body).toEqual({ error: "unsupported_media_type" });
    });

    it("answers 415 with a JSON body for an unsupported content encoding", async () => {
      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .set("Content-Encoding", "compress")
        .send(JSON.stringify({ email: "a@shop.test", password: PASSWORD }));

      expect(response.status).toBe(415);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(response.body).toEqual({ error: "unsupported_media_type" });
    });

    it("gives two Sessions that both work when the same Employee signs in twice", async () => {
      const employee = await seedEmployee(ctx);
      const first = cookieHeader(await login(ctx, { email: employee.email, password: PASSWORD }));
      const second = cookieHeader(await login(ctx, { email: employee.email, password: PASSWORD }));

      expect(first).not.toBe(second);
      for (const cookie of [first, second]) {
        const response = await request(ctx.app).get("/auth/me").set("Cookie", cookie);
        expect(response.status).toBe(200);
      }
    });
  });

  describe("GET /auth/me", () => {
    it("returns the signed-in Employee without password data", async () => {
      const { employee, cookie } = await loginAs(ctx, "admin");

      const response = await request(ctx.app).get("/auth/me").set("Cookie", cookie);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        id: employee.id,
        email: employee.email,
        name: "Test Employee",
        role: "admin",
        createdAt: "2026-03-01T10:00:00.000Z",
      });
    });

    it("reads the Role from the database on every request", async () => {
      const { employee, cookie } = await loginAs(ctx, "worker");
      ctx.db.update(employees).set({ role: "admin" }).where(eq(employees.id, employee.id)).run();

      const response = await request(ctx.app).get("/auth/me").set("Cookie", cookie);

      expect(response.body.role).toBe("admin");
    });

    it("changes no data while the Session is valid", async () => {
      const { cookie } = await loginAs(ctx, "worker");
      const before = {
        employees: ctx.db.select().from(employees).all(),
        sessions: ctx.db.select().from(sessions).all(),
      };

      await request(ctx.app).get("/auth/me").set("Cookie", cookie);

      expect({
        employees: ctx.db.select().from(employees).all(),
        sessions: ctx.db.select().from(sessions).all(),
      }).toEqual(before);
    });
  });

  describe("Session lifetime", () => {
    it("works just before seven days, is not extended by use, and fails at seven days", async () => {
      const { cookie } = await loginAs(ctx, "worker");

      ctx.clock.advance(SEVEN_DAYS_MS / 2);
      expect((await request(ctx.app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);

      ctx.clock.advance(SEVEN_DAYS_MS / 2 - 1);
      expect((await request(ctx.app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);

      ctx.clock.advance(1);
      const expired = await request(ctx.app).get("/auth/me").set("Cookie", cookie);
      expect(expired.status).toBe(401);
      expect(expired.body).toEqual({ error: "unauthorized" });
    });

    it("deletes the expired Session row when it is presented", async () => {
      const { cookie } = await loginAs(ctx, "worker");
      ctx.clock.advance(SEVEN_DAYS_MS);

      expect(ctx.db.select().from(sessions).all()).toHaveLength(1);
      await request(ctx.app).get("/auth/me").set("Cookie", cookie);

      expect(ctx.db.select().from(sessions).all()).toHaveLength(0);
    });
  });
});
