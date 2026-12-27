import { eq } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const byNumber = (a: number, b: number) => a - b;

function login(ctx: TestContext, body: unknown) {
  return request(ctx.app).post("/auth/login").send(body as object);
}

describe("authentication", () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
      const expires = new Date(cookie.attributes.expires as string).getTime();
      expect(expires).toBe(ctx.clock.now().getTime() + SEVEN_DAYS_MS);

      // The Session itself ends at that moment: it works 1 ms before Expires and not at Expires.
      const me = () => request(ctx.app).get("/auth/me").set("Cookie", cookieHeader(response));
      ctx.clock.advance(expires - 1 - ctx.clock.now().getTime());
      expect((await me()).status).toBe(200);
      ctx.clock.advance(1);
      expect((await me()).status).toBe(401);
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

  describe("POST /auth/login, Session replacement", () => {
    it("deletes the Session the request carries: the old cookie answers 401, the new one works", async () => {
      const { employee, cookie: oldCookie } = await loginAs(ctx, "worker");

      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Cookie", oldCookie)
        .send({ email: employee.email, password: PASSWORD });

      expect(response.status).toBe(204);
      const newCookie = cookieHeader(response);
      expect(newCookie).not.toBe(oldCookie);
      expect((await request(ctx.app).get("/auth/me").set("Cookie", oldCookie)).status).toBe(401);
      expect((await request(ctx.app).get("/auth/me").set("Cookie", newCookie)).status).toBe(200);
    });

    it.each([
      ["400 validation_error for an invalid body", 400, "validation_error", (email: string) => ({ email })],
      [
        "401 invalid_credentials for a wrong password",
        401,
        "invalid_credentials",
        (email: string) => ({ email, password: "wrong password here" }),
      ],
      [
        "401 invalid_credentials for an unknown email",
        401,
        "invalid_credentials",
        (_email: string) => ({ email: "nobody@shop.test", password: PASSWORD }),
      ],
    ])("keeps the Session the request carries after a failed login with %s", async (_label, status, error, body) => {
      const { employee, cookie } = await loginAs(ctx, "worker");

      const response = await request(ctx.app).post("/auth/login").set("Cookie", cookie).send(body(employee.email));

      expect(response.status).toBe(status);
      expect(response.body.error).toBe(error);
      expect(parseSetCookie(response)).toEqual([]);
      expect((await request(ctx.app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);
    });

    it("keeps the Session the request carries when creating the new Session fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { employee, cookie } = await loginAs(ctx, "worker");
      // Fault injection: from now on the database refuses every new Session.
      ctx.db.$client.exec(
        "CREATE TRIGGER refuse_new_sessions BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT, 'refused'); END",
      );

      const response = await request(ctx.app)
        .post("/auth/login")
        .set("Cookie", cookie)
        .send({ email: employee.email, password: PASSWORD });

      expect(response.status).toBe(500);
      expect(parseSetCookie(response)).toEqual([]);
      expect((await request(ctx.app).get("/auth/me").set("Cookie", cookie)).status).toBe(200);
    });

    it("keeps the Sessions of the same Employee on other devices", async () => {
      const { employee, cookie: deviceA } = await loginAs(ctx, "worker");
      const deviceB = cookieHeader(await login(ctx, { email: employee.email, password: PASSWORD }));

      await request(ctx.app)
        .post("/auth/login")
        .set("Cookie", deviceA)
        .send({ email: employee.email, password: PASSWORD });

      expect((await request(ctx.app).get("/auth/me").set("Cookie", deviceB)).status).toBe(200);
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

  describe("POST /auth/logout", () => {
    it.each([
      [false, "session"],
      [true, "__Host-session"],
    ])("with secure=%s answers 204 and clears the %s cookie with the same attributes", async (secure, name) => {
      ctx.db.$client.close();
      ctx = createTestContext({ secure });
      const { cookie } = await loginAs(ctx, "worker");

      const response = await request(ctx.app).post("/auth/logout").set("Cookie", cookie);

      expect(response.status).toBe(204);
      const cookies = parseSetCookie(response);
      expect(cookies).toHaveLength(1);
      const [cleared] = cookies;
      expect(cleared.name).toBe(name);
      expect(cleared.value).toBe("");
      expect(new Date(cleared.attributes.expires as string).getTime()).toBeLessThan(ctx.clock.now().getTime());
      expect(cleared.attributes.httponly).toBe(true);
      expect(cleared.attributes.samesite).toBe("Strict");
      expect(cleared.attributes.path).toBe("/");
      expect(cleared.attributes.domain).toBeUndefined();
      expect(cleared.attributes.secure).toBe(secure ? true : undefined);
    });

    it("ends the Session: the old cookie answers 401 on GET /auth/me", async () => {
      const { cookie } = await loginAs(ctx, "worker");

      await request(ctx.app).post("/auth/logout").set("Cookie", cookie);

      const response = await request(ctx.app).get("/auth/me").set("Cookie", cookie);
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthorized" });
    });

    it("keeps the Session of the same Employee on another device", async () => {
      const { employee, cookie: deviceA } = await loginAs(ctx, "worker");
      const deviceB = cookieHeader(await login(ctx, { email: employee.email, password: PASSWORD }));

      await request(ctx.app).post("/auth/logout").set("Cookie", deviceA);

      const response = await request(ctx.app).get("/auth/me").set("Cookie", deviceB);
      expect(response.status).toBe(200);
      expect(response.body.id).toBe(employee.id);
    });

    it("answers 401 unauthorized without a Session, without a cookie", async () => {
      const response = await request(ctx.app).post("/auth/logout");

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthorized" });
      expect(parseSetCookie(response)).toEqual([]);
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

    it("deletes all expired Sessions on a successful login, including those of other Employees", async () => {
      const expiredOwner = await loginAs(ctx, "worker");
      ctx.clock.advance(SEVEN_DAYS_MS / 7);
      const validOwner = await loginAs(ctx, "admin");
      ctx.clock.advance(SEVEN_DAYS_MS - SEVEN_DAYS_MS / 7);
      const sessionOwners = () =>
        ctx.db
          .select({ employeeId: sessions.employeeId })
          .from(sessions)
          .all()
          .map((row) => row.employeeId)
          .sort(byNumber);
      expect(sessionOwners()).toEqual([expiredOwner.employee.id, validOwner.employee.id].sort(byNumber));

      const newcomer = await loginAs(ctx, "worker");

      expect(sessionOwners()).toEqual([validOwner.employee.id, newcomer.employee.id].sort(byNumber));
    });

    it("deletes the expired Session row when it is presented", async () => {
      const { cookie } = await loginAs(ctx, "worker");
      ctx.clock.advance(SEVEN_DAYS_MS);

      expect(ctx.db.select().from(sessions).all()).toHaveLength(1);
      await request(ctx.app).get("/auth/me").set("Cookie", cookie);

      expect(ctx.db.select().from(sessions).all()).toHaveLength(0);
    });
  });

  describe("unexpected errors", () => {
    it("answer 500 internal_error as JSON, without the error message or a stack trace", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const { cookie } = await loginAs(ctx, "worker");
      // The database fails, as in tests/health.test.ts: every Session lookup now throws.
      ctx.db.$client.close();

      const response = await request(ctx.app).get("/auth/me").set("Cookie", cookie);

      expect(response.status).toBe(500);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(response.body).toEqual({ error: "internal_error" });
      expect(response.text).not.toMatch(/database|connection|at .+:\d+/i);
    });
  });
});
