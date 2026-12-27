import { eq } from "drizzle-orm";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { employees } from "../src/db/schema.js";
import {
  cookieHeader,
  createTestContext,
  loginAs,
  PASSWORD,
  seedEmployee,
  type TestContext,
} from "./helpers.js";

const NEW_WORKER = {
  email: "will@shop.test",
  name: "Will Worker",
  password: PASSWORD,
  role: "worker",
};

const MALFORMED_JSON = '{"email":"w@shop.test"';

function createEmployeeRequest(ctx: TestContext, cookie: string | undefined, body: unknown) {
  const req = request(ctx.app).post("/employees");
  if (cookie !== undefined) req.set("Cookie", cookie);
  return req.send(body as object);
}

describe("POST /employees", () => {
  let ctx: TestContext;

  beforeEach(() => {
    ctx = createTestContext();
  });

  afterEach(() => {
    ctx.db.$client.close();
  });

  it("lets an Admin create a Worker and returns it without password data", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createEmployeeRequest(ctx, cookie, NEW_WORKER);

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      id: expect.any(Number),
      email: "will@shop.test",
      name: "Will Worker",
      role: "worker",
      createdAt: "2026-03-01T10:00:00.000Z",
    });
  });

  it("lets an Admin create another Admin", async () => {
    const { cookie } = await loginAs(ctx, "admin");

    const response = await createEmployeeRequest(ctx, cookie, {
      ...NEW_WORKER,
      email: "boss@shop.test",
      role: "admin",
    });

    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({ email: "boss@shop.test", role: "admin" });
  });

  it("creates an Employee who can sign in and has the given Role", async () => {
    const { cookie } = await loginAs(ctx, "admin");
    const password = "пароль для складу";
    await createEmployeeRequest(ctx, cookie, { ...NEW_WORKER, password }).expect(201);

    const login = await request(ctx.app)
      .post("/auth/login")
      .send({ email: NEW_WORKER.email, password });
    expect(login.status).toBe(204);

    const me = await request(ctx.app).get("/auth/me").set("Cookie", cookieHeader(login));
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ email: "will@shop.test", name: "Will Worker", role: "worker" });
  });

  describe("order of checks: Session, Role, body", () => {
    it("answers 401 unauthorized without a Session", async () => {
      const response = await createEmployeeRequest(ctx, undefined, NEW_WORKER);

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: "unauthorized" });
    });

    it.each([
      ["a valid body", NEW_WORKER],
      ["an invalid body", { email: "x" }],
    ])("answers 403 forbidden to a Worker with %s", async (_label, body) => {
      const { cookie } = await loginAs(ctx, "worker");

      const response = await createEmployeeRequest(ctx, cookie, body);

      expect(response.status).toBe(403);
      expect(response.body).toEqual({ error: "forbidden" });
    });

    describe("malformed JSON", () => {
      function sendMalformed(cookie: string | undefined) {
        const req = request(ctx.app).post("/employees").set("Content-Type", "application/json");
        if (cookie !== undefined) req.set("Cookie", cookie);
        return req.send(MALFORMED_JSON);
      }

      it("answers 401 to an anonymous request", async () => {
        const response = await sendMalformed(undefined);

        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: "unauthorized" });
      });

      it("answers 403 to a Worker", async () => {
        const { cookie } = await loginAs(ctx, "worker");

        const response = await sendMalformed(cookie);

        expect(response.status).toBe(403);
        expect(response.body).toEqual({ error: "forbidden" });
      });

      it("answers 400 validation_error to an Admin", async () => {
        const { cookie } = await loginAs(ctx, "admin");

        const response = await sendMalformed(cookie);

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          error: "validation_error",
          details: [{ field: "body", message: expect.any(String) }],
        });
      });
    });
  });

  describe("validation", () => {
    it("lists the failing fields, including unknown ones, in details", async () => {
      const { cookie } = await loginAs(ctx, "admin");

      const response = await createEmployeeRequest(ctx, cookie, {
        email: "not-an-email",
        password: "short",
        role: "manager",
        extra: true,
      });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe("validation_error");
      const fields = (response.body.details as { field: string }[]).map((d) => d.field).sort();
      expect(fields).toEqual(["email", "extra", "name", "password", "role"]);
    });

    it.each([
      ["14 Latin", "p".repeat(14)],
      ["129 Latin", "p".repeat(129)],
      ["14 Cyrillic", "я".repeat(14)],
      ["129 Cyrillic", "я".repeat(129)],
    ])("rejects a password of %s code points", async (_label, password) => {
      const { cookie } = await loginAs(ctx, "admin");

      const response = await createEmployeeRequest(ctx, cookie, { ...NEW_WORKER, password });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: "validation_error",
        details: [{ field: "password", message: expect.any(String) }],
      });
    });

    it.each([
      ["15 Latin", "p".repeat(15)],
      ["128 Latin", "p".repeat(128)],
      ["15 Cyrillic", "я".repeat(15)],
      ["128 Cyrillic", "я".repeat(128)],
      // "ﬁ" is one code point and becomes "fi" (two) under NFKC: 14 typed, 15 after normalization.
      ["15 after NFKC", `ﬁ${"x".repeat(13)}`],
    ])("accepts a password of %s code points", async (_label, password) => {
      const { cookie } = await loginAs(ctx, "admin");

      const response = await createEmployeeRequest(ctx, cookie, { ...NEW_WORKER, password });

      expect(response.status).toBe(201);
    });
  });

  describe("uniqueness", () => {
    it("stores the email trimmed and lower-cased", async () => {
      const { cookie } = await loginAs(ctx, "admin");

      const response = await createEmployeeRequest(ctx, cookie, {
        ...NEW_WORKER,
        email: " W@Shop.test ",
      });

      expect(response.status).toBe(201);
      expect(response.body.email).toBe("w@shop.test");
    });

    it("answers 409 email_taken for an existing email in another case", async () => {
      const { cookie } = await loginAs(ctx, "admin");
      await seedEmployee(ctx, { email: "w@shop.test" });

      const response = await createEmployeeRequest(ctx, cookie, {
        ...NEW_WORKER,
        email: "w@SHOP.test",
      });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: "email_taken" });
    });

    it("lets only one of two concurrent requests with the same email succeed", async () => {
      const { cookie } = await loginAs(ctx, "admin");
      const body = { ...NEW_WORKER, email: "twin@shop.test" };

      const responses = await Promise.all([
        createEmployeeRequest(ctx, cookie, body),
        createEmployeeRequest(ctx, cookie, body),
      ]);

      const statuses = responses.map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409]);
      expect(responses.find((r) => r.status === 409)?.body).toEqual({ error: "email_taken" });
      // The database is the observable result here: exactly one row for that email.
      const rows = ctx.db
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.email, "twin@shop.test"))
        .all();
      expect(rows).toHaveLength(1);
    });
  });
});
